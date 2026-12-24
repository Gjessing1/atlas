package io.gjessing.atlas.anchorwatch

import kotlin.random.Random
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val LAT = 59.9
private const val LNG = 10.7
private const val T0 = 5_000_000L
private const val FIVE_MIN = 300_000L
private const val METRES_PER_DEGREE = 111_195.08

class AnchorWatchTest {
  private fun watch(radiusM: Double = 50.0) = AnchorWatch(LAT, LNG, radiusM, T0)

  /** A fix `metres` north of the drop point, `s` seconds into the watch. */
  private fun AnchorWatch.fix(s: Number, metres: Double, accuracyM: Double? = 5.0) {
    val at = T0 + (s.toDouble() * 1000).toLong()
    onFix(AnchorFix(LAT + metres / METRES_PER_DEGREE, LNG, accuracyM, at), at)
  }

  private fun AnchorWatch.at(s: Number): AnchorAlarm {
    refresh(T0 + (s.toDouble() * 1000).toLong())
    return alarm
  }

  private fun AnchorWatch.silenceAt(s: Int) = silence(FIVE_MIN, T0 + s * 1000L)

  private fun dragged(): AnchorWatch =
    watch().apply {
      fix(0, 63.0)
      fix(10, 63.0)
    }

  @Test
  fun distanceIsMeasuredFromTheDropPoint() {
    val watch = watch()
    watch.fix(1, 63.0)
    assertEquals(63.0, watch.distanceM!!, 0.1)
    // One minute of longitude at 60 degrees north is half a nautical mile.
    assertEquals(926.0, AnchorWatch.distanceBetweenM(60.0, 10.0, 60.0, 10.0 + 1 / 60.0), 2.0)
  }

  @Test
  fun quietInsideTheCircle() {
    val watch = watch()
    for (s in 0..600 step 2) {
      watch.fix(s, 49.0)
      assertEquals(AnchorAlarm.NONE, watch.at(s))
    }
  }

  @Test
  fun draggingAfterTenSecondsOutside() {
    val watch = watch()
    watch.fix(0, 51.0)
    watch.fix(9.9, 60.0)
    assertEquals(AnchorAlarm.NONE, watch.alarm)
    watch.fix(10, 60.0)
    assertEquals(AnchorAlarm.DRAGGING, watch.alarm)
    assertTrue(watch.sounding)
  }

  @Test
  fun oneFixOutsideIsNotEnoughHoweverLongAgo() {
    val watch = watch()
    watch.fix(0, 80.0)
    assertEquals(AnchorAlarm.NONE, watch.at(59))
    assertEquals(AnchorAlarm.LOST, watch.at(60))
  }

  @Test
  fun oneGoodFixInsideStartsTheTenSecondsAgain() {
    val watch = watch()
    watch.fix(0, 60.0)
    watch.fix(8, 60.0)
    watch.fix(9, 40.0)
    watch.fix(10, 60.0)
    watch.fix(19, 60.0)
    assertEquals(AnchorAlarm.NONE, watch.alarm)
    watch.fix(20, 60.0)
    assertEquals(AnchorAlarm.DRAGGING, watch.alarm)
  }

  @Test
  fun aCoarseFixNeitherRaisesNorClears() {
    val outside = watch()
    outside.fix(0, 90.0, 26.0)
    outside.fix(12, 90.0, 26.0)
    assertEquals(AnchorAlarm.NONE, outside.alarm)

    val pending = watch()
    pending.fix(0, 60.0)
    pending.fix(5, 10.0, 26.0)
    pending.fix(10, 60.0)
    assertEquals(AnchorAlarm.DRAGGING, pending.alarm)

    val raised = dragged()
    raised.fix(12, 10.0, 26.0)
    assertFalse(raised.backInside)
  }

