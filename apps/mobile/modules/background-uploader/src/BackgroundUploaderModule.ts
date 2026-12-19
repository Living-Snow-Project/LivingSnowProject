import { NativeModule, requireNativeModule } from "expo";

import {
  BackgroundUploaderModuleEvents,
  RecordUploadOptions,
  StartedRecordUpload,
  UploadResult,
} from "./BackgroundUploader.types";

declare class BackgroundUploaderModule extends NativeModule<BackgroundUploaderModuleEvents> {
  startUpload(
    fileUri: string,
    url: string,
    headers?: Record<string, string>,
  ): Promise<string>;
  startRecordUpload(options: RecordUploadOptions): Promise<StartedRecordUpload>;
  cancelUpload(uploadId: string): Promise<void>;
  getCompletedUploads(): Promise<UploadResult[]>;
  acknowledgeUploads(uploadIds: string[]): Promise<void>;
}

// This call loads the native module object from the JSI.
export default requireNativeModule<BackgroundUploaderModule>(
  "BackgroundUploader",
);
