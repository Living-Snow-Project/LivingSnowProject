export type UploadStatus = "success" | "error";

// Result of a finished upload. Native code keeps it until acknowledgeUploads() removes it.
export type UploadResult = {
  uploadId: string;
  fileUri: string; // exactly as passed to startUpload or startRecordUpload
  url: string; // for a photo of a record upload, the URL with the record's id filled in
  status: UploadStatus;
  httpStatus?: number | null; // missing when no HTTP response was received
  error?: string | null;
  completedAt: number; // epoch milliseconds
  responseId?: string | null; // a successful record upload's id from the response
};

export type PhotoUploadOptions = {
  fileUri: string;
  headers?: Record<string, string>;
};

export type RecordUploadOptions = {
  fileUri: string; // the request body
  url: string;
  headers?: Record<string, string>;
  responseIdField?: string; // the field of the JSON response that holds the id; default "id"
  photoUrlTemplate: string; // http(s) URL containing "{id}", replaced by the record's id
  photos: PhotoUploadOptions[];
};

export type StartedRecordUpload = {
  uploadId: string;
  photoUploadIds: string[]; // in the order of RecordUploadOptions.photos
};

export type UploadProgressEvent = {
  uploadId: string;
  bytesSent: number;
  totalBytes: number;
};

export type BackgroundUploaderModuleEvents = {
  onUploadProgress: (event: UploadProgressEvent) => void;
  onUploadComplete: (result: UploadResult) => void;
};
