import ExpoModulesCore
import Foundation

internal final class InvalidFileUriException: GenericException<String> {
  override var reason: String {
    "Not a file URI: \(param)"
  }
}

internal final class FileNotFoundException: GenericException<String> {
  override var reason: String {
    "No file exists at \(param)"
  }
}

internal final class InvalidUrlException: GenericException<String> {
  override var reason: String {
    "Upload URL must be http or https: \(param)"
  }
}

internal final class InvalidUrlTemplateException: GenericException<String> {
  override var reason: String {
    "Photo URL template must be http or https and contain \(UploadSessionManager.idPlaceholder): \(param)"
  }
}

// A photo to upload after its record: the record upload's task carries these.
private struct PhotoInfo: Codable {
  let uploadId: String
  let fileUri: String
  let headers: [String: String]
}

// What a task needs to report its result. Stored in URLSessionTask.taskDescription, which the
// background session keeps with the task across app relaunches.
private struct TaskInfo: Codable {
  let uploadId: String
  let fileUri: String
  let url: String

  // A record upload reads the record's id from the response (responseIdField), then uploads
  // photos to photoUrlTemplate with the id in place of {id}.
  var responseIdField: String?
  var photoUrlTemplate: String?
  var photos: [PhotoInfo]?

  // A photo started by a record upload carries the record upload's id, so cancelUpload() of the
  // record also cancels its photos.
  var parentUploadId: String?

  // Times this upload was started again after an HTTP 5xx.
  var serverErrorRetries: Int?

  init(
    uploadId: String,
    fileUri: String,
    url: String,
    responseIdField: String? = nil,
    photoUrlTemplate: String? = nil,
    photos: [PhotoInfo]? = nil,
    parentUploadId: String? = nil
  ) {
    self.uploadId = uploadId
    self.fileUri = fileUri
    self.url = url
    self.responseIdField = responseIdField
    self.photoUrlTemplate = photoUrlTemplate
    self.photos = photos
    self.parentUploadId = parentUploadId
  }

  init?(_ description: String?) {
    guard
      let data = description?.data(using: .utf8),
      let info = try? JSONDecoder().decode(TaskInfo.self, from: data)
    else {
      return nil
    }
    self = info
  }

  var encoded: String? {
    guard let data = try? JSONEncoder().encode(self) else {
      return nil
    }
    return String(data: data, encoding: .utf8)
  }
}

// Owns the app's single background URLSession. The system performs the uploads, waits for
// connectivity, and relaunches the app in the background to deliver results.
// An HTTP 5xx (the server failed, not the request) starts the upload again after a delay, up to
// maxServerErrorRetries times, so it can still finish while the app is closed. Any other HTTP
// response, and a 5xx after the last retry, is final: its status code is persisted for JS, which
// decides whether to queue the upload again.
final class UploadSessionManager: NSObject, @unchecked Sendable {
  static let shared = UploadSessionManager()

  static let progressEvent = "onUploadProgress"
  static let completeEvent = "onUploadComplete"
  static let idPlaceholder = "{id}"

  static var sessionIdentifier: String {
    "\(Bundle.main.bundleIdentifier ?? "app").backgrounduploader"
  }

  private static let progressInterval: TimeInterval = 0.25
  private static let maxResponseBytes = 256 * 1024

  // Like the Android worker's: retries of an HTTP 5xx after about 30 s, 1, 2 and 4 minutes.
  private static let maxServerErrorRetries = 4
  private static let serverErrorRetryDelay: TimeInterval = 30

  // Guards every mutable property below.
  private let lock = NSLock()
  private var session: URLSession?
  private var backgroundCompletionHandler: (() -> Void)?
  private var lastProgressAt: [Int: TimeInterval] = [:]
  private var responseData: [Int: Data] = [:]
  private var _eventSink: ((String, [String: Any?]) -> Void)?

  // Set while the JS module is alive; otherwise events are dropped and JS reads the persisted
  // results with getCompletedUploads().
  var eventSink: ((String, [String: Any?]) -> Void)? {
    get { withLock { _eventSink } }
    set { withLock { _eventSink = newValue } }
  }

  private let delegateQueue: OperationQueue = {
    let queue = OperationQueue()
    queue.name = "expo.modules.backgrounduploader"
    queue.maxConcurrentOperationCount = 1
    return queue
  }()

  // Creates the session if needed. Creating it reconnects to tasks from earlier launches, whose
  // results are then delivered to this delegate.
  @discardableResult
  func activate() -> URLSession {
    withLock {
      if let session {
        return session
      }

      let configuration = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
      configuration.isDiscretionary = false
      configuration.sessionSendsLaunchEvents = true
      configuration.allowsCellularAccess = true

      let session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
      self.session = session
      return session
    }
  }

  func startUpload(fileUri: String, url urlString: String, headers: [String: String]) throws -> String {
    let fileURL = try Self.existingFileURL(fileUri)
    let url = try Self.httpURL(urlString)
    let uploadId = Self.newUploadId()

    startTask(
      in: activate(),
      fileURL: fileURL,
      url: url,
      headers: headers,
      info: TaskInfo(uploadId: uploadId, fileUri: fileUri, url: urlString)
    )

    return uploadId
  }

