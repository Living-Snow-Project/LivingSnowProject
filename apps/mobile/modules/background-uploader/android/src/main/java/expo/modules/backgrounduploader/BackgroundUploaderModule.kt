package expo.modules.backgrounduploader

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.util.UUID
import java.util.concurrent.TimeUnit

private const val EVENT_PROGRESS = "onUploadProgress"
private const val EVENT_COMPLETE = "onUploadComplete"

internal class FileNotFoundException(fileUri: String) :
  CodedException("ERR_FILE_NOT_FOUND", "No file exists at $fileUri", null)

internal class InvalidUrlException(url: String) :
  CodedException("ERR_INVALID_URL", "Upload URL must be http or https: $url", null)

internal class InvalidUrlTemplateException(urlTemplate: String) :
  CodedException(
    "ERR_INVALID_URL_TEMPLATE",
    "Photo URL template must be http or https and contain ${UploadWorker.ID_PLACEHOLDER}: $urlTemplate",
    null
  )

class PhotoUploadOptions : Record {
  @Field val fileUri: String = ""
  @Field val headers: Map<String, String> = emptyMap()
}

class RecordUploadOptions : Record {
  @Field val fileUri: String = ""
  @Field val url: String = ""
  @Field val headers: Map<String, String> = emptyMap()
  @Field val responseIdField: String = "id"
  @Field val photoUrlTemplate: String = ""
  @Field val photos: List<PhotoUploadOptions> = emptyList()
}

class BackgroundUploaderModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val eventForwarder = object : UploadEvents.Listener {
    override fun onProgress(uploadId: String, bytesSent: Long, totalBytes: Long) {
      sendEvent(
        EVENT_PROGRESS,
        mapOf(
          "uploadId" to uploadId,
          "bytesSent" to bytesSent.toDouble(),
          "totalBytes" to totalBytes.toDouble(),
        )
      )
    }

    override fun onComplete(result: UploadResult) {
      sendEvent(EVENT_COMPLETE, result.toMap())
    }
  }

  override fun definition() = ModuleDefinition {
    Name("BackgroundUploader")

    Events(EVENT_PROGRESS, EVENT_COMPLETE)

    OnCreate {
      UploadEvents.listener = eventForwarder
    }

    OnDestroy {
      if (UploadEvents.listener === eventForwarder) {
        UploadEvents.listener = null
      }
    }

    // Queues a POST of the file's bytes and returns the uploadId that its result will carry.
    AsyncFunction("startUpload") { fileUri: String, url: String, headers: Map<String, String>? ->
      requireFile(fileUri)
      requireHttpUrl(url)

      val uploadId = UUID.randomUUID().toString()
      val request = uploadRequest(UploadWorker.inputData(uploadId, fileUri, url, headers ?: emptyMap()))

      WorkManager.getInstance(context)
        .enqueueUniqueWork(uploadId, ExistingWorkPolicy.KEEP, request)

      uploadId
    }

    // Queues a POST of a record, then a POST of each photo to photoUrlTemplate with {id} replaced
    // by the record's id from the response. Every upload's result is persisted separately: the
    // record's result carries the id as responseId. If the record fails, its photos never run.
    AsyncFunction("startRecordUpload") { options: RecordUploadOptions ->
      requireFile(options.fileUri)
      requireHttpUrl(options.url)
      options.photos.forEach { requireFile(it.fileUri) }

      if (!isHttpUrl(options.photoUrlTemplate) || !options.photoUrlTemplate.contains(UploadWorker.ID_PLACEHOLDER)) {
        throw InvalidUrlTemplateException(options.photoUrlTemplate)
      }

      val uploadId = UUID.randomUUID().toString()
      val recordRequest = uploadRequest(
        UploadWorker.recordInputData(uploadId, options.fileUri, options.url, options.headers, options.responseIdField)
      )

      val photoUploadIds = options.photos.map { UUID.randomUUID().toString() }
      val photoRequests = options.photos.mapIndexed { index, photo ->
        uploadRequest(
          UploadWorker.photoInputData(photoUploadIds[index], photo.fileUri, options.photoUrlTemplate, photo.headers)
        )
      }

      // The chain is enqueued in one step and survives reboots. Its unique name is the record's
      // uploadId, so cancelUpload(uploadId) cancels the record and its photos.
      var continuation = WorkManager.getInstance(context)
        .beginUniqueWork(uploadId, ExistingWorkPolicy.KEEP, recordRequest)

      if (photoRequests.isNotEmpty()) {
        continuation = continuation.then(photoRequests)
      }

      continuation.enqueue()

      mapOf("uploadId" to uploadId, "photoUploadIds" to photoUploadIds)
    }

    // Cancels an upload queued by startUpload or startRecordUpload (with its photos). Cancelled
    // uploads do not report a result. An upload that already finished keeps its result.
    AsyncFunction("cancelUpload") { uploadId: String ->
      WorkManager.getInstance(context).cancelUniqueWork(uploadId)
      Unit
    }

    // Returns the results of finished uploads, oldest first. A result is returned by every call
    // until acknowledgeUploads() removes it.
    AsyncFunction("getCompletedUploads") {
      UploadResultStore.getAll(context).map { it.toMap() }
    }

    // Removes results from native storage. Call only after the results have been saved.
    AsyncFunction("acknowledgeUploads") { uploadIds: List<String> ->
      if (!UploadResultStore.acknowledge(context, uploadIds)) {
        // The results are returned again by the next getCompletedUploads() call.
        Log.w(UploadWorker.TAG, "Could not remove acknowledged upload results")
      }
    }
  }

  private fun requireFile(fileUri: String) {
    val file = UploadWorker.fileFromUri(fileUri)
    if (file == null || !file.isFile) {
      throw FileNotFoundException(fileUri)
    }
  }

  private fun requireHttpUrl(url: String) {
    if (!isHttpUrl(url)) {
      throw InvalidUrlException(url)
    }
  }

  private fun isHttpUrl(url: String) =
    url.startsWith("https://", ignoreCase = true) || url.startsWith("http://", ignoreCase = true)

  // Runs when the device has a network connection; failed attempts back off exponentially.
  private fun uploadRequest(input: Data): OneTimeWorkRequest {
    val builder = OneTimeWorkRequestBuilder<UploadWorker>()
      .setInputData(input)
      .setConstraints(
        Constraints.Builder()
          .setRequiredNetworkType(NetworkType.CONNECTED)
          .build()
      )
      .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, BACKOFF_DELAY_SECONDS, TimeUnit.SECONDS)
      .addTag(UploadWorker.TAG)

    // Expedited work is less likely to be delayed by Doze. Before Android 12, WorkManager runs
    // expedited work as a foreground service, which this worker does not provide.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
    }

    return builder.build()
  }

  private companion object {
    const val BACKOFF_DELAY_SECONDS = 30L
  }
}