  @Test
  fun theAccuracyLimitFollowsTheRadius() {
    assertEquals(25.0, watch(20.0).accuracyLimitM, 0.0)
    assertEquals(25.0, watch(50.0).accuracyLimitM, 0.0)
    assertEquals(100.0, watch(200.0).accuracyLimitM, 0.0)

    val small = watch()
    small.fix(0, 60.0, 25.0)
    small.fix(10, 60.0, 25.0)
    assertEquals(AnchorAlarm.DRAGGING, small.alarm)
  }

  @Test
  fun unknownAccuracyIsCoarse() {
    for (accuracy in listOf(null, 0.0, Double.NaN)) {
      val watch = watch()
      for (s in 0..58 step 2) watch.fix(s, 10.0, accuracy)
      assertEquals(AnchorAlarm.NONE, watch.at(59))
      assertEquals(AnchorAlarm.COARSE, watch.at(60))
    }
  }

  @Test
  fun lostWhenTheFirstFixNeverComes() {
    val watch = watch()
    assertEquals(AnchorAlarm.NONE, watch.at(59.9))
    assertEquals(AnchorAlarm.LOST, watch.at(60))
    assertNull(watch.distanceM)
  }

  @Test
  fun lostEndsWithAGoodFix() {
    val watch = watch()
    watch.fix(1, 10.0)
    assertEquals(AnchorAlarm.LOST, watch.at(61))
    watch.fix(62, 10.0)
    assertEquals(AnchorAlarm.NONE, watch.alarm)
    assertFalse(watch.sounding)
  }

  @Test
  fun aCoarseFixAfterLostDoesNotBuyAnotherMinute() {
    val watch = watch()
    watch.fix(1, 10.0)
    watch.at(61)
    watch.fix(62, 10.0, 80.0)
    assertEquals(AnchorAlarm.COARSE, watch.alarm)
    assertTrue(watch.sounding)
  }

  @Test
  fun oldAndRepeatedPositionsAreNotNews() {
    val watch = watch()
    watch.fix(-5, 10.0)
    assertNull(watch.lastFix)
    val fix = AnchorFix(LAT, LNG, 5.0, T0 + 1000)
    watch.onFix(fix, T0 + 1000)
    for (s in 2..61) watch.onFix(fix, T0 + s * 1000L)
    assertEquals(AnchorAlarm.LOST, watch.alarm)
  }

  @Test
  fun aFixFromTheFutureDoesNotHideALossLater() {
    val watch = watch()
    watch.onFix(AnchorFix(LAT, LNG, 5.0, T0 + 3_600_000), T0 + 1000)
    assertEquals(AnchorAlarm.LOST, watch.at(61))
  }

  @Test
  fun nonsenseIsIgnored() {
    val watch = watch()
    watch.onFix(AnchorFix(Double.NaN, LNG, 5.0, T0 + 1000), T0 + 1000)
    assertNull(watch.lastFix)
  }

  @Test
  fun draggingOutranksALostPosition() {
    val watch = dragged()
    assertEquals(AnchorAlarm.DRAGGING, watch.at(500))
  }

  @Test
  fun draggingStaysUntilAnswered() {
    val watch = dragged()
    watch.fix(12, 30.0)
    assertEquals(AnchorAlarm.DRAGGING, watch.alarm)
    assertTrue(watch.sounding)
    assertTrue(watch.backInside)
    watch.fix(14, 70.0)
    assertFalse(watch.backInside)
    watch.fix(16, 30.0)
    watch.silenceAt(17)
    assertEquals(AnchorAlarm.NONE, watch.alarm)
    assertNull(watch.silencedUntilMs)
  }

  @Test
  fun silenceEndsAfterFiveMinutesIfStillTrue() {
    val watch = dragged()
    watch.silenceAt(20)
    assertEquals(AnchorAlarm.DRAGGING, watch.alarm)
    for (s in 22..318 step 2) {
      watch.fix(s, 70.0)
      assertFalse(watch.sounding)
    }
    watch.fix(320, 70.0)
    assertTrue(watch.sounding)
    assertNull(watch.silencedUntilMs)
  }