  // Uploads the record, then each photo to photoUrlTemplate with the record's id from the
  // response in place of {id}. Returns the record's uploadId and each photo's uploadId.
  func startRecordUpload(
    fileUri: String,
    url urlString: String,
    headers: [String: String],
    responseIdField: String,
    photoUrlTemplate: String,
    photos: [(fileUri: String, headers: [String: String])]
  ) throws -> (uploadId: String, photoUploadIds: [String]) {
    let fileURL = try Self.existingFileURL(fileUri)
    let url = try Self.httpURL(urlString)
    try photos.forEach { _ = try Self.existingFileURL($0.fileUri) }

    guard
      photoUrlTemplate.contains(Self.idPlaceholder),
      (try? Self.httpURL(photoUrlTemplate.replacingOccurrences(of: Self.idPlaceholder, with: "id"))) != nil
    else {
      throw InvalidUrlTemplateException(photoUrlTemplate)
    }

    let uploadId = Self.newUploadId()
    let photoInfos = photos.map {
      PhotoInfo(uploadId: Self.newUploadId(), fileUri: $0.fileUri, headers: $0.headers)
    }

    startTask(
      in: activate(),
      fileURL: fileURL,
      url: url,
      headers: headers,
      info: TaskInfo(
        uploadId: uploadId,
        fileUri: fileUri,
        url: urlString,
        responseIdField: responseIdField,
        photoUrlTemplate: photoUrlTemplate,
        photos: photoInfos
      )
    )

    return (uploadId, photoInfos.map(\.uploadId))
  }

  // Cancels an upload and any photos it started. Cancelled uploads do not report a result. An
  // upload that already finished keeps its result.
  func cancelUpload(_ uploadId: String, completion: @escaping () -> Void) {
    activate().getAllTasks { tasks in
      for task in tasks {
        guard let info = TaskInfo(task.taskDescription) else {
          continue
        }
        if info.uploadId == uploadId || info.parentUploadId == uploadId {
          task.cancel()
        }
      }
      completion()
    }
  }

  // Called from the app delegate when the system relaunches the app for this session's events.
  func handleEventsForBackgroundURLSession(completionHandler: @escaping () -> Void) {
    withLock {
      backgroundCompletionHandler = completionHandler
    }
    activate()
  }

  private func startTask(in session: URLSession, fileURL: URL, url: URL, headers: [String: String], info: TaskInfo) {
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    headers.forEach { name, value in
      request.setValue(value, forHTTPHeaderField: name)
    }

    startTask(in: session, request: request, fileURL: fileURL, info: info)
  }

  private func startTask(
    in session: URLSession,
    request: URLRequest,
    fileURL: URL,
    info: TaskInfo,
    earliestBeginDate: Date? = nil
  ) {
    let task = session.uploadTask(with: request, fromFile: fileURL)
    task.taskDescription = info.encoded
    task.earliestBeginDate = earliestBeginDate
    task.resume()
  }

  // Starts the upload of a task that got an HTTP 5xx again, with the same request (and so the same
  // Request-Id: if the server did process it, it ignores the repeat), after a delay that doubles
  // with each retry. Returns false once the retries are used up, or if the file is gone.
  private func retryAfterServerError(_ task: URLSessionTask, info: TaskInfo, in session: URLSession) -> Bool {
    let retries = info.serverErrorRetries ?? 0

    guard
      retries < Self.maxServerErrorRetries,
      let request = task.originalRequest,
      let fileURL = try? Self.existingFileURL(info.fileUri)
    else {
      return false
    }

    var retryInfo = info
    retryInfo.serverErrorRetries = retries + 1
    let delay = Self.serverErrorRetryDelay * pow(2, Double(retries))

    startTask(
      in: session,
      request: request,
      fileURL: fileURL,
      info: retryInfo,
      earliestBeginDate: Date().addingTimeInterval(delay)
    )
    return true
  }

  // Starts the photos of a record whose upload succeeded. Runs in the delegate, which may be
  // while the system has woken the app in the background; the photos then upload in the
  // background too.
  private func startPhotoUploads(of record: TaskInfo, responseId: String, in session: URLSession) {
    guard let template = record.photoUrlTemplate, let photos = record.photos else {
      return
    }

    let id = responseId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? responseId
    let urlString = template.replacingOccurrences(of: Self.idPlaceholder, with: id)

    for photo in photos {
      do {
        let fileURL = try Self.existingFileURL(photo.fileUri)
        let url = try Self.httpURL(urlString)

        startTask(
          in: session,
          fileURL: fileURL,
          url: url,
          headers: photo.headers,
          info: TaskInfo(
            uploadId: photo.uploadId,
            fileUri: photo.fileUri,
            url: urlString,
            parentUploadId: record.uploadId
          )
        )
      } catch {
        let result = UploadResult(
          uploadId: photo.uploadId,
          fileUri: photo.fileUri,
          url: urlString,
          status: UploadResult.statusError,
          httpStatus: nil,
          error: "\(error)",
          completedAt: Self.now()
        )
        UploadResultStore.save(result)
        emit(Self.completeEvent, result.dictionary)
      }
    }
  }

