import { v7 as uuidv7 } from "uuid";
import { Directory, File, Paths } from "expo-file-system";
import Logger from "@livingsnow/logger";
import { RecordsApiV3 } from "@livingsnow/network";
import * as BackgroundUploader from "../../modules/background-uploader";
import { PendingPhotosV3, PendingPhotoV3, SelectedPhoto } from "../../types";
import * as Storage from "./Storage";
import { withUploadStorage } from "./uploadStorageLock";
import { Notifications } from "../constants";

type UploadErrorInfo = {
  id: string;
  title: string;
  message: string;
};

export class UploadError extends Error {
  errorInfo: UploadErrorInfo;

  constructor(info: UploadErrorInfo) {
    super();

    this.errorInfo = { ...info };
  }
}

// A photo whose upload gets an HTTP error response is queued again when the result is merged
// (RecordManager.drainCompletedUploads) until it has been started this many times. After that it
// stays pending but is not queued again.
export const MAX_PHOTO_UPLOAD_ATTEMPTS = 5;

// Photos are copied here when they are selected. ImagePicker and ImageManipulator leave them in
// the cache directory, which the OS can clear before the record and its photos are uploaded.
const uploadsDirectory = () => new Directory(Paths.document, "photo-uploads");

const isInUploadsDirectory = (uri: string) =>
  uri.startsWith(uploadsDirectory().uri);

function fileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

// returns the uri of the copy, named `${name}.jpg`; a photo already in the directory is not copied
function copyToUploadsDirectory(uri: string, name: string): string {
  if (isInUploadsDirectory(uri)) {
    return uri;
  }

  const directory = uploadsDirectory();
  directory.create({ intermediates: true, idempotent: true });

  const copy = new File(directory, `${name}.jpg`);

  // an earlier attempt may have copied the photo but stopped before saving the new uri
  if (!copy.exists) {
    new File(uri).copySync(copy);
  }

  return copy.uri;
}

// only deletes copies in the uploads directory, never the photo the user picked
function deleteCopy(uri: string) {
  if (!isInUploadsDirectory(uri)) {
    return;
  }

  try {
    const file = new File(uri);

    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    Logger.Warn(`Could not delete photo copy ${uri}: ${error}`);
  }
}

function withoutUpload<T extends { uploadId?: string }>(photo: T): T {
  const result = { ...photo };
  delete result.uploadId;
  return result;
}

export function isHttpError(httpStatus?: number | null): boolean {
  return httpStatus != null && httpStatus >= 400 && httpStatus < 600;
}

// v3 de-duplicates on Request-Id, so a repeated upload of the same photo is safe
export function photoUploadHeaders(requestId: string): Record<string, string> {
  return { "Content-Type": "image/jpeg", "Request-Id": requestId };
}

export type PreparedPhoto = SelectedPhoto & { requestId: string };

// Readies a record's selected photos for a native record upload: drops photos whose file is
// gone, copies any photo still outside the uploads directory (selected by an earlier version of
// the app), and gives each a Request-Id. Clears uploadIds from an earlier upload.
export function prepareSelectedForUpload(
  photos: SelectedPhoto[],
): PreparedPhoto[] {
  const result: PreparedPhoto[] = [];

  for (const photo of photos) {
    if (!fileExists(photo.uri)) {
      Logger.Warn(`Dropping selected photo ${photo.uri}: the file is gone`);
      continue;
    }

    const requestId = photo.requestId ?? uuidv7();
    let { uri } = photo;

    try {
      uri = copyToUploadsDirectory(uri, requestId);
    } catch (error) {
      // the upload still works from the cache directory unless the OS clears it first
      Logger.Error(`Could not copy ${uri} for upload: ${error}`);
    }

    result.push(withoutUpload({ ...photo, uri, requestId }));
  }

  return result;
}

