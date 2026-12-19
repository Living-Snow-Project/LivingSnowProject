import Foundation

// Outcome of one upload, persisted until JS drains it. The same shape is produced on Android.
struct UploadResult {
  static let statusSuccess = "success"
  static let statusError = "error"

  let uploadId: String
  let fileUri: String
  let url: String
  let status: String
  let httpStatus: Int? // nil when no HTTP response was received
  let error: String?
  let completedAt: Double // epoch milliseconds
  var responseId: String? = nil // a record upload's id from the response; nil otherwise

  // Property lists cannot hold nil, so absent values are left out (JS sees undefined).
  var dictionary: [String: Any] {
    var result: [String: Any] = [
      "uploadId": uploadId,
      "fileUri": fileUri,
      "url": url,
      "status": status,
      "completedAt": completedAt
    ]
    if let httpStatus {
      result["httpStatus"] = httpStatus
    }
    if let error {
      result["error"] = error
    }
    if let responseId {
      result["responseId"] = responseId
    }
    return result
  }
}

// Completed uploads wait in UserDefaults until JS has saved them and acknowledges them. Each
// result has its own key, so results that finish at the same time never overwrite each other.
enum UploadResultStore {
  private static let suiteName = "expo.modules.backgrounduploader"
  private static let keyPrefix = "result:"
  private static let lock = NSLock()

  private static var defaults: UserDefaults {
    UserDefaults(suiteName: suiteName) ?? .standard
  }

  static func save(_ result: UploadResult) {
    lock.lock()
    defer { lock.unlock() }

    defaults.set(result.dictionary, forKey: keyPrefix + result.uploadId)
  }

  // Returns every stored result, oldest first. Results stay stored until acknowledged.
  static func getAll() -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }

    let defaults = self.defaults
    let stored = defaults.dictionaryRepresentation().filter { $0.key.hasPrefix(keyPrefix) }

    // JS never sees these, so it can never acknowledge them
    stored.filter { !($0.value is [String: Any]) }.keys.forEach { defaults.removeObject(forKey: $0) }

    return stored.values
      .compactMap { $0 as? [String: Any] }
      .sorted { ($0["completedAt"] as? Double ?? 0) < ($1["completedAt"] as? Double ?? 0) }
  }

  static func acknowledge(_ uploadIds: [String]) {
    lock.lock()
    defer { lock.unlock() }

    let defaults = self.defaults
    uploadIds.forEach { defaults.removeObject(forKey: keyPrefix + $0) }
  }
}