  @Test
  fun silencedAndBackInsideDoesNotSoundAgain() {
    val watch = dragged()
    watch.silenceAt(20)
    for (s in 22..400 step 2) {
      watch.fix(s, 30.0)
      assertEquals(AnchorAlarm.NONE, watch.alarm)
    }
  }

  @Test
  fun aMoreSeriousAlarmBreaksTheSilence() {
    val watch = watch()
    for (s in 0..60 step 2) watch.fix(s, 10.0, 80.0)
    assertEquals(AnchorAlarm.COARSE, watch.alarm)
    watch.silenceAt(61)
    assertFalse(watch.sounding)
    assertEquals(AnchorAlarm.LOST, watch.at(120))
    assertTrue(watch.sounding)
    watch.silenceAt(121)
    assertFalse(watch.sounding)
    watch.fix(130, 70.0)
    watch.fix(140, 70.0)
    assertEquals(AnchorAlarm.DRAGGING, watch.alarm)
    assertTrue(watch.sounding)
  }

  @Test
  fun aLessSeriousAlarmDoesNot() {
    val watch = watch()
    watch.at(60)
    watch.silenceAt(61)
    watch.fix(70, 10.0, 80.0)
    assertEquals(AnchorAlarm.COARSE, watch.alarm)
    assertFalse(watch.sounding)
    watch.at(361)
    assertTrue(watch.sounding)
  }

  @Test
  fun silenceIsNeverGivenInAdvance() {
    val watch = watch()
    watch.fix(0, 60.0)
    watch.silenceAt(1)
    assertNull(watch.silencedUntilMs)
    watch.fix(10, 60.0)
    assertTrue(watch.sounding)
  }

  @Test
  fun movingTheCircleJudgesAfresh() {
    val pending = watch()
    pending.fix(0, 60.0)
    pending.fix(8, 60.0)
    pending.move(LAT, LNG, 55.0, T0 + 9000)
    pending.fix(11, 60.0)
    pending.fix(20, 60.0)
    assertEquals(AnchorAlarm.NONE, pending.alarm)
    pending.fix(21, 60.0)
    assertEquals(AnchorAlarm.DRAGGING, pending.alarm)

    val silenced = dragged()
    silenced.silenceAt(11)
    silenced.move(LAT, LNG, 100.0, T0 + 12_000)
    assertEquals(AnchorAlarm.NONE, silenced.alarm)
    assertNull(silenced.silencedUntilMs)
    assertEquals(63.0, silenced.distanceM!!, 0.1)
  }

  @Test
  fun movingTheCircleDoesNotHideALostPosition() {
    val watch = watch()
    watch.at(60)
    watch.silenceAt(61)
    watch.move(LAT, LNG, 80.0, T0 + 62_000)
    assertEquals(AnchorAlarm.LOST, watch.alarm)
    assertNotNull(watch.silencedUntilMs)
  }

  @Test
  fun aRestoredAlarmGoesOn() {
    val sounding = AnchorWatch(LAT, LNG, 50.0, T0, dragging = true)
    assertTrue(sounding.sounding)
    val silenced =
      AnchorWatch(LAT, LNG, 50.0, T0, true, T0 + 60_000, AnchorAlarm.DRAGGING.severity)
    assertFalse(silenced.sounding)
    silenced.at(60)
    assertTrue(silenced.sounding)
  }

  /** The promise of the whole class: a minute without a good fix is never a quiet minute. */
  @Test
  fun neverBlindAndQuiet() {
    val random = Random(7)
    repeat(300) {
      val watch = watch()
      var lastGood = T0
      var seconds = 0
      while (seconds < 900) {
        seconds += 1
        val now = T0 + seconds * 1000L
        if (random.nextInt(100) < 4) {
          val accuracy = if (random.nextInt(4) == 0) 5.0 else 80.0
          watch.fix(seconds, 20.0, accuracy)
          if (accuracy == 5.0) lastGood = now
        }
        watch.refresh(now)
        assertEquals(now - lastGood >= 60_000, watch.sounding)
      }
    }
  }
}
