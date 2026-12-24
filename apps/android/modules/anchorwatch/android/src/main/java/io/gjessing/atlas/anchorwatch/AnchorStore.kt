package io.gjessing.atlas.anchorwatch

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONException
import org.json.JSONObject

/**
 * The watch as it is written to disk. `ended` means the system stopped it and the user has not been
 * told yet; a watch the user stopped leaves no record at all.
 */
internal data class AnchorRecord(
  val lat: Double,
  val lng: Double,
  val radiusM: Double,
  val startedAtMs: Long,
  val bootCount: Int,
  val ended: Boolean = false,
  val dragging: Boolean = false,
  /** Monotonic, so only meaningful within `bootCount`. */
  val silencedUntilMs: Long? = null,
  val silencedSeverity: Int = 0,
)

internal class AnchorStore(private val context: Context) {
  /** Storage that is readable after a restart before the phone is unlocked, for AnchorBootReceiver. */
  private val prefs =
    context
      .createDeviceProtectedStorageContext()
      .getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  /** Counts restarts of the phone; -1 where the system does not say. */
  val bootCount: Int
    get() = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

  fun read(): AnchorRecord? {
    val raw = prefs.getString(KEY_RECORD, null) ?: return null
    return try {
      val json = JSONObject(raw)
      AnchorRecord(
        lat = json.getDouble("lat"),
        lng = json.getDouble("lng"),
        radiusM = json.getDouble("radiusM"),
        startedAtMs = json.getLong("startedAtMs"),
        bootCount = json.getInt("bootCount"),
        ended = json.optBoolean("ended"),
        dragging = json.optBoolean("dragging"),
        silencedUntilMs =
          if (json.has("silencedUntilMs")) json.getLong("silencedUntilMs") else null,
        silencedSeverity = json.optInt("silencedSeverity"),
      )
    } catch (err: JSONException) {
      null
    }
  }

  /** Written at once, not "soon": the next thing to happen may be the process dying. */
  @SuppressLint("ApplySharedPref")
  fun write(record: AnchorRecord) {
    val json =
      JSONObject()
        .put("lat", record.lat)
        .put("lng", record.lng)
        .put("radiusM", record.radiusM)
        .put("startedAtMs", record.startedAtMs)
        .put("bootCount", record.bootCount)
        .put("ended", record.ended)
        .put("dragging", record.dragging)
        .put("silencedUntilMs", record.silencedUntilMs)
        .put("silencedSeverity", record.silencedSeverity)
        .put("savedElapsedMs", SystemClock.elapsedRealtime())
    prefs.edit().putString(KEY_RECORD, json.toString()).commit()
  }

  @SuppressLint("ApplySharedPref")
  fun clear() {
    prefs.edit().remove(KEY_RECORD).commit()
  }

  /** Whether the phone has restarted since the record was written. */
  fun rebootedSince(record: AnchorRecord): Boolean {
    val now = bootCount
    if (now >= 0 && record.bootCount >= 0) return now != record.bootCount
    val saved =
      try {
        JSONObject(prefs.getString(KEY_RECORD, null) ?: "{}").optLong("savedElapsedMs")
      } catch (err: JSONException) {
        0L
      }
    return SystemClock.elapsedRealtime() < saved
  }

  private companion object {
    const val PREFS = "atlas_anchor_watch"
    const val KEY_RECORD = "record"
  }
}
