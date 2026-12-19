package expo.modules.backgrounduploader

// Workers run in the app process. When the JS module is alive it registers here to forward events;
// when it is not (the app was started by WorkManager alone) events are dropped and JS picks up
// the persisted results with getCompletedUploads().
internal object UploadEvents {
  interface Listener {
    fun onProgress(uploadId: String, bytesSent: Long, totalBytes: Long)
    fun onComplete(result: UploadResult)
  }

  @Volatile
  var listener: Listener? = null
}
