import { AlgaeRecordV3, Photo } from "@livingsnow/record";
import { DataResponseV3 } from "@livingsnow/network";
import { Asset } from "expo-media-library/legacy";

const AlgaeRecordsStatesArray = [
  "Idle",
  "Saving",
  "Seeding",
  "Deleting",
  "Uploading",
  "Downloading",
] as const;

export type AlgaeRecordsStates = (typeof AlgaeRecordsStatesArray)[number];

// Represents a photo that has been selected from local album.
// parent record has not been uploaded yet (offline scenario).
export type SelectedPhoto = Asset & {
  requestId?: string; // the photo's Request-Id once it is queued for upload, kept across retries
  uploadId?: string; // set while its record's native background upload is queued or running
};

// key = local algae record id
export type SelectedPhotos = Map<string, SelectedPhoto[]>;

// TODO: in 2026, assume no old clients exist and make the V3 type the only type

// Photo saved to disk and parent record uploaded
// This scenario can happen when a user has intermittent cel signal in the wilderness.
export type PendingPhoto = Photo;

export type PendingPhotoV3 = PendingPhoto & {
  requestId: string; // used to track the upload request
  uploadId?: string; // set while a native background upload is queued or running
  attempts?: number; // native uploads started for this photo
};

// key = cloud algae record id
export type PendingPhotosV3 = Map<string, PendingPhotoV3[]>;

// for rendering TimelineRow
export type MinimalAlgaeRecordV3 = {
  record: AlgaeRecordV3;
  photos?: Photo[]; // could be SelectedPhoto or Photo
};

// for PendingRecords
export type LocalAlgaeRecordV3 = {
  record: AlgaeRecordV3;
  requestId: string; // used to track the upload request
  photos: SelectedPhoto[] | undefined;
};

export type RetryPendingOptions = {
  // Also upload records already queued for native background upload, cancelling those uploads.
  // Only for a retry the user asked for (pull to refresh): automatic retries leave them queued.
  takeOverQueued?: boolean;
};

export interface IAlgaeRecords {
  // info
  getCurrentState: () => AlgaeRecordsStates;
  getDownloaded: () => DataResponseV3[];
  getPending: () => LocalAlgaeRecordV3[];
  isSeeded: () => boolean;

  // storage actions
  seed: () => Promise<void>; // cached records
  refreshPending: () => Promise<void>; // pending records, after native uploads finished
  delete: (recordId: string) => Promise<void>; // pending records

  // network actions
  fullSync: (options?: RetryPendingOptions) => Promise<void>; // retryPending followed by download
  download: () => Promise<void>; // app startup / pull to refresh
  downloadNext: () => Promise<void>; // "infinite" scrolling
  retryPending: () => Promise<void>;
}
