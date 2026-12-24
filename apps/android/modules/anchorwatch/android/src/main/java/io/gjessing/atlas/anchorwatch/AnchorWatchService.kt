package io.gjessing.atlas.anchorwatch

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlin.math.abs

/**
 * Keeps watch over an anchored boat with the screen off and the app gone (docs/BOAT.md B14, B18).
 *
 * Fixes come straight from the phone's GPS (`LocationManager.GPS_PROVIDER`), not from the fused
 * provider of Play Services that the rest of the app uses: that one mixes in Wi-Fi and cell positions
 * and may answer from memory, and here a position that is not measured now is worse than none.
 *
 * Always started with `startService`, never `startForegroundService`: the latter kills the app if
 * Android then refuses the foreground state, and a refusal is exactly what must be survived and told.
 *
 * Everything runs on the main thread. The decisions are in [AnchorWatch].
 */
class AnchorWatchService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var store: AnchorStore
  private lateinit var notifications: AnchorNotifications
  private lateinit var locations: LocationManager
  private lateinit var power: PowerManager

  private var watch: AnchorWatch? = null
  private var startedAtMs = 0L
  private var foreground = false
  private var wakeLock: PowerManager.WakeLock? = null
  private var listeningSinceMs = 0L
  private var lastLocation: Location? = null

  private var batteryRegistered = false
  private var batteryLow = false
  private var batteryTold = false

  private var written: AnchorRecord? = null
  private var wasSounding = false
  private var shownQuiet: Pair<String, String>? = null
  private var shownQuietAtMs = 0L
  private var shownAlarm: Pair<String, String>? = null
  private var shownAlarmKind = AnchorAlarm.NONE
  private var shownAlarmAtMs = 0L
  private var armedAtMs = 0L
  private var lastStartId = 0

  /** Wall clock minus monotonic clock; kept steady so the same moment always reads the same. */
  private var wallOffsetMs = System.currentTimeMillis() - SystemClock.elapsedRealtime()

  private val tick =
    object : Runnable {
      override fun run() {
        handler.postDelayed(this, TICK_MS)
        onTick()
      }
    }

  /** Every method is implemented: before Android 11 the interface has no defaults to fall back on. */
  private val listener =
    object : LocationListener {
      override fun onLocationChanged(location: Location) = onLocation(location)

      override fun onProviderEnabled(provider: String) = Unit

      override fun onProviderDisabled(provider: String) = Unit

      @Deprecated("Deprecated in Java")
      override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit
    }

  private val batteryReceiver =
    object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) = onBattery(intent)
    }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    store = AnchorStore(this)
    notifications = AnchorNotifications(this)
    locations = getSystemService(Context.LOCATION_SERVICE) as LocationManager
    power = getSystemService(Context.POWER_SERVICE) as PowerManager
    instance = this
  }

  /** A null intent is the system bringing the service back after its process died. */
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStartId = startId
    when (intent?.action) {
      ACTION_START -> startFresh(intent)
      ACTION_SILENCE -> if (restore()) silence(SILENCE_MS)
      ACTION_STOP -> finishWatch()
      else -> restore()
    }
    return if (watch != null) START_STICKY else START_NOT_STICKY
  }

  private fun startFresh(intent: Intent) {
    val record =
      AnchorRecord(
        lat = intent.getDoubleExtra(EXTRA_LAT, Double.NaN),
        lng = intent.getDoubleExtra(EXTRA_LNG, Double.NaN),
        radiusM = intent.getDoubleExtra(EXTRA_RADIUS, Double.NaN),
        startedAtMs = System.currentTimeMillis(),
        bootCount = store.bootCount,
      )
    val failure = begin(record)
    if (failure != null) {
      release()
      stopWhenIdle()
    }
    val answer = onStarted
    onStarted = null
    answer?.invoke(failure)
  }

  /** Whether a watch is running afterwards. */
  private fun restore(): Boolean {
    if (watch != null) return true
    val record = store.read()
    if (record == null || record.ended) {
      notifications.cancelAlarm()
      stopWhenIdle()
      return false
    }
    val failure =
      if (store.rebootedSince(record)) IllegalStateException("The phone was restarted")
      else begin(record)
    if (failure == null) return true
    Log.w(TAG, "the anchor watch could not be restored", failure)
    release()
    markEnded(this, record, insistent = true)
    stopWhenIdle()
    return false
  }

  /** Not a bare `stopSelf()`: that would also throw away a start already on its way here. */
  private fun stopWhenIdle() {
    stopSelf(lastStartId)
  }

  /** Everything a watch needs, or the reason it cannot run. Nothing is written until it all works. */
  private fun begin(record: AnchorRecord): Exception? {
    val now = SystemClock.elapsedRealtime()
    val next =
      AnchorWatch(
        lat = record.lat,
        lng = record.lng,
        radiusM = record.radiusM,
        nowMs = now,
        dragging = record.dragging,
        silencedUntilMs = record.silencedUntilMs,
        silencedSeverity = record.silencedSeverity,
      )
    try {
      notifications.createChannels()
      // Once per service: Android checks afresh, from the background, on every later call.
      if (!foreground) {
        val type =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
          } else {
            0
          }
        ServiceCompat.startForeground(
          this,
          AnchorNotifications.ID_WATCH,
          notifications.quiet(AnchorTexts.quietTitle(next), AnchorTexts.quietText(null, null)),
          type,
        )
        foreground = true
      }
      listen(now)
    } catch (err: Exception) {
      // SecurityException (permission), ForegroundServiceStartNotAllowedException (background).
      return err
    }

    AlarmSound.stopAlarm()
    notifications.cancelAlarm()
    notifications.cancelEnded()
    watch = next
    startedAtMs = record.startedAtMs
    lastLocation = null
    wasSounding = false
    shownQuiet = null
    shownQuietAtMs = 0L
    shownAlarm = null
    shownAlarmKind = AnchorAlarm.NONE
    written = null
    batteryTold = false
    holdCpu()
    watchBattery()
    arm(now)
    isRunning = true
    handler.removeCallbacks(tick)
    handler.postDelayed(tick, TICK_MS)
    changed()
    return null
  }

  @SuppressLint("MissingPermission") // Checked before starting; a revoked one is caught by callers.
  private fun listen(nowMs: Long) {
    locations.removeUpdates(listener)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      locations.requestLocationUpdates(
        LocationManager.GPS_PROVIDER,
        // High accuracy is also what exempts the request from Doze on Android 15 and later.
        LocationRequest.Builder(FIX_INTERVAL_MS)
          .setQuality(LocationRequest.QUALITY_HIGH_ACCURACY)
          .setMinUpdateIntervalMillis(FIX_INTERVAL_MS / 2)
          .build(),
        ContextCompat.getMainExecutor(this),
        listener,
      )
    } else {
      locations.requestLocationUpdates(
        LocationManager.GPS_PROVIDER,
        FIX_INTERVAL_MS,
        0f,
        listener,
        Looper.getMainLooper(),
      )
    }
    listeningSinceMs = nowMs
  }

  private fun onLocation(location: Location) {
    val watch = watch ?: return
    val previous = lastLocation
    lastLocation = location
    if (previous != null && isDozeCopy(previous, location)) return
    val fix =
      AnchorFix(
        lat = location.latitude,
        lng = location.longitude,
        accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else null,
        atMs = location.elapsedRealtimeNanos / 1_000_000,
      )
    val before = watch.alarm
    watch.onFix(fix, SystemClock.elapsedRealtime())
    // The app hears of an ordinary fix at the next tick, so at most once a second.
    changed(tellApp = watch.alarm != before)
  }

  /**
   * In deep Doze, Android 12-14 stop GPS and repeat the last position with the present time on it and
   * the speed removed. [AnchorDeadMan] keeps the phone out of that state; should it get there anyway,
   * the copies must not count, and the watch then says that the position is lost.
   */
  private fun isDozeCopy(previous: Location, location: Location): Boolean =
    AnchorDeadMan.dozeStopsGps() &&
      power.isDeviceIdleMode &&
      !location.hasSpeed() &&
      location.latitude == previous.latitude &&
      location.longitude == previous.longitude &&
      location.altitude == previous.altitude &&
      location.accuracy == previous.accuracy

  private fun onTick() {
    val watch = watch ?: return
    val now = SystemClock.elapsedRealtime()
    val offset = System.currentTimeMillis() - now
    if (abs(offset - wallOffsetMs) > CLOCK_JUMP_MS) wallOffsetMs = offset
    watch.refresh(now)
    if (now - armedAtMs >= ARM_EVERY_MS) arm(now)
    // A GPS that has gone quiet is asked again: some phones drop the request. Not often, because each
    // time it starts over, and a weak signal needs minutes of listening to give a first position.
    val lastFixAt = watch.lastFix?.atMs ?: 0L
    if (now - maxOf(lastFixAt, listeningSinceMs) >= ASK_AGAIN_MS) {
      try {
        listen(now)
      } catch (err: Exception) {
        // The permission went away under us. No fixes will come, so the alarm says "lost".
        Log.w(TAG, "GPS could not be asked again", err)
        listeningSinceMs = now
      }
    }
    changed()
  }

  /** Bring sound, notifications, the stored record and the app in line with the decisions. */
  private fun changed(tellApp: Boolean = true) {
    val watch = watch ?: return
    val now = SystemClock.elapsedRealtime()

    if (watch.sounding) {
      AlarmSound.startAlarm(this)
      val text = Pair(AnchorTexts.alarmTitle(watch), AnchorTexts.alarmText(watch))
      // A drag that follows "position lost" is news, and lights the screen again.
      val fresh = !wasSounding || watch.alarm.severity > shownAlarmKind.severity
      if (fresh || (text != shownAlarm && now - shownAlarmAtMs >= ALARM_TEXT_EVERY_MS)) {
        notifications.postAlarm(text.first, text.second, fresh)
        shownAlarm = text
        shownAlarmKind = watch.alarm
        shownAlarmAtMs = now
      }
    } else if (wasSounding) {
      AlarmSound.stopAlarm()
      notifications.cancelAlarm()
    }
    val edge = watch.sounding != wasSounding
    wasSounding = watch.sounding

    showQuiet(watch, now, edge)
    save(watch)
    if (tellApp || edge) publish(snapshot(watch))
  }

  private fun showQuiet(watch: AnchorWatch, now: Long, force: Boolean) {
    val fixTime = watch.lastFix?.let { notifications.clock(wallTime(it.atMs)) }
    val until = watch.silencedUntilMs?.let { notifications.clock(wallTime(it)) }
    val text = Pair(AnchorTexts.quietTitle(watch), AnchorTexts.quietText(fixTime, until))
    if (text == shownQuiet) return
    if (!force && now - shownQuietAtMs < QUIET_TEXT_EVERY_MS) return
    notifications.postQuiet(text.first, text.second)
    shownQuiet = text
    shownQuietAtMs = now
  }

  private fun save(watch: AnchorWatch) {
    val record =
      AnchorRecord(
        lat = watch.lat,
        lng = watch.lng,
        radiusM = watch.radiusM,
        startedAtMs = startedAtMs,
        bootCount = store.bootCount,
        dragging = watch.dragging,
        silencedUntilMs = watch.silencedUntilMs,
        silencedSeverity = watch.silencedSeverity,
      )
    if (record == written) return
    store.write(record)
    written = record
  }

  private fun snapshot(watch: AnchorWatch): Map<String, Any?> =
    statusMap(
      lat = watch.lat,
      lng = watch.lng,
      radiusM = watch.radiusM,
      startedAtMs = startedAtMs,
      lastFix =
        watch.lastFix?.let {
          mapOf(
            "lat" to it.lat,
            "lng" to it.lng,
            "accuracyM" to it.accuracyM,
            "atMs" to wallTime(it.atMs).toDouble(),
          )
        },
      distanceM = watch.distanceM,
      alarm = watch.alarm,
      silencedUntilMs = watch.silencedUntilMs?.let { wallTime(it) },
      batteryLow = batteryLow,
      ended = false,
    )

  private fun wallTime(monotonicMs: Long): Long = wallOffsetMs + monotonicMs

  private fun silence(durationMs: Long) {
    watch?.silence(durationMs, SystemClock.elapsedRealtime())
    changed()
  }

  private fun move(lat: Double, lng: Double, radiusM: Double) {
    watch?.move(lat, lng, radiusM, SystemClock.elapsedRealtime())
    changed()
  }

  /** The user ended it: nothing is left behind. */
  private fun finishWatch() {
    release()
    clear(this)
    stopWhenIdle()
  }

  private fun arm(nowMs: Long) {
    AnchorDeadMan.arm(this)
    armedAtMs = nowMs
  }

  @SuppressLint("WakelockTimeout") // Held for as long as the watch: that can be all night.
  private fun holdCpu() {
    if (wakeLock?.isHeld == true) return
    wakeLock =
      power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "atlas:anchorwatch").apply {
        setReferenceCounted(false)
        acquire()
      }
  }

  private fun watchBattery() {
    if (batteryRegistered) return
    batteryRegistered = true
    val now =
      ContextCompat.registerReceiver(
        this,
        batteryReceiver,
        IntentFilter(Intent.ACTION_BATTERY_CHANGED),
        ContextCompat.RECEIVER_NOT_EXPORTED,
      )
    if (now != null) onBattery(now)
  }

  private fun onBattery(intent: Intent) {
    val level = intent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = intent.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
    if (level < 0 || scale <= 0) return
    val percent = level * 100 / scale
    val charging = intent.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
    batteryLow = percent < BATTERY_LOW_PERCENT && !charging
    if (batteryLow && !batteryTold) {
      batteryTold = true
      notifications.postBatteryLow(percent)
    } else if (charging && batteryTold) {
      batteryTold = false
      notifications.cancelBatteryLow()
    }
  }

  /** Let go of everything except the record. Safe to call twice. */
  private fun release() {
    handler.removeCallbacks(tick)
    runCatching { locations.removeUpdates(listener) }
    if (batteryRegistered) {
      batteryRegistered = false
      runCatching { unregisterReceiver(batteryReceiver) }
    }
    AlarmSound.stopAlarm()
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    watch = null
    isRunning = false
    if (foreground) {
      foreground = false
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }
  }

  /**
   * Swiping the app away does not come here (`stopWithTask="false"`), and neither does a killed
   * process ([AnchorDeadMan] and the next `status()` find that). A watch still on at this point was
   * ended by the system.
   */
  override fun onDestroy() {
    val interrupted = if (watch != null) store.read() else null
    release()
    if (instance === this) instance = null
    interrupted?.let { markEnded(this, it, insistent = true) }
    super.onDestroy()
  }

  companion object {
    private const val TAG = "AnchorWatch"
    private const val PACKAGE = "io.gjessing.atlas.anchorwatch"
    const val ACTION_START = "$PACKAGE.START"
    const val ACTION_RESTORE = "$PACKAGE.RESTORE"
    const val ACTION_SILENCE = "$PACKAGE.SILENCE"
    const val ACTION_STOP = "$PACKAGE.STOP"
    private const val EXTRA_LAT = "lat"
    private const val EXTRA_LNG = "lng"
    private const val EXTRA_RADIUS = "radiusM"

    private const val TICK_MS = 1_000L
    private const val FIX_INTERVAL_MS = 2_000L
    private const val ASK_AGAIN_MS = 5 * 60_000L
    private const val ARM_EVERY_MS = 5 * 60_000L
    private const val QUIET_TEXT_EVERY_MS = 10_000L
    private const val ALARM_TEXT_EVERY_MS = 2_000L
    private const val CLOCK_JUMP_MS = 500L
    private const val SILENCE_MS = 5 * 60_000L
    private const val BATTERY_LOW_PERCENT = 15

    private var instance: AnchorWatchService? = null

    /** A watch is on and this process is the one keeping it. */
    @Volatile
    var isRunning = false
      private set

    /** The status as JS sees it; null when no watch is running. */
    @Volatile
    var current: Map<String, Any?>? = null
      private set

    /** Title and text of the alarm that is sounding; null when there is nothing to answer. */
    val alarmWords: Pair<String, String>?
      get() =
        instance?.watch?.takeIf { it.sounding }?.let {
          Pair(AnchorTexts.alarmTitle(it), AnchorTexts.alarmText(it))
        }

    /** Told about every change, on the main thread. */
    private val listeners = mutableSetOf<(Map<String, Any?>?) -> Unit>()

    /** Answers the start in progress: null when the watch is on, otherwise what stopped it. */
    private var onStarted: ((Exception?) -> Unit)? = null

    fun addListener(listener: (Map<String, Any?>?) -> Unit) = listeners.add(listener)

    fun removeListener(listener: (Map<String, Any?>?) -> Unit) = listeners.remove(listener)

    private fun publish(status: Map<String, Any?>?) {
      if (status == current) return
      current = status
      for (listener in listeners.toList()) listener(status)
    }

    fun start(
      context: Context,
      lat: Double,
      lng: Double,
      radiusM: Double,
      answer: (Exception?) -> Unit,
    ) {
      onStarted?.invoke(IllegalStateException("Replaced by a newer start"))
      onStarted = answer
      try {
        context.startService(
          Intent(context, AnchorWatchService::class.java)
            .setAction(ACTION_START)
            .putExtra(EXTRA_LAT, lat)
            .putExtra(EXTRA_LNG, lng)
            .putExtra(EXTRA_RADIUS, radiusM)
        )
      } catch (err: RuntimeException) {
        // Android does not let a service start from the background.
        onStarted = null
        answer(err)
      }
    }

    fun move(lat: Double, lng: Double, radiusM: Double): Boolean {
      val service = instance?.takeIf { isRunning } ?: return false
      service.move(lat, lng, radiusM)
      return true
    }

    fun silence(durationMs: Long) {
      if (isRunning) instance?.silence(durationMs)
    }

    fun stop(context: Context) {
      if (isRunning) instance?.finishWatch() else clear(context)
    }

    /** Forget the watch and take down everything it has shown. */
    fun clear(context: Context) {
      AnchorStore(context).clear()
      AnchorDeadMan.disarm(context)
      AnchorNotifications(context).cancelAll()
      publish(null)
    }

    /**
     * The system ended the watch: remember it until the user has been told, and say so now.
     * `insistent` keeps the sound going until somebody looks, for when they may be asleep.
     */
    internal fun markEnded(
      context: Context,
      record: AnchorRecord,
      insistent: Boolean = false,
    ): Map<String, Any?> {
      val ended = record.copy(ended = true)
      AnchorStore(context).write(ended)
      AnchorDeadMan.disarm(context)
      val notifications = AnchorNotifications(context)
      notifications.cancelAll()
      notifications.postEnded(insistent)
      val status = endedStatus(ended)
      Handler(Looper.getMainLooper()).post { if (!isRunning) publish(status) }
      return status
    }

    internal fun endedStatus(record: AnchorRecord): Map<String, Any?> =
      statusMap(
        lat = record.lat,
        lng = record.lng,
        radiusM = record.radiusM,
        startedAtMs = record.startedAtMs,
        lastFix = null,
        distanceM = null,
        alarm = AnchorAlarm.NONE,
        silencedUntilMs = null,
        batteryLow = false,
        ended = true,
      )

    fun hasFineLocation(context: Context): Boolean =
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED

    /** `AnchorStatus` in the shared package. Times are wall-clock milliseconds, as JS counts them. */
    private fun statusMap(
      lat: Double,
      lng: Double,
      radiusM: Double,
      startedAtMs: Long,
      lastFix: Map<String, Any?>?,
      distanceM: Double?,
      alarm: AnchorAlarm,
      silencedUntilMs: Long?,
      batteryLow: Boolean,
      ended: Boolean,
    ): Map<String, Any?> =
      mapOf(
        "anchor" to mapOf("lat" to lat, "lng" to lng),
        "radiusM" to radiusM,
        "startedAtMs" to startedAtMs.toDouble(),
        "lastFix" to lastFix,
        "distanceM" to distanceM,
        "alarm" to alarm.id,
        "silencedUntilMs" to silencedUntilMs?.toDouble(),
        "batteryLow" to batteryLow,
        "endedBySystem" to ended,
      )
  }
}
