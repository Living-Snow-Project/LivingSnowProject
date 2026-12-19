package expo.modules.backgrounduploader

import android.content.Context
import android.net.Uri
import android.os.SystemClock
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.WorkerParameters
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.MalformedURLException
import java.net.URL
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

// Streams one file as the request body of a POST, as a regular WorkManager job (no foreground
// service): a record or a photo uploads well within the 10-minute limit on one run.
//
// - Network and I/O failures return Result.retry(): WorkManager waits for connectivity
//   (NetworkType.CONNECTED) and backs off before running the upload again.
// - HTTP 5xx (the server failed, not the request) also returns Result.retry(), up to
//   MAX_SERVER_ERROR_RETRIES times, so the upload can still finish while the app is closed.
// - Any other HTTP response, and a 5xx after the last retry, is final: the result, including the
//   status code, is persisted for JS, which decides whether to queue the upload again.
//
// A record upload (startRecordUpload) is a chain: the record's worker reads the new record's id
// from the response (responseIdField) and returns it as output. WorkManager merges that output
// into the input of the photo workers chained after it, which put it into their URL (urlTemplate).
// If the record's worker fails, WorkManager fails the photo workers without running them.
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

  private class Response(val httpStatus: Int, val body: String?)

  override suspend fun doWork(): Result {
    val uploadId = inputData.getString(KEY_UPLOAD_ID) ?: return Result.failure()
    val fileUri = inputData.getString(KEY_FILE_URI) ?: return Result.failure()
    val headers = decodeHeaders(inputData.getString(KEY_HEADERS))
    val responseIdField = inputData.getString(KEY_RESPONSE_ID_FIELD)

    val url = resolveUrl()
      ?: return finish(
        UploadResult.error(
          uploadId, fileUri, inputData.getString(KEY_URL_TEMPLATE) ?: "", null, "No record id for the upload URL"
        )
      )

    val file = fileFromUri(fileUri)
    if (file == null || !file.isFile) {
      return finish(UploadResult.error(uploadId, fileUri, url, null, "File not found: $fileUri"))
    }

    try {
      val response = withContext(Dispatchers.IO) {
        post(uploadId, file, url, headers, readBody = responseIdField != null)
      }
      val httpStatus = response.httpStatus

      if (httpStatus in 500..599 && runAttemptCount < MAX_SERVER_ERROR_RETRIES) {
        // Retried after WorkManager's backoff. If the server did process the request, it ignores
        // the repeat because the request carries the same Request-Id header.
        Log.w(TAG, "Upload $uploadId attempt ${runAttemptCount + 1} got HTTP $httpStatus, will retry")
        return Result.retry()
      }

      if (httpStatus !in 200..299) {
        return finish(UploadResult.error(uploadId, fileUri, url, httpStatus, "HTTP $httpStatus"))
      }

      if (responseIdField == null) {
        return finish(UploadResult.success(uploadId, fileUri, url, httpStatus))
      }

      val responseId = parseResponseId(response.body, responseIdField)
        ?: return finish(
          UploadResult.error(uploadId, fileUri, url, httpStatus, "The response has no \"$responseIdField\"")
        )

      return finish(UploadResult.success(uploadId, fileUri, url, httpStatus, responseId))
    } catch (e: CancellationException) {
      // WorkManager stopped the worker (for example, connectivity was lost, or JS cancelled the
      // upload). It reschedules the work unless it was cancelled.
      throw e
    } catch (e: MalformedURLException) {
      return finish(UploadResult.error(uploadId, fileUri, url, null, "Invalid URL: $url"))
    } catch (e: IOException) {
      Log.w(TAG, "Upload $uploadId attempt ${runAttemptCount + 1} failed, will retry", e)
      return Result.retry()
    } catch (e: Exception) {
      // Not retryable here (for example, an invalid header). Record it so JS does not wait forever.
      Log.e(TAG, "Upload $uploadId failed", e)
      return finish(UploadResult.error(uploadId, fileUri, url, null, e.toString()))
    }
  }

  // A photo of a record upload has a URL template instead of a URL; the record's id comes from
  // the output of the record's worker.
  private fun resolveUrl(): String? {
    inputData.getString(KEY_URL)?.let { return it }

    val template = inputData.getString(KEY_URL_TEMPLATE) ?: return null
    val responseId = inputData.getString(KEY_RESPONSE_ID) ?: return null

    return template.replace(ID_PLACEHOLDER, Uri.encode(responseId))
  }

  private fun post(
    uploadId: String,
    file: File,
    url: String,
    headers: Map<String, String>,
    readBody: Boolean,
  ): Response {
    val connection = URL(url).openConnection() as HttpURLConnection

    try {
      val totalBytes = file.length()

      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.useCaches = false
      connection.connectTimeout = CONNECT_TIMEOUT_MS
      connection.readTimeout = READ_TIMEOUT_MS
      connection.setFixedLengthStreamingMode(totalBytes)
      headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }

      var bytesSent = 0L
      var lastProgressAt = 0L
      val buffer = ByteArray(BUFFER_SIZE)

      file.inputStream().use { input ->
        connection.outputStream.use { output ->
          while (true) {
            if (isStopped) {
              throw CancellationException("Upload $uploadId stopped")
            }

            val read = input.read(buffer)
            if (read == -1) {
              break
            }

            output.write(buffer, 0, read)
            bytesSent += read

            val now = SystemClock.elapsedRealtime()
            if (now - lastProgressAt >= PROGRESS_INTERVAL_MS || bytesSent == totalBytes) {
              lastProgressAt = now
              UploadEvents.listener?.onProgress(uploadId, bytesSent, totalBytes)
            }
          }
        }
      }

      val httpStatus = connection.responseCode
      if (httpStatus == -1) {
        throw IOException("Response was not valid HTTP")
      }

      val body = if (readBody && httpStatus in 200..299) readBody(connection) else null

      return Response(httpStatus, body)
    } finally {
      connection.disconnect()
    }
  }

  private fun finish(result: UploadResult): Result {
    if (!UploadResultStore.save(applicationContext, result)) {
      // Nothing was recorded for JS, so run again rather than lose the outcome. The server
      // ignores the repeat because the request carries the same Request-Id header.
      Log.e(TAG, "Could not persist the result of upload ${result.uploadId}, will retry")
      return Result.retry()
    }

    UploadEvents.listener?.onComplete(result)

    if (result.status != UploadResult.STATUS_SUCCESS) {
      return Result.failure()
    }

    val responseId = result.responseId ?: return Result.success()

    return Result.success(Data.Builder().putString(KEY_RESPONSE_ID, responseId).build())
  }

  companion object {
    const val TAG = "BackgroundUploader"
    const val ID_PLACEHOLDER = "{id}"

    private const val KEY_UPLOAD_ID = "uploadId"
    private const val KEY_FILE_URI = "fileUri"
    private const val KEY_URL = "url"
    private const val KEY_URL_TEMPLATE = "urlTemplate"
    private const val KEY_HEADERS = "headers"
    private const val KEY_RESPONSE_ID_FIELD = "responseIdField"

    // output of a record's worker, merged into the input of its photo workers
    private const val KEY_RESPONSE_ID = "responseId"

    private const val BUFFER_SIZE = 64 * 1024
    private const val MAX_RESPONSE_BYTES = 256 * 1024
    private const val PROGRESS_INTERVAL_MS = 250L
    private const val CONNECT_TIMEOUT_MS = 30_000
    private const val READ_TIMEOUT_MS = 60_000

    // Retries of an HTTP 5xx before it is final. Runs of the worker that failed for other reasons
    // (network) count too. With the 30 s exponential backoff the retries come after about 30 s,
    // 1, 2 and 4 minutes.
    private const val MAX_SERVER_ERROR_RETRIES = 4

    // POSTs the file to url.
    fun inputData(uploadId: String, fileUri: String, url: String, headers: Map<String, String>): Data =
      Data.Builder()
        .putString(KEY_UPLOAD_ID, uploadId)
        .putString(KEY_FILE_URI, fileUri)
        .putString(KEY_URL, url)
        .putString(KEY_HEADERS, JSONObject(headers).toString())
        .build()

    // POSTs the file to url and returns the response's responseIdField as output.
    fun recordInputData(
      uploadId: String,
      fileUri: String,
      url: String,
      headers: Map<String, String>,
      responseIdField: String,
    ): Data =
      Data.Builder()
        .putAll(inputData(uploadId, fileUri, url, headers))
        .putString(KEY_RESPONSE_ID_FIELD, responseIdField)
        .build()

    // POSTs the file to urlTemplate, with {id} replaced by the id the record's worker returned.
    fun photoInputData(
      uploadId: String,
      fileUri: String,
      urlTemplate: String,
      headers: Map<String, String>,
    ): Data =
      Data.Builder()
        .putString(KEY_UPLOAD_ID, uploadId)
        .putString(KEY_FILE_URI, fileUri)
        .putString(KEY_URL_TEMPLATE, urlTemplate)
        .putString(KEY_HEADERS, JSONObject(headers).toString())
        .build()

    // Accepts file:// URIs (what expo-file-system returns) and absolute paths.
    fun fileFromUri(fileUri: String): File? {
      if (fileUri.startsWith("/")) {
        return File(fileUri)
      }

      val uri = Uri.parse(fileUri)
      val path = uri.path

      return if (uri.scheme == "file" && path != null) File(path) else null
    }

    private fun decodeHeaders(json: String?): Map<String, String> {
      if (json == null) {
        return emptyMap()
      }

      val obj = JSONObject(json)
      return obj.keys().asSequence().associateWith { obj.getString(it) }
    }

    // Returns null if the response is larger than MAX_RESPONSE_BYTES.
    private fun readBody(connection: HttpURLConnection): String? {
      connection.inputStream.use { input ->
        val body = ByteArrayOutputStream()
        val buffer = ByteArray(8 * 1024)

        while (true) {
          val read = input.read(buffer)
          if (read == -1) {
            break
          }

          if (body.size() + read > MAX_RESPONSE_BYTES) {
            return null
          }

          body.write(buffer, 0, read)
        }

        return body.toString(Charsets.UTF_8.name())
      }
    }

    private fun parseResponseId(body: String?, field: String): String? {
      if (body == null) {
        return null
      }

      return try {
        val obj = JSONObject(body)
        if (obj.isNull(field)) null else obj.get(field).toString().takeIf { it.isNotEmpty() }
      } catch (e: JSONException) {
        null
      }
    }
  }
}
