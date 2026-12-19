package expo.modules.backgrounduploader

import org.json.JSONException
import org.json.JSONObject

// Outcome of one upload, persisted until JS drains it. The same shape is produced on iOS.
internal data class UploadResult(
  val uploadId: String,
  val fileUri: String,
  val url: String,
  val status: String, // STATUS_SUCCESS or STATUS_ERROR
  val httpStatus: Int?, // null when no HTTP response was received
  val error: String?,
  val completedAt: Long, // epoch milliseconds
  val responseId: String? = null, // a record upload's id from the response; null otherwise
) {
  fun toJson(): String = JSONObject()
    .put("uploadId", uploadId)
    .put("fileUri", fileUri)
    .put("url", url)
    .put("status", status)
    .put("httpStatus", httpStatus ?: JSONObject.NULL)
    .put("error", error ?: JSONObject.NULL)
    .put("completedAt", completedAt)
    .put("responseId", responseId ?: JSONObject.NULL)
    .toString()

  fun toMap(): Map<String, Any?> = mapOf(
    "uploadId" to uploadId,
    "fileUri" to fileUri,
    "url" to url,
    "status" to status,
    "httpStatus" to httpStatus,
    "error" to error,
    "completedAt" to completedAt.toDouble(),
    "responseId" to responseId,
  )

  companion object {
    const val STATUS_SUCCESS = "success"
    const val STATUS_ERROR = "error"

    fun success(uploadId: String, fileUri: String, url: String, httpStatus: Int, responseId: String? = null) =
      UploadResult(uploadId, fileUri, url, STATUS_SUCCESS, httpStatus, null, System.currentTimeMillis(), responseId)

    fun error(uploadId: String, fileUri: String, url: String, httpStatus: Int?, error: String) =
      UploadResult(uploadId, fileUri, url, STATUS_ERROR, httpStatus, error, System.currentTimeMillis())

    fun fromJson(json: String): UploadResult? = try {
      val obj = JSONObject(json)
      UploadResult(
        uploadId = obj.getString("uploadId"),
        fileUri = obj.getString("fileUri"),
        url = obj.getString("url"),
        status = obj.getString("status"),
        httpStatus = if (obj.isNull("httpStatus")) null else obj.getInt("httpStatus"),
        error = if (obj.isNull("error")) null else obj.getString("error"),
        completedAt = obj.getLong("completedAt"),
        // results saved before record uploads existed have no responseId
        responseId = if (obj.isNull("responseId")) null else obj.getString("responseId"),
      )
    } catch (e: JSONException) {
      null
    }
  }
}