// A selected photo of a record that was just uploaded, as a pending photo. A photo whose upload
// the record's native upload already started keeps its uploadId and counts that upload.
export function toPendingPhoto(photo: SelectedPhoto): PendingPhotoV3 {
  const pending: PendingPhotoV3 = {
    ...photo,
    requestId: photo.requestId ?? uuidv7(),
  };

  if (photo.uploadId) {
    pending.attempts = 1;
  } else {
    delete pending.uploadId;
  }

  return pending;
}

async function queueUpload(
  cloudRecordId: string,
  photo: PendingPhotoV3,
): Promise<PendingPhotoV3> {
  const uploadId = await BackgroundUploader.startUpload(
    photo.uri,
    RecordsApiV3.postPhotoUrl(cloudRecordId),
    photoUploadHeaders(photo.requestId),
  );

  return { ...photo, uploadId, attempts: (photo.attempts ?? 0) + 1 };
}

// Queues each of the record's photos that has never been queued, first copying any photo still
// outside the uploads directory (saved by an earlier version of the app).
// Updates allPendingPhotos in place; returns how many photos are still not queued.
// Does not take the upload storage lock: the caller holds it.
export async function queueNewUploads(
  allPendingPhotos: PendingPhotosV3,
  cloudRecordId: string,
): Promise<number> {
  const photos: PendingPhotoV3[] = [];
  let notQueued = 0;

  for (const photo of allPendingPhotos.get(cloudRecordId) ?? []) {
    if (photo.uploadId || photo.attempts) {
      photos.push(photo);
      continue;
    }

    if (!fileExists(photo.uri)) {
      Logger.Warn(`Dropping pending photo ${photo.uri}: the file is gone`);
      continue;
    }

    let uri: string;

    try {
      uri = copyToUploadsDirectory(photo.uri, photo.requestId);
    } catch (error) {
      Logger.Error(`Could not copy ${photo.uri} for upload: ${error}`);
      photos.push(photo);
      notQueued++;
      continue;
    }

    try {
      photos.push(await queueUpload(cloudRecordId, { ...photo, uri }));
    } catch (error) {
      Logger.Error(`Could not queue upload of ${uri}: ${error}`);
      photos.push({ ...photo, uri });
      notQueued++;
    }
  }

  if (photos.length > 0) {
    allPendingPhotos.set(cloudRecordId, photos);
  } else {
    allPendingPhotos.delete(cloudRecordId);
  }

  return notQueued;
}

function findPendingPhoto(
  allPendingPhotos: PendingPhotosV3,
  result: BackgroundUploader.UploadResult,
): { cloudRecordId: string; photos: PendingPhotoV3[]; index: number } | null {
  for (const [cloudRecordId, photos] of allPendingPhotos) {
    const index = photos.findIndex(
      (photo) => photo.uploadId === result.uploadId,
    );

    if (index != -1) {
      return { cloudRecordId, photos, index };
    }
  }

  // the app can stop after queuing an upload but before saving its uploadId
  for (const [cloudRecordId, photos] of allPendingPhotos) {
    const index = photos.findIndex(
      (photo) => !photo.uploadId && photo.uri === result.fileUri,
    );

    if (index != -1) {
      photos[index] = {
        ...photos[index],
        attempts: photos[index].attempts || 1,
      };
      return { cloudRecordId, photos, index };
    }
  }

  return null;
}

// Merges the result of a finished native photo upload into the pending photos map:
// - success: the photo leaves the map and its copy is deleted
// - HTTP 4xx/5xx: the photo is queued again, up to MAX_PHOTO_UPLOAD_ATTEMPTS uploads (a 5xx
//   arrives only after native code retried it in the background a few times)
// - no HTTP response: the photo stays pending and is not queued again; native code already
//   retried network failures before giving up
// Returns false if no pending photo matches the result. A result merged before no longer matches.
// Does not take the upload storage lock: the caller holds it.
export async function mergePhotoResult(
  allPendingPhotos: PendingPhotosV3,
  result: BackgroundUploader.UploadResult,
): Promise<boolean> {
  const found = findPendingPhoto(allPendingPhotos, result);

  if (!found) {
    return false;
  }

  const { cloudRecordId, photos, index } = found;
  const photo = photos[index];

  if (result.status == "success") {
    photos.splice(index, 1);
    deleteCopy(photo.uri);
  } else if (
    isHttpError(result.httpStatus) &&
    (photo.attempts ?? 0) < MAX_PHOTO_UPLOAD_ATTEMPTS
  ) {
    try {
      photos[index] = await queueUpload(cloudRecordId, photo);
    } catch (error) {
      Logger.Error(`Could not queue upload of ${photo.uri} again: ${error}`);
      photos[index] = withoutUpload(photo);
    }
  } else {
    Logger.Warn(
      `Photo upload for record ${cloudRecordId} failed and will not be retried: ${result.error}`,
    );
    photos[index] = withoutUpload(photo);
  }

  if (photos.length == 0) {
    allPendingPhotos.delete(cloudRecordId);
  }

  return true;
}

