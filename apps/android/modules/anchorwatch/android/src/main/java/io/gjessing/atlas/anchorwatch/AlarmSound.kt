package io.gjessing.atlas.anchorwatch

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.min
import kotlin.math.sin

/**
 * The noise. The phone's own alarm sound, looped on the alarm stream (so it is heard with the ringer
 * off), with a built-in tone wherever that sound is missing, will not play, or has gone unanswered
 * for half a minute.
 *
 * One object for the app, main thread only: a test and a real alarm must not fight over the speaker
 * or over which volume to put back.
 */
internal object AlarmSound {
  private const val TAG = "AnchorWatch"
  private const val STREAM = AudioManager.STREAM_ALARM
  private const val RAMP_MS = 8_000L
  private const val RAMP_FROM = 0.3f
  private const val STEP_MS = 500L
  /** How long the phone's own alarm sound may take to start before the tone replaces it. */
  private const val START_GRACE_MS = 1_000L
  private const val ESCALATE_MS = 30_000L
  /** Below this share of the loudest setting the alarm raises the volume while it sounds. */
  private const val VOLUME_FLOOR = 0.7
  private const val SAMPLE_RATE = 44_100
  private val VIBRATION = longArrayOf(0, 600, 300, 600, 700)

  private val handler = Handler(Looper.getMainLooper())
  private val attributes: AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

  private var app: Context? = null
  private var alarmOn = false
  private var beganMs = 0L
  private var ramp = false
  private var player: MediaPlayer? = null
  private var tone: AudioTrack? = null
  private var focus: AudioFocusRequest? = null
  /** The user's own volume and the one we set, while the alarm has raised it. */
  private var raised: Pair<Int, Int>? = null

  private val step = Runnable { onStep() }
  private val endTest = Runnable { if (!alarmOn) silenceAll() }

  fun startAlarm(context: Context) {
    if (alarmOn) return
    alarmOn = true
    begin(context, ramp = true)
  }

  fun stopAlarm() {
    if (!alarmOn) return
    alarmOn = false
    silenceAll()
  }

  /** The same noise at the same volume, for a moment. Does nothing while a real alarm sounds. */
  fun test(context: Context, durationMs: Long) {
    if (alarmOn) return
    begin(context, ramp = false)
    handler.postDelayed(endTest, durationMs)
  }

  /** The alarm volume as it will be heard: 0 when the phone is set to mute alarms too. */
  fun volume(context: Context): Pair<Int, Int> {
    val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val notifications =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val muted =
      audio.isStreamMute(STREAM) ||
        notifications.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_NONE
    return Pair(if (muted) 0 else audio.getStreamVolume(STREAM), audio.getStreamMaxVolume(STREAM))
  }

  private fun begin(context: Context, ramp: Boolean) {
    silenceAll()
    val app = context.applicationContext
    this.app = app
    this.ramp = ramp
    beganMs = SystemClock.elapsedRealtime()
    raiseVolume(app)
    takeFocus(app)
    vibrate(app)
    startRingtone(app)
    handler.postDelayed(step, STEP_MS)
  }

  private fun silenceAll() {
    handler.removeCallbacks(step)
    handler.removeCallbacks(endTest)
    dropPlayer()
    tone?.let { runCatching { it.release() } }
    tone = null
    val app = app ?: return
    vibrator(app)?.cancel()
    dropFocus(app)
    restoreVolume(app)
  }

  private fun onStep() {
    val elapsed = SystemClock.elapsedRealtime() - beganMs
    val app = app ?: return
    val playing = runCatching { player?.isPlaying == true }.getOrDefault(false)
    if (elapsed >= START_GRACE_MS && !playing) {
      dropPlayer()
      startTone()
    }
    // Some people pick a gentle alarm to wake up to. Half a minute of it is enough.
    if (alarmOn && elapsed >= ESCALATE_MS) startTone()
    applyGain()
    // The system can cancel a vibration (a call, the power button); the loop starts it again.
    if (alarmOn && elapsed % ESCALATE_MS < STEP_MS) vibrate(app)
    handler.postDelayed(step, STEP_MS)
  }

  private fun gain(): Float {
    if (!ramp) return 1f
    val part = (SystemClock.elapsedRealtime() - beganMs).toFloat() / RAMP_MS
    return min(1f, RAMP_FROM + (1f - RAMP_FROM) * part)
  }

  private fun applyGain() {
    val gain = gain()
    runCatching { player?.setVolume(gain, gain) }
    runCatching { tone?.setVolume(gain) }
  }