  // Accepts file:// URIs (what expo-file-system returns) and absolute paths.
  private static func fileURL(from fileUri: String) -> URL? {
    if fileUri.hasPrefix("/") {
      return URL(fileURLWithPath: fileUri)
    }
    guard let url = URL(string: fileUri), url.isFileURL else {
      return nil
    }
    return url
  }

  private static func existingFileURL(_ fileUri: String) throws -> URL {
    guard let fileURL = fileURL(from: fileUri) else {
      throw InvalidFileUriException(fileUri)
    }
    guard FileManager.default.fileExists(atPath: fileURL.path) else {
      throw FileNotFoundException(fileUri)
    }
    return fileURL
  }

  private static func httpURL(_ urlString: String) throws -> URL {
    guard
      let url = URL(string: urlString),
      let scheme = url.scheme?.lowercased(),
      scheme == "https" || scheme == "http"
    else {
      throw InvalidUrlException(urlString)
    }
    return url
  }

  private static func newUploadId() -> String {
    UUID().uuidString.lowercased()
  }

  private static func now() -> Double {
    (Date().timeIntervalSince1970 * 1000).rounded()
  }

  private static func parseResponseId(_ data: Data?, field: String) -> String? {
    guard
      let data,
      data.count <= maxResponseBytes,
      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let value = object[field],
      !(value is NSNull)
    else {
      return nil
    }

    let id = (value as? String) ?? "\(value)"
    return id.isEmpty ? nil : id
  }

  private func withLock<T>(_ body: () -> T) -> T {
    lock.lock()
    defer { lock.unlock() }
    return body()
  }

  private func emit(_ name: String, _ body: [String: Any?]) {
    eventSink?(name, body)
  }
}

extension UploadSessionManager: URLSessionDataDelegate {
  func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64,
    totalBytesExpectedToSend: Int64
  ) {
    guard let info = TaskInfo(task.taskDescription) else {
      return
    }

    let now = Date().timeIntervalSince1970
    let isLast = totalBytesSent == totalBytesExpectedToSend
    let shouldEmit: Bool = withLock {
      let last = lastProgressAt[task.taskIdentifier] ?? 0
      guard isLast || now - last >= Self.progressInterval else {
        return false
      }
      lastProgressAt[task.taskIdentifier] = now
      return true
    }

    if shouldEmit {
      emit(Self.progressEvent, [
        "uploadId": info.uploadId,
        "bytesSent": Double(totalBytesSent),
        "totalBytes": Double(totalBytesExpectedToSend)
      ])
    }
  }

  // Only a record upload needs its response body (for the record's id).
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard TaskInfo(dataTask.taskDescription)?.responseIdField != nil else {
      return
    }

    withLock {
      var buffer = responseData[dataTask.taskIdentifier] ?? Data()
      // stops growing once past the limit; parseResponseId() then rejects it
      if buffer.count <= Self.maxResponseBytes {
        buffer.append(data)
      }
      responseData[dataTask.taskIdentifier] = buffer
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let data: Data? = withLock {
      _ = lastProgressAt.removeValue(forKey: task.taskIdentifier)
      return responseData.removeValue(forKey: task.taskIdentifier)
    }

    // cancelUpload() was called: JS no longer expects a result
    if (error as? URLError)?.code == .cancelled {
      return
    }

    guard let info = TaskInfo(task.taskDescription) else {
      return
    }

    let httpStatus = (task.response as? HTTPURLResponse)?.statusCode

    if error == nil,
      let httpStatus,
      (500..<600).contains(httpStatus),
      retryAfterServerError(task, info: info, in: session)
    {
      return
    }

    var isSuccess = error == nil && httpStatus.map { (200..<300).contains($0) } == true

    var message: String?
    if let error {
      message = error.localizedDescription
    } else if let httpStatus, !isSuccess {
      message = "HTTP \(httpStatus)"
    }

    var responseId: String?
    if isSuccess, let field = info.responseIdField {
      responseId = Self.parseResponseId(data, field: field)

      if let responseId {
        // Started before the record's result is saved: if the app stopped in between, JS would
        // otherwise see a finished record whose photos never start.
        startPhotoUploads(of: info, responseId: responseId, in: session)
      } else {
        isSuccess = false
        message = "The response has no \"\(field)\""
      }
    }

    let result = UploadResult(
      uploadId: info.uploadId,
      fileUri: info.fileUri,
      url: info.url,
      status: isSuccess ? UploadResult.statusSuccess : UploadResult.statusError,
      httpStatus: httpStatus,
      error: message,
      completedAt: Self.now(),
      responseId: responseId
    )

    UploadResultStore.save(result)
    emit(Self.completeEvent, result.dictionary)
  }

  func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    let handler: (() -> Void)? = withLock {
      let handler = backgroundCompletionHandler
      backgroundCompletionHandler = nil
      return handler
    }

    if let handler {
      DispatchQueue.main.async(execute: handler)
    }
  }
}