// TODO: setSelected
// Saves the photos picked for a record that is not uploaded yet, replacing any picked before.
// Each photo is copied into the uploads directory first, so clearing the cache cannot lose it;
// the copy's name is the photo's Request-Id. A photo picked before keeps its Request-Id and
// uploadId. Returns the photos as saved (with the copies' uris). Rejects, saving nothing, if a
// copy fails.
async function addSelected(
  recordId: string,
  selectedPhotos: SelectedPhoto[],
): Promise<SelectedPhoto[]> {
  // TODO: test a saved record -> edit -> remove all photos
  // this is likely a bug
  // the concern is the selected photos are not actually removed from storage
  if (selectedPhotos.length == 0) {
    return selectedPhotos;
  }

  return withUploadStorage(async () => {
    const newCopies: string[] = [];

    try {
      const allSelectedPhotos = await Storage.loadSelectedPhotos();
      const previous = allSelectedPhotos.get(recordId) ?? [];
      const previousByUri = new Map(
        previous.map((photo) => [photo.uri, photo]),
      );

      const photos = selectedPhotos.map((photo) => {
        if (isInUploadsDirectory(photo.uri)) {
          const earlier = previousByUri.get(photo.uri);

          return {
            ...photo,
            requestId: photo.requestId ?? earlier?.requestId,
            uploadId: photo.uploadId ?? earlier?.uploadId,
          };
        }

        const requestId = uuidv7();
        const uri = copyToUploadsDirectory(photo.uri, requestId);
        newCopies.push(uri);
        return withoutUpload({ ...photo, uri, requestId });
      });

      /*const existing = photos.get(recordId);

      // remove existing from MMKV
      if (existing) {
        existing.forEach((photo) => {
          // look up in MMKV and remove (if it's not in the new list?)
        });
      }

      // load each to base64 and save to MMKV
      selectedPhotos.forEach((photo) => {
        // read to base64
        // save in MMKV
      });*/

      allSelectedPhotos.set(recordId, photos);
      await Storage.saveSelectedPhotos(allSelectedPhotos);

      // copies of photos dropped by this selection are no longer referenced
      const kept = new Set(photos.map((photo) => photo.uri));
      previous
        .filter((photo) => !kept.has(photo.uri))
        .forEach((photo) => deleteCopy(photo.uri));

      return photos;
    } catch (error) {
      newCopies.forEach(deleteCopy);
      throw error;
    }
  });
}

// Removes a record's selected photos and their copies (for example, when the record is deleted).
async function deleteSelected(recordId: string): Promise<void> {
  await withUploadStorage(async () => {
    const allSelectedPhotos = await Storage.loadSelectedPhotos();
    const photos = allSelectedPhotos.get(recordId);

    if (!photos) {
      return;
    }

    allSelectedPhotos.delete(recordId);
    await Storage.saveSelectedPhotos(allSelectedPhotos);

    photos.forEach((photo) => deleteCopy(photo.uri));
  });
}

