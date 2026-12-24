package io.gjessing.atlas.anchorwatch

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

/** What is wrong, least serious first: a higher severity breaks the silence of a lower one. */
enum class AnchorAlarm(val id: String, val severity: Int) {
  NONE("none", 0),
  COARSE("coarse", 1),
  LOST("lost", 2),
  DRAGGING("dragging", 3),
}

/** One GPS fix. `atMs` is on the same monotonic clock as every `nowMs` below, never the wall clock. */
data class AnchorFix(val lat: Double, val lng: Double, val accuracyM: Double?, val atMs: Long)

/**
 * The decisions of the anchor alarm (docs/BOAT.md B16), with no Android in them: fixes and the time
 * are passed in, so every rule can be tested.
 *
 * The rule everything else rests on: **there is never more than a minute without a good fix and
 * without an alarm.** `LOST` covers the case with no fixes at all, `COARSE` every other case (it
 * counts from the last good fix, so a mix of gaps and poor fixes cannot slip between the two).
 *
 * `LOST` and `COARSE` end by themselves as soon as a good fix arrives, since the phone can see
 * again. `DRAGGING` stays until somebody silences it: a boat that swings back inside may still have
 * an anchor that let go, and an alarm that stops on its own tells a half-awake skipper nothing.
 */
class AnchorWatch(
  lat: Double,
  lng: Double,
  radiusM: Double,
  nowMs: Long,
  dragging: Boolean = false,
  silencedUntilMs: Long? = null,
  silencedSeverity: Int = 0,
) {
  var lat = lat
    private set

  var lng = lng
    private set

  var radiusM = radiusM
    private set

  /** Latest fix, good or coarse. */
  var lastFix: AnchorFix? = null
    private set

  var distanceM: Double? = null
    private set

  /** A dragging alarm is raised and nobody has answered it yet, wherever the boat is now. */
  var dragging = dragging
    private set

  /** Dragging is still raised, but the latest good fix is inside the circle again. */
  var backInside = false
    private set

  var silencedUntilMs = silencedUntilMs
    private set

  var silencedSeverity = silencedSeverity
    private set

  var alarm = AnchorAlarm.NONE
    private set

  /** Whether the phone should be making noise right now. */
  val sounding: Boolean
    get() = alarm != AnchorAlarm.NONE && silencedUntilMs == null

  private val beganMs = nowMs
  private var lastGoodMs: Long? = null
  private var outsideSinceMs: Long? = null
  private var outsideFixes = 0

  init {
    refresh(nowMs)
  }

  /** The worst accuracy a fix may have and still say where the boat is. */
  val accuracyLimitM: Double
    get() = max(MIN_ACCURACY_LIMIT_M, radiusM / 2)

  fun onFix(fix: AnchorFix, nowMs: Long) {
    // A cached or repeated position is not news, and must not pass for a live one.
    val newest = lastFix?.atMs
    val stale = fix.atMs < beganMs || (newest != null && fix.atMs <= newest)
    if (!stale && fix.lat.isFinite() && fix.lng.isFinite()) take(fix, nowMs)
    refresh(nowMs)
  }

  private fun take(raw: AnchorFix, nowMs: Long) {
    val fix = raw.copy(atMs = min(raw.atMs, nowMs), accuracyM = raw.accuracyM?.takeIf { it > 0 })
    val distance = distanceBetweenM(lat, lng, fix.lat, fix.lng)
    lastFix = fix
    distanceM = distance

    // A coarse fix neither raises nor clears anything.
    val accuracy = fix.accuracyM
    if (accuracy == null || !(accuracy <= accuracyLimitM)) return
    lastGoodMs = fix.atMs

    if (distance <= radiusM) {
      forgetPending()
      if (dragging) {
        // Already answered with "silence": the boat is back, so there is nothing to sound again.
        if (silencedUntilMs != null && silencedSeverity >= AnchorAlarm.DRAGGING.severity) {
          dragging = false
        } else {
          backInside = true
        }
      }
      return
    }

    backInside = false
    val since = outsideSinceMs ?: fix.atMs.also { outsideSinceMs = it }
    outsideFixes += 1
    if (outsideFixes >= 2 && fix.atMs - since >= DRAG_MS) dragging = true
  }

  /** Re-evaluate as time passes. Call it at least once a second: "no fix" is only seen here. */
  fun refresh(nowMs: Long) {
    silencedUntilMs?.let { if (nowMs >= it) endSilence() }
    val lastAnyMs = lastFix?.atMs ?: beganMs
    alarm =
      when {
        dragging -> AnchorAlarm.DRAGGING
        nowMs - lastAnyMs >= BLIND_MS -> AnchorAlarm.LOST
        nowMs - (lastGoodMs ?: beganMs) >= BLIND_MS -> AnchorAlarm.COARSE
        else -> AnchorAlarm.NONE
      }
    if (silencedUntilMs != null && alarm.severity > silencedSeverity) endSilence()
  }

  /**
   * Answer the alarm that is raised. With nothing raised this does nothing on purpose: silence is
   * never given in advance.
   */
  fun silence(durationMs: Long, nowMs: Long) {
    refresh(nowMs)
    if (dragging && backInside) {
      dragging = false
      backInside = false
      refresh(nowMs)
    }
    if (alarm == AnchorAlarm.NONE) return
    silencedUntilMs = nowMs + durationMs
    silencedSeverity = alarm.severity
  }

  /**
   * Move the drop point or change the radius. What was measured against the old circle no longer
   * counts, so dragging is judged afresh; an alarm about the position itself is still true.
   */
  fun move(lat: Double, lng: Double, radiusM: Double, nowMs: Long) {
    this.lat = lat
    this.lng = lng
    this.radiusM = radiusM
    if (dragging) endSilence()
    dragging = false
    backInside = false
    forgetPending()
    distanceM = lastFix?.let { distanceBetweenM(lat, lng, it.lat, it.lng) }
    refresh(nowMs)
  }

  private fun forgetPending() {
    outsideSinceMs = null
    outsideFixes = 0
  }

  private fun endSilence() {
    silencedUntilMs = null
    silencedSeverity = 0
  }

  companion object {
    const val DRAG_MS = 10_000L
    const val BLIND_MS = 60_000L
    const val MIN_ACCURACY_LIMIT_M = 25.0
    private const val EARTH_RADIUS_M = 6_371_008.8

    fun distanceBetweenM(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
      val dLat = Math.toRadians(lat2 - lat1)
      val dLng = Math.toRadians(lng2 - lng1)
      val a =
        sin(dLat / 2) * sin(dLat / 2) +
          cos(Math.toRadians(lat1)) *
            cos(Math.toRadians(lat2)) *
            sin(dLng / 2) *
            sin(dLng / 2)
      return 2 * EARTH_RADIUS_M * asin(min(1.0, sqrt(a)))
    }
  }
}
