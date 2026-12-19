// The pending records and the selected and pending photos maps change together when uploads are
// queued and their results merged. Every function that loads, changes and saves them runs through
// this queue, one at a time, so one never overwrites another's changes.
//
// Work passed here must not itself call withUploadStorage: it would wait for itself forever.
let uploadStorageQueue: Promise<unknown> = Promise.resolve();

export function withUploadStorage<T>(work: () => Promise<T>): Promise<T> {
  const result = uploadStorageQueue.then(work, work);
  uploadStorageQueue = result.catch(() => undefined);
  return result;
}
