import ExpoModulesCore

struct PhotoUploadOptions: Record {
  @Field var fileUri: String = ""
  @Field var headers: [String: String] = [:]
}

struct RecordUploadOptions: Record {
  @Field var fileUri: String = ""
  @Field var url: String = ""
  @Field var headers: [String: String] = [:]
  @Field var responseIdField: String = "id"
  @Field var photoUrlTemplate: String = ""
  @Field var photos: [PhotoUploadOptions] = []
}

public class BackgroundUploaderModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackgroundUploader")

    Events(UploadSessionManager.progressEvent, UploadSessionManager.completeEvent)

    OnCreate {
      UploadSessionManager.shared.eventSink = { [weak self] name, body in
        self?.sendEvent(name, body)
      }
      UploadSessionManager.shared.activate()
    }

    OnDestroy {
      UploadSessionManager.shared.eventSink = nil
    }

    // Queues a POST of the file's bytes and returns the uploadId that its result will carry.
    AsyncFunction("startUpload") { (fileUri: String, url: String, headers: [String: String]?) -> String in
      return try UploadSessionManager.shared.startUpload(fileUri: fileUri, url: url, headers: headers ?? [:])
    }

    // Queues a POST of a record, then a POST of each photo to photoUrlTemplate with {id} replaced
    // by the record's id from the response. Every upload's result is persisted separately: the
    // record's result carries the id as responseId. If the record fails, its photos never start.
    AsyncFunction("startRecordUpload") { (options: RecordUploadOptions) -> [String: Any] in
      let started = try UploadSessionManager.shared.startRecordUpload(
        fileUri: options.fileUri,
        url: options.url,
        headers: options.headers,
        responseIdField: options.responseIdField,
        photoUrlTemplate: options.photoUrlTemplate,
        photos: options.photos.map { (fileUri: $0.fileUri, headers: $0.headers) }
      )
      return ["uploadId": started.uploadId, "photoUploadIds": started.photoUploadIds]
    }

    // Cancels an upload queued by startUpload or startRecordUpload (with its photos). Cancelled
    // uploads do not report a result. An upload that already finished keeps its result.
    AsyncFunction("cancelUpload") { (uploadId: String, promise: Promise) in
      UploadSessionManager.shared.cancelUpload(uploadId) {
        promise.resolve(nil)
      }
    }

    // Returns the results of finished uploads, oldest first. A result is returned by every call
    // until acknowledgeUploads() removes it.
    AsyncFunction("getCompletedUploads") { () -> [[String: Any]] in
      return UploadResultStore.getAll()
    }

    // Removes results from native storage. Call only after the results have been saved.
    AsyncFunction("acknowledgeUploads") { (uploadIds: [String]) in
      UploadResultStore.acknowledge(uploadIds)
    }
  }
}