  private fun startRingtone(app: Context) {
    val uri =
      runCatching {
          RingtoneManager.getActualDefaultRingtoneUri(app, RingtoneManager.TYPE_ALARM)
        }
        .getOrNull()
    if (uri == null) {
      startTone()
      return
    }
    val next = MediaPlayer()
    player = next
    try {
      next.setAudioAttributes(attributes)
      next.setDataSource(app, uri)
      next.isLooping = true
      next.setOnPreparedListener {
        if (it === player) {
          applyGain()
          it.start()
        }
      }
      next.setOnErrorListener { failed, what, extra ->
        Log.w(TAG, "alarm sound failed ($what, $extra), using the built-in tone")
        if (failed === player) {
          dropPlayer()
          startTone()
        }
        true
      }
      // Off this thread: the chosen sound may live on a slow card or in another app.
      next.prepareAsync()
    } catch (err: Exception) {
      Log.w(TAG, "alarm sound unavailable, using the built-in tone", err)
      dropPlayer()
      startTone()
    }
  }

  private fun dropPlayer() {
    player?.let { runCatching { it.release() } }
    player = null
  }

  /** Two quick high beeps and two higher ones, once a second: made here, so it is always there. */
  private fun startTone() {
    if (tone != null) return
    val samples = ShortArray(SAMPLE_RATE)
    val beep = SAMPLE_RATE * 14 / 100
    for ((index, frequency) in listOf(1_500.0, 1_500.0, 2_000.0, 2_000.0).withIndex()) {
      val start = SAMPLE_RATE * index * 20 / 100
      for (i in 0 until beep) {
        val phase = 2 * PI * frequency * i / SAMPLE_RATE
        // A little of the third harmonic carries better from a small speaker.
        val wave = 0.8 * sin(phase) + 0.2 * sin(3 * phase)
        val edge = min(1.0, min(i, beep - i) / (SAMPLE_RATE * 0.004))
        samples[start + i] = (wave * edge * Short.MAX_VALUE).toInt().toShort()
      }
    }
    try {
      val track =
        AudioTrack.Builder()
          .setAudioAttributes(attributes)
          .setAudioFormat(
            AudioFormat.Builder()
              .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
              .setSampleRate(SAMPLE_RATE)
              .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
              .build()
          )
          .setTransferMode(AudioTrack.MODE_STATIC)
          .setBufferSizeInBytes(samples.size * 2)
          .build()
      tone = track
      track.write(samples, 0, samples.size)
      track.setLoopPoints(0, samples.size, -1)
      track.setVolume(gain())
      track.play()
    } catch (err: Exception) {
      Log.e(TAG, "the built-in tone will not play either", err)
      // Let go of it, so the next step half a second later tries again.
      tone?.let { runCatching { it.release() } }
      tone = null
    }
  }

  private fun raiseVolume(app: Context) {
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val now = audio.getStreamVolume(STREAM)
    val floor = ceil(audio.getStreamMaxVolume(STREAM) * VOLUME_FLOOR).toInt()
    if (now >= floor) return
    try {
      audio.setStreamVolume(STREAM, floor, 0)
      raised = Pair(now, floor)
    } catch (err: SecurityException) {
      Log.w(TAG, "the alarm volume may not be raised", err)
    }
  }

  private fun restoreVolume(app: Context) {
    val (before, ours) = raised ?: return
    raised = null
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    // Changed by hand since: that is now what the user wants.
    if (audio.getStreamVolume(STREAM) != ours) return
    runCatching { audio.setStreamVolume(STREAM, before, 0) }
  }

  /** Asks music to stop. The alarm sounds whether or not the answer is yes. */
  private fun takeFocus(app: Context) {
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val request =
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attributes)
          .build()
      focus = request
      audio.requestAudioFocus(request)
    } else {
      @Suppress("DEPRECATION")
      audio.requestAudioFocus(null, STREAM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
    }
  }

  private fun dropFocus(app: Context) {
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focus?.let { audio.abandonAudioFocusRequest(it) }
      focus = null
    } else {
      @Suppress("DEPRECATION") audio.abandonAudioFocus(null)
    }
  }

  private fun vibrator(app: Context): Vibrator? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      (app.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
    } else {
      @Suppress("DEPRECATION")
      app.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    }

  private fun vibrate(app: Context) {
    val vibrator = vibrator(app) ?: return
    if (!vibrator.hasVibrator()) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      vibrator.vibrate(
        VibrationEffect.createWaveform(VIBRATION, 0),
        VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM),
      )
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      @Suppress("DEPRECATION")
      vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION, 0), attributes)
    } else {
      @Suppress("DEPRECATION") vibrator.vibrate(VIBRATION, 0, attributes)
    }
  }
}
