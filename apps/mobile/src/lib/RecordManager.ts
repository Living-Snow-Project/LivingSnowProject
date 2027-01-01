import { Directory, File, Paths } from "expo-file-system";
import Logger from "@livingsnow/logger";
import { RecordsApiV3 } from "@livingsnow/network";
import { AlgaeRecordV3 } from "@livingsnow/record";
import * as BackgroundUploader from "../../modules/background-uploader";
import {
  LocalAlgaeRecordV3,
  PendingPhotosV3,
  RetryPendingOptions,
  SelectedPhotos,
} from "../../types";
import {
  PhotoManager,
  UploadError,
  isHttpError,
  mergePhotoResult,
  photoUploadHeaders,
  prepareSelectedForUpload,
  queueNewUploads,
  toPendingPhoto,
} from "./PhotoManager";
import * as Storage from "./Storage";
import { withUploadStorage } from "./uploadStorageLock";
import { Errors, Notifications } from "../constants/Strings";

export { UploadError };

type PendingAlgaeRecordV3 = Storage.PendingAlgaeRecordV3;

// A record whose native upload gets an HTTP error response is queued again when the result is
// merged, until it has been queued this many times since the user last saved or retried it.
export const MAX_RECORD_UPLOAD_ATTEMPTS = 5;

// in the photo URL of a record upload, replaced by the id the server returns for the record
const RECORD_ID_PLACEHOLDER = "{id}";

// The request body of each queued record upload, read by native code when the upload runs.
const recordUploadsDirectory = () =>
  new Directory(Paths.document, "record-uploads");

const recordUploadFile = (requestId: string) =>
  new File(recordUploadsDirectory(), `${requestId}.json`);

// The record as the server receives it, without the fields the app keeps for itself.
function toAlgaeRecord(record: PendingAlgaeRecordV3): AlgaeRecordV3 {
  const result: Partial<PendingAlgaeRecordV3> = { ...record };
  delete result.requestId;
  delete result.uploadId;
  delete result.attempts;
  return result as AlgaeRecordV3;
}

function writeRecordUploadFile(record: PendingAlgaeRecordV3): string {
  recordUploadsDirectory().create({ intermediates: true, idempotent: true });

  const file = recordUploadFile(record.requestId);

  if (!file.exists) {
    file.create();
  }

  file.writeSync(RecordsApiV3.postBody(toAlgaeRecord(record)));

  return file.uri;
}

function deleteRecordUploadFile(requestId: string) {
  try {
    const file = recordUploadFile(requestId);

    if (file.exists) {
      file.delete();
    }
  } catch (error) {
    Logger.Warn(`Could not delete record upload file ${requestId}: ${error}`);
  }
}

async function cancelNativeUpload(uploadId?: string): Promise<void> {
  if (!uploadId) {
    return;
  }

  try {
    await BackgroundUploader.cancelUpload(uploadId);
  } catch (error) {
    Logger.Warn(`Could not cancel upload ${uploadId}: ${error}`);
  }
}

// Queues the record, then its selected photos, as one native background upload. It runs as soon
// as the device has a network connection, whether or not the app is running.
// record must be one of records. The record and its photos, with the photos' Request-Ids, are
// saved before anything is queued: if the app stops before the uploadIds are saved, the upload is
// queued again and the server recognizes the repeated record and photos.
// Updates records and allSelectedPhotos in place and saves them. Returns false if the upload
// could not be queued: the record then stays pending without an uploadId.
// Does not take the upload storage lock: the caller holds it.
async function queueNative(
  record: PendingAlgaeRecordV3,
  records: PendingAlgaeRecordV3[],
  allSelectedPhotos: SelectedPhotos,
): Promise<boolean> {
  const photos = prepareSelectedForUpload(
    allSelectedPhotos.get(record.id) ?? [],
  );

  if (photos.length > 0) {
    allSelectedPhotos.set(record.id, photos);
  } else {
    allSelectedPhotos.delete(record.id);
  }

  delete record.uploadId;
  await Storage.writePendingRecordsV3(records);
  await Storage.saveSelectedPhotos(allSelectedPhotos);

  let started: BackgroundUploader.StartedRecordUpload;

  try {
    started = await BackgroundUploader.startRecordUpload({
      fileUri: writeRecordUploadFile(record),
      url: RecordsApiV3.postUrl,
      headers: RecordsApiV3.postHeaders(record.requestId),
      responseIdField: "id",
      photoUrlTemplate: RecordsApiV3.postPhotoUrl(RECORD_ID_PLACEHOLDER),
      photos: photos.map((photo) => ({
        fileUri: photo.uri,
        headers: photoUploadHeaders(photo.requestId),
      })),
    });
  } catch (error) {
    Logger.Error(`Could not queue upload of record ${record.id}: ${error}`);
    return false;
  }

  record.uploadId = started.uploadId;
  record.attempts = (record.attempts ?? 0) + 1;

  if (photos.length > 0) {
    allSelectedPhotos.set(
      record.id,
      photos.map((photo, index) => ({
        ...photo,
        uploadId: started.photoUploadIds[index],
      })),
    );
  }

  await Storage.writePendingRecordsV3(records);
  await Storage.saveSelectedPhotos(allSelectedPhotos);

  return true;
}

