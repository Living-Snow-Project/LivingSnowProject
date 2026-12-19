import BackgroundUploaderModule from "./src/BackgroundUploaderModule";
import {
  RecordUploadOptions,
  StartedRecordUpload,
  UploadProgressEvent,
  UploadResult,
} from "./src/BackgroundUploader.types";

export * from "./src/BackgroundUploader.types";

export type UploadSubscription = ReturnType<
  typeof BackgroundUploaderModule.addListener
>;

// Queues a POST whose body is the file's bytes and returns its uploadId.
// The upload continues while the app is suspended or not running. fileUri must be a file:// URI
// (or absolute path) in a directory the OS does not clear, such as the document directory.
// Rejects if the file does not exist or the URL is not http(s).
export function startUpload(
  fileUri: string,
  url: string,
  headers: Record<string, string> = {},
): Promise<string> {
  return BackgroundUploaderModule.startUpload(fileUri, url, headers);
}

// Queues a POST of a record (its JSON body in a file), then a POST of each photo to
// photoUrlTemplate with "{id}" replaced by the id the server returned for the record. All of it
// runs while the app is suspended or not running, as soon as the device has a network connection.
// Each upload reports its own result; the record's result carries the id as responseId. If the
// record fails, its photos never start and report no result.
// Rejects if a file does not exist or a URL is not http(s).
export function startRecordUpload(
  options: RecordUploadOptions,
): Promise<StartedRecordUpload> {
  return BackgroundUploaderModule.startRecordUpload(options);
}

// Cancels an upload queued by startUpload or startRecordUpload (a record's photos with it).
// A cancelled upload reports no result; one that already finished keeps its result.
export function cancelUpload(uploadId: string): Promise<void> {
  return BackgroundUploaderModule.cancelUpload(uploadId);
}

// Returns the results of finished uploads, oldest first. Every call returns a result again until
// acknowledgeUploads() removes it, so a result is never lost if the app stops before saving it.
export function getCompletedUploads(): Promise<UploadResult[]> {
  return BackgroundUploaderModule.getCompletedUploads();
}

// Removes results from native storage. Call only after the results have been saved.
export function acknowledgeUploads(uploadIds: string[]): Promise<void> {
  return BackgroundUploaderModule.acknowledgeUploads(uploadIds);
}

// Only fires while JS is running; use getCompletedUploads() as the record of what finished.
export function addUploadProgressListener(
  listener: (event: UploadProgressEvent) => void,
): UploadSubscription {
  return BackgroundUploaderModule.addListener("onUploadProgress", listener);
}

// Only fires while JS is running; use getCompletedUploads() as the record of what finished.
export function addUploadCompleteListener(
  listener: (result: UploadResult) => void,
): UploadSubscription {
  return BackgroundUploaderModule.addListener("onUploadComplete", listener);
}