// Selections saved by earlier versions of the app point into the cache directory. Copies the
// photos that are still there into the uploads directory. Called on app launch.
async function copySelectedToDocuments(): Promise<void> {
  await withUploadStorage(async () => {
    const allSelectedPhotos = await Storage.loadSelectedPhotos();
    let changed = false;

    allSelectedPhotos.forEach((photos, recordId) => {
      const updated = photos.map((photo) => {
        if (isInUploadsDirectory(photo.uri) || !fileExists(photo.uri)) {
          return photo;
        }

        try {
          const requestId = photo.requestId ?? uuidv7();
          const uri = copyToUploadsDirectory(photo.uri, requestId);
          changed = true;
          return { ...photo, uri, requestId };
        } catch (error) {
          Logger.Error(`Could not copy selected photo ${photo.uri}: ${error}`);
          return photo;
        }
      });

      allSelectedPhotos.set(recordId, updated);
    });

    if (changed) {
      await Storage.saveSelectedPhotos(allSelectedPhotos);
    }
  });
}

async function getSelected(
  recordId: string,
): Promise<SelectedPhoto[] | undefined> {
  const selectedPhotos = await Storage.loadSelectedPhotos();
  return selectedPhotos.get(recordId);
}

// only call this after the record is uploaded
// once the record is uploaded, the photo is promoted from Selected to Pending and queued for
// native background upload; RecordManager.drainCompletedUploads() records the outcome
// v3 API now implements "requestId" to track the upload request
// rejects with UploadError if a photo could not be queued (it stays pending for retryPendingV3)
async function uploadSelectedV3(
  localRecordId: string,
  cloudRecordId: string,
): Promise<void> {
  const notQueued = await withUploadStorage(async () => {
    const allSelectedPhotos = await Storage.loadSelectedPhotos();
    const selectedPhotos = allSelectedPhotos.get(localRecordId);

    if (!selectedPhotos || selectedPhotos.length == 0) {
      return 0;
    }

    // promote selected to pending, saved before anything is queued so that native code never
    // holds the only record of a photo. A photo keeps its Request-Id, so the server recognizes
    // it if a cancelled native record upload already sent it. Its uploadId belonged to that
    // record upload, so it is queued again here.
    const allPendingPhotos = await Storage.loadPendingPhotosV3();

    allPendingPhotos.set(cloudRecordId, [
      ...(allPendingPhotos.get(cloudRecordId) ?? []),
      ...selectedPhotos.map((photo) =>
        withoutUpload({ ...photo, requestId: photo.requestId ?? uuidv7() }),
      ),
    ]);
    await Storage.savePendingPhotosV3(allPendingPhotos);

    allSelectedPhotos.delete(localRecordId);
    await Storage.saveSelectedPhotos(allSelectedPhotos);

    const count = await queueNewUploads(allPendingPhotos, cloudRecordId);
    await Storage.savePendingPhotosV3(allPendingPhotos);

    return count;
  });

  if (notQueued == 0) {
    return;
  }

  // singular error message
  if (notQueued == 1) {
    throw new UploadError({
      id: cloudRecordId,
      title: Notifications.uploadPhotoFailed.title,
      message: Notifications.uploadPhotoFailed.message,
    });
  }

  // plural error message
  throw new UploadError({
    id: cloudRecordId,
    title: Notifications.uploadPhotosFailed.title,
    message: Notifications.uploadPhotosFailed.message,
  });
}

// Queues pending photos that were never queued for native upload: photos saved by earlier
// versions of the app, and photos whose upload could not be queued. Photos with an upload in
// flight are left alone; RecordManager.drainCompletedUploads() handles their results.
async function retryPendingV3(): Promise<void> {
  await withUploadStorage(async () => {
    const allPendingPhotos = await Storage.loadPendingPhotosV3();

    if (allPendingPhotos.size == 0) {
      return;
    }

    for (const cloudRecordId of [...allPendingPhotos.keys()]) {
      await queueNewUploads(allPendingPhotos, cloudRecordId);
    }

    await Storage.savePendingPhotosV3(allPendingPhotos);
  });
}

function createPhotoManager() {
  return {
    addSelected,
    getSelected,
    deleteSelected,
    copySelectedToDocuments,
    uploadSelectedV3,
    retryPendingV3,
  };
}

export const PhotoManager = createPhotoManager();