// Saves the record as pending (replacing an earlier version of it) and queues it natively.
async function savePendingAndQueue(
  pendingRecord: PendingAlgaeRecordV3,
): Promise<void> {
  await withUploadStorage(async () => {
    const records = await Storage.readPendingRecordsV3();
    const index = records.findIndex(
      (current) => current.id == pendingRecord.id,
    );

    if (index == -1) {
      records.push(pendingRecord);
    } else {
      records[index] = pendingRecord;
    }

    await queueNative(
      pendingRecord,
      records,
      await Storage.loadSelectedPhotos(),
    );
  });
}

// returns the AlgaeRecordV3 server responds with
// rejects with UploadError
// If the record cannot be uploaded now (offline, or the server failed), it is saved as pending and
// queued with its photos for native background upload, which runs once the device is online.
async function uploadV3(
  record: AlgaeRecordV3,
  requestId: string,
): Promise<AlgaeRecordV3> {
  let recordResponse: AlgaeRecordV3;

  try {
    recordResponse = await RecordsApiV3.post(record, requestId);
  } catch (error) {
    // post rejects with string
    Logger.Warn(`RecordsApiV3.post failed: ${error}`);

    try {
      await savePendingAndQueue({ ...record, requestId });
    } catch (saveError) {
      Logger.Error(
        `Could not save record ${record.id} for upload: ${saveError}`,
      );
    }

    throw new UploadError({
      id: record.id,
      title: Notifications.uploadRecordFailed.title,
      message: Notifications.uploadRecordFailed.message,
    });
  }

  try {
    await PhotoManager.uploadSelectedV3(record.id, recordResponse.id);
  } catch (error) {
    // uploadSelectedV3 rejects with UploadError
    // photos it could not queue stay pending; drainCompletedUploads() queues them
    if (error instanceof UploadError) {
      Logger.Warn(`PhotoManager.uploadSelectedV3 failed: ${error.errorInfo}`);
    }

    throw error;
  }

  return recordResponse;
}

// Waits for queued storage changes (such as merging finished uploads at launch) before reading.
async function loadPendingV3(): Promise<LocalAlgaeRecordV3[]> {
  const [pendingRecords, selectedPhotos] = await withUploadStorage(() =>
    Promise.all([Storage.loadPendingRecordsV3(), Storage.loadSelectedPhotos()]),
  );

  // attach selectedPhotos to record object
  // this is a helper for RecordList component
  const result: LocalAlgaeRecordV3[] = [];

  pendingRecords.forEach((value) =>
    result.push({
      record: value,
      requestId: value.requestId,
      photos: selectedPhotos.get(value.id),
    }),
  );

  return Promise.resolve(result);
}

