package expo.modules.backgrounduploader

import android.content.Context
import android.util.Log

// Completed uploads wait here until JS has saved them and acknowledges them. Each result has its
// own key, so concurrent workers never overwrite each other, and writes use commit() so a result
// is on disk before the worker reports to WorkManager.
internal object UploadResultStore {
  private const val PREFS_NAME = "expo.modules.backgrounduploader.results"
  private const val KEY_PREFIX = "result:"

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  @Synchronized
  fun save(context: Context, result: UploadResult): Boolean =
    prefs(context).edit().putString(KEY_PREFIX + result.uploadId, result.toJson()).commit()

  // Returns every stored result, oldest first. Results stay stored until acknowledged.
  @Synchronized
  fun getAll(context: Context): List<UploadResult> {
    val prefs = prefs(context)
    val unreadable = mutableListOf<String>()

    val results = prefs.all
      .filterKeys { it.startsWith(KEY_PREFIX) }
      .mapNotNull { (key, value) ->
        val result = (value as? String)?.let { UploadResult.fromJson(it) }

        if (result == null) {
          unreadable.add(key)
        }

        result
      }

    // JS never sees these, so it can never acknowledge them
    if (unreadable.isNotEmpty()) {
      Log.w(UploadWorker.TAG, "Discarding unreadable upload results $unreadable")
      val editor = prefs.edit()
      unreadable.forEach { editor.remove(it) }
      editor.commit()
    }

    return results.sortedBy { it.completedAt }
  }

  @Synchronized
  fun acknowledge(context: Context, uploadIds: List<String>): Boolean {
    if (uploadIds.isEmpty()) {
      return true
    }

    val editor = prefs(context).edit()
    uploadIds.forEach { editor.remove(KEY_PREFIX + it) }
    return editor.commit()
  }
}
