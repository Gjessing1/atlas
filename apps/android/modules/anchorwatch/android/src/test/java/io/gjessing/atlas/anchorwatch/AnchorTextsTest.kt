package io.gjessing.atlas.anchorwatch

import org.junit.Assert.assertEquals
import org.junit.Test

class AnchorTextsTest {
  private fun watch(metres: Double, accuracyM: Double?, vararg seconds: Int): AnchorWatch {
    val watch = AnchorWatch(59.9, 10.7, 50.0, 0)
    for (s in seconds) {
      watch.onFix(AnchorFix(59.9 + metres / 111_195.08, 10.7, accuracyM, s * 1000L), s * 1000L)
    }
    return watch
  }

  private fun line(watch: AnchorWatch) =
    "${AnchorTexts.alarmTitle(watch)} — ${AnchorTexts.alarmText(watch)}"

  @Test
  fun quiet() {
    assertEquals("Anchor watch · 18 m of 50 m", AnchorTexts.quietTitle(watch(18.2, 5.0, 1)))
    assertEquals("Anchor watch · waiting for position", AnchorTexts.quietTitle(watch(0.0, 5.0)))
    assertEquals("Updated 02:14", AnchorTexts.quietText("02:14", null))
    assertEquals("No position yet", AnchorTexts.quietText(null, null))
    assertEquals(
      "Updated 02:14 · alarm silenced until 02:19",
      AnchorTexts.quietText("02:14", "02:19"),
    )
  }

  @Test
  fun dragging() {
    val watch = watch(62.7, 5.0, 1, 11)
    assertEquals("Anchor may be dragging — 63 m from the drop point (limit 50 m)", line(watch))
    watch.onFix(AnchorFix(59.9, 10.7, 5.0, 12_000), 12_000)
    assertEquals(
      "Boat is back inside, but the anchor may have dragged — " +
        "0 m from the drop point (limit 50 m)",
      line(watch),
    )
  }

  @Test
  fun justOutsideNeverReadsAsTheLimit() {
    assertEquals("Anchor watch · 51 m of 50 m", AnchorTexts.quietTitle(watch(50.2, 5.0, 1)))
  }

  @Test
  fun lost() {
    val watch = watch(0.0, 5.0)
    watch.refresh(60_000)
    assertEquals("Position lost — The anchor alarm cannot see the boat", line(watch))
  }

  @Test
  fun coarse() {
    val watch = watch(0.0, 79.5, 1)
    watch.refresh(60_000)
    assertEquals("Position too coarse — ±80 m, limit 50 m", line(watch))
    val unknown = watch(0.0, null, 1)
    unknown.refresh(60_000)
    assertEquals("Position too coarse — Accuracy unknown, limit 50 m", line(unknown))
  }
}