// Uploads one pending record now: cancels its native upload if it has one (a takeover), posts the
// record, and queues its photos. If the record still cannot be uploaded, queues it natively again.
async function retryRecord(
  snapshot: PendingAlgaeRecordV3,
  userRequested: boolean,
): Promise<void> {
  await cancelNativeUpload(snapshot.uploadId);

  let recordResponse: AlgaeRecordV3;

  try {
    recordResponse = await RecordsApiV3.post(
      toAlgaeRecord(snapshot),
      snapshot.requestId,
    );
  } catch (error) {
    Logger.Warn(`RecordsApiV3.post failed: ${error}`);

    try {
      await withUploadStorage(async () => {
        const records = await Storage.readPendingRecordsV3();
        const record = records.find((current) => current.id == snapshot.id);

        // deleted in the meantime, or queued again by the drain or an edit
        if (!record || record.uploadId !== snapshot.uploadId) {
          return;
        }

        // a retry the user asked for starts a new count of automatic retries
        if (userRequested) {
          record.attempts = 0;
        }

        await queueNative(record, records, await Storage.loadSelectedPhotos());
      });
    } catch (saveError) {
      Logger.Error(`Could not queue record ${snapshot.id}: ${saveError}`);
    }

    return;
  }

  try {
    await withUploadStorage(async () => {
      const records = await Storage.readPendingRecordsV3();
      await Storage.writePendingRecordsV3(
        records.filter((current) => current.id != snapshot.id),
      );
    });
    deleteRecordUploadFile(snapshot.requestId);
  } catch (error) {
    // it stays pending; uploading it again is recognized by the server (same Request-Id)
    Logger.Error(`Could not remove uploaded record ${snapshot.id}: ${error}`);
  }

  try {
    await PhotoManager.uploadSelectedV3(snapshot.id, recordResponse.id);
  } catch (error) {
    if (error instanceof UploadError) {
      Logger.Warn(`PhotoManager.uploadSelectedV3 failed: ${error.errorInfo}`);
    }
  }
}

// uploads any pending v3 data that was saved while user was offline (or failed to upload)
// Records queued for native background upload are left to it, unless options.takeOverQueued.
async function retryPendingV3(
  options: RetryPendingOptions = {},
): Promise<LocalAlgaeRecordV3[]> {
  const takeOverQueued = options.takeOverQueued ?? false;

  // Step 1. merge native uploads that already finished, so they are not uploaded again. A takeover
  // posts every pending record below, so the merge must not queue them: a native upload started
  // now would be cancelled right away, possibly after its request reached the server.
  try {
    await drainCompletedUploads({ queueRecords: !takeOverQueued });
  } catch (error) {
    Logger.Error(`drainCompletedUploads failed: ${error}`);
  }

  // Step 2. records
  const records = await Storage.loadPendingRecordsV3();

  for (const record of records) {
    if (record.uploadId === undefined || takeOverQueued) {
      await retryRecord(record, takeOverQueued);
    }
  }

  // Step 3. photos
  await PhotoManager.retryPendingV3();

  // Step 4. return records and photos still on disk
  return loadPendingV3();
}

// Saves an edited pending record and queues it for native background upload again, with its
// current photos. Rejects with Errors.recordNotFound if the record is no longer pending.
async function updatePendingV3(updated: PendingAlgaeRecordV3): Promise<void> {
  await withUploadStorage(async () => {
    const records = await Storage.readPendingRecordsV3();
    const index = records.findIndex((current) => current.id == updated.id);

    if (index == -1) {
      return Promise.reject(Errors.recordNotFound);
    }

    await cancelNativeUpload(records[index].uploadId);

    // the user saved it: a new count of automatic retries
    const record: PendingAlgaeRecordV3 = { ...updated, attempts: 0 };
    records[index] = record;

    await queueNative(record, records, await Storage.loadSelectedPhotos());
  });
}

async function deletePendingV3(
  recordId: string,
): Promise<LocalAlgaeRecordV3[]> {
  await withUploadStorage(async () => {
    const records = await Storage.readPendingRecordsV3();
    const record = records.find((current) => current.id == recordId);

    if (!record) {
      return;
    }

    await cancelNativeUpload(record.uploadId);
    await Storage.writePendingRecordsV3(
      records.filter((current) => current.id != recordId),
    );
    deleteRecordUploadFile(record.requestId);
  });

  // the photos' copies live in the documents directory, which the OS never clears
  await PhotoManager.deleteSelected(recordId);

  const result = await loadPendingV3();

  return Promise.resolve(result);
}

function hasUnqueuedPhotos(allPendingPhotos: PendingPhotosV3): boolean {
  return [...allPendingPhotos.values()].some((photos) =>
    photos.some((photo) => !photo.uploadId && !photo.attempts),
  );
}

export type DrainOutcome = {
  recordsChanged: boolean; // the pending records changed: reload them
  recordsUploaded: boolean; // a record was uploaded: download the records
};

