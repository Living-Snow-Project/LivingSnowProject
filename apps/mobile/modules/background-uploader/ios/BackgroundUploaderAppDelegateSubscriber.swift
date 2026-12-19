import ExpoModulesCore

public class BackgroundUploaderAppDelegateSubscriber: ExpoAppDelegateSubscriber {
  // Recreate the session at launch so results of uploads that finished while the app was not
  // running are delivered and persisted, even if JS never loads this module.
  public func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    UploadSessionManager.shared.activate()
    return false
  }

  public func application(
    _ application: UIApplication,
    handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    // Expo waits for every subscriber to call its handler, so call it for other sessions too.
    guard identifier == UploadSessionManager.sessionIdentifier else {
      completionHandler()
      return
    }
    UploadSessionManager.shared.handleEventsForBackgroundURLSession(completionHandler: completionHandler)
  }
}
