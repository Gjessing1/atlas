package io.gjessing.atlas.anchorwatch

import kotlin.math.ceil
import kotlin.math.roundToInt

/** Everything the watch says, kept free of Android so the wording is tested with the rules. */
object AnchorTexts {
  /** Outside is rounded up, so the text never reads "50 m of 50 m" while the alarm sounds. */
  fun metres(distanceM: Double, radiusM: Double): String =
    "${if (distanceM > radiusM) ceil(distanceM).toInt() else distanceM.roundToInt()} m"

  fun quietTitle(watch: AnchorWatch): String {
    val distance = watch.distanceM ?: return "Anchor watch · waiting for position"
    return "Anchor watch · ${metres(distance, watch.radiusM)} of ${watch.radiusM.roundToInt()} m"
  }

  /** The time of the position, not of the text: it stands still when the positions do. */
  fun quietText(fixTime: String?, silencedUntil: String?): String {
    val updated = if (fixTime == null) "No position yet" else "Updated $fixTime"
    return if (silencedUntil == null) updated else "$updated · alarm silenced until $silencedUntil"
  }

  fun alarmTitle(watch: AnchorWatch): String =
    when (watch.alarm) {
      AnchorAlarm.DRAGGING ->
        if (watch.backInside) "Boat is back inside, but the anchor may have dragged"
        else "Anchor may be dragging"
      AnchorAlarm.LOST -> "Position lost"
      AnchorAlarm.COARSE -> "Position too coarse"
      AnchorAlarm.NONE -> "Anchor watch"
    }

  fun alarmText(watch: AnchorWatch): String {
    val limit = "limit ${watch.radiusM.roundToInt()} m"
    return when (watch.alarm) {
      AnchorAlarm.DRAGGING -> {
        val distance = watch.distanceM
        if (distance == null) "The boat left the circle ($limit)"
        else "${metres(distance, watch.radiusM)} from the drop point ($limit)"
      }
      AnchorAlarm.LOST -> "The anchor alarm cannot see the boat"
      AnchorAlarm.COARSE -> {
        val accuracy = watch.lastFix?.accuracyM
        if (accuracy == null) "Accuracy unknown, $limit" else "±${ceil(accuracy).toInt()} m, $limit"
      }
      AnchorAlarm.NONE -> ""
    }
  }
}