// Merges the results of finished native uploads into storage, then queues what should be
// uploading but is not:
// - a record that uploaded leaves the pending records; its photos become pending photos of the
//   record's new id and keep the uploads its native upload started
// - a record that got an HTTP 4xx/5xx is queued again, up to MAX_RECORD_UPLOAD_ATTEMPTS times (a
//   5xx arrives only after native code retried it in the background a few times)
// - a record that failed otherwise stays pending without an upload; a Timeline refresh retries it
// - photo results: see mergePhotoResult()
// - records never queued (their queuing failed, or an earlier version of the app saved them) and
//   pending photos never queued are queued
// Results are acknowledged (removed from native storage) only after storage is saved. If the app
// stops in between, the next call gets the same results again; results already merged no longer
// match a pending record or photo and are skipped.
// Called on app launch, each time the app returns to the foreground, and by retryPendingV3(),
// which passes queueRecords: false when it is about to post the records itself.
async function drainCompletedUploads({
  queueRecords = true,
}: { queueRecords?: boolean } = {}): Promise<DrainOutcome> {
  return withUploadStorage(async () => {
    const outcome: DrainOutcome = {
      recordsChanged: false,
      recordsUploaded: false,
    };

    const results = await BackgroundUploader.getCompletedUploads();
    const records = await Storage.readPendingRecordsV3();
    const allSelectedPhotos = await Storage.loadSelectedPhotos();
    const allPendingPhotos = await Storage.loadPendingPhotosV3();

    const toQueue = new Set(
      queueRecords
        ? records.filter((record) => !record.uploadId && !record.attempts)
        : [],
    );

    if (
      results.length == 0 &&
      toQueue.size == 0 &&
      !hasUnqueuedPhotos(allPendingPhotos)
    ) {
      return outcome;
    }

    const uploadedRequestIds: string[] = [];
    const otherResults: BackgroundUploader.UploadResult[] = [];

    // Records first: an uploaded record's photos become pending photos, which the results of the
    // photo uploads it started then match.
    for (const result of results) {
      const record = records.find(
        (current) => current.uploadId && current.uploadId == result.uploadId,
      );

      if (!record) {
        otherResults.push(result);
        continue;
      }

      outcome.recordsChanged = true;
      delete record.uploadId;

      if (result.status == "success" && result.responseId) {
        records.splice(records.indexOf(record), 1);
        uploadedRequestIds.push(record.requestId);
        outcome.recordsUploaded = true;

        const photos = allSelectedPhotos.get(record.id) ?? [];
        allSelectedPhotos.delete(record.id);

        if (photos.length > 0) {
          allPendingPhotos.set(result.responseId, [
            ...(allPendingPhotos.get(result.responseId) ?? []),
            ...photos.map(toPendingPhoto),
          ]);
        }
      } else if (
        isHttpError(result.httpStatus) &&
        (record.attempts ?? 0) < MAX_RECORD_UPLOAD_ATTEMPTS
      ) {
        // otherwise the caller posts it now
        if (queueRecords) {
          toQueue.add(record);
        }
      } else {
        Logger.Warn(
          `Upload of record ${record.id} failed and will not be retried: ${result.error}`,
        );
      }
    }

    for (const result of otherResults) {
      if (!(await mergePhotoResult(allPendingPhotos, result))) {
        // cancelled, or taken over by retryPendingV3()
        Logger.Warn(
          `No pending record or photo matches upload ${result.uploadId}`,
        );
      }
    }

    // photos never queued, including photos of an uploaded record that its upload did not start
    for (const cloudRecordId of [...allPendingPhotos.keys()]) {
      await queueNewUploads(allPendingPhotos, cloudRecordId);
    }

    await Storage.writePendingRecordsV3(records);
    await Storage.saveSelectedPhotos(allSelectedPhotos);
    await Storage.savePendingPhotosV3(allPendingPhotos);

    if (results.length > 0) {
      await BackgroundUploader.acknowledgeUploads(
        results.map((result) => result.uploadId),
      );
    }

    uploadedRequestIds.forEach(deleteRecordUploadFile);

    for (const record of toQueue) {
      await queueNative(record, records, allSelectedPhotos);
    }

    return outcome;
  });
}

function createRecordManager() {
  return {
    uploadV3,
    updatePendingV3,
    deletePendingV3,
    loadPendingV3,
    retryPendingV3,
    drainCompletedUploads,
  };
}

export const RecordManager = createRecordManager();
