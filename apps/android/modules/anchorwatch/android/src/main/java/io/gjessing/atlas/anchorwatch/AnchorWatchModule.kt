package io.gjessing.atlas.anchorwatch

import android.app.ActivityManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS side of the anchor alarm. It only passes orders on and reports: the watch itself lives in
 * [AnchorWatchService] and does not notice whether any JavaScript is running.
 */
class AnchorWatchModule : Module() {
  private val main = Handler(Looper.getMainLooper())

  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  /** `null` inside the envelope says that the watch is over. */
  private val onStatus: (Map<String, Any?>?) -> Unit = { status ->
    sendEvent(EVENT_STATUS, mapOf("status" to status))
  }

  override fun definition() = ModuleDefinition {
    Name("AtlasAnchorWatch")

    Events(EVENT_STATUS)

    OnCreate { main.post { AnchorWatchService.addListener(onStatus) } }

    OnDestroy { main.post { AnchorWatchService.removeListener(onStatus) } }

    /** Resolves only when the service is in the foreground and has asked for GPS. */
    AsyncFunction("start") { lat: Double, lng: Double, radiusM: Double, promise: Promise ->
      val context = context
      requireCircle(lat, lng, radiusM)
      requireLocation(context)
      var answered = false
      // Both run on the main thread, so one of them wins cleanly.
      val timeout = Runnable {
        if (!answered) {
          answered = true
          promise.reject(failure("ERR_ANCHOR_START", "The anchor watch did not start. Try again."))
        }
      }
      main.post {
        main.postDelayed(timeout, START_TIMEOUT_MS)
        AnchorWatchService.start(context, lat, lng, radiusM) { problem ->
          main.removeCallbacks(timeout)
          if (!answered) {
            answered = true
            if (problem == null) promise.resolve(null)
            else
              promise.reject(
                CodedException(
                  "ERR_ANCHOR_START",
                  "The anchor watch could not start: ${problem.message}",
                  problem,
                )
              )
          }
        }
      }
    }

    AsyncFunction("update") { lat: Double, lng: Double, radiusM: Double, promise: Promise ->
      requireCircle(lat, lng, radiusM)
      main.post {
        if (AnchorWatchService.move(lat, lng, radiusM)) promise.resolve(null)
        else promise.reject(failure("ERR_ANCHOR_NOT_RUNNING", "No anchor watch is running."))
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      val context = context
      main.post {
        AnchorWatchService.stop(context)
        promise.resolve(null)
      }
    }

    AsyncFunction("silence") { minutes: Double, promise: Promise ->
      if (!(minutes > 0 && minutes <= MAX_SILENCE_MINUTES)) {
        throw failure("ERR_ANCHOR_SILENCE", "Silence must be between 0 and 30 minutes.")
      }
      main.post {
        AnchorWatchService.silence((minutes * 60_000).toLong())
        promise.resolve(null)
      }
    }

    AsyncFunction("acknowledgeEnded") { promise: Promise ->
      val context = context
      main.post {
        if (AnchorStore(context).read()?.ended == true) AnchorWatchService.clear(context)
        promise.resolve(null)
      }
    }

    AsyncFunction("testAlarm") { promise: Promise ->
      val context = context
      main.post {
        AlarmSound.test(context, TEST_MS)
        main.postDelayed({ promise.resolve(null) }, TEST_MS)
      }
    }

    Function("alarmVolume") {
      val (level, max) = AlarmSound.volume(context)
      mapOf("level" to level, "max" to max)
    }

    Function("status") { status(context) }

    Function("readiness") {
      val context = context
      val notifications = AnchorNotifications(context)
      notifications.createChannels()
      val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      mapOf(
        "notifications" to notifications.alarmsAllowed(),
        "fullScreen" to notifications.fullScreenAllowed(),
        "batteryOptimised" to !power.isIgnoringBatteryOptimizations(context.packageName),
        "gps" to gpsOn(context),
        "batterySaverStopsGps" to batterySaverStopsGps(power),
        "backgroundRestricted" to backgroundRestricted(context),
      )
    }

    /** Takes the user to the switch behind one of the `readiness` answers. */
    Function("openSettings") { which: String -> openSettings(context, which) }
  }

  /**
   * A watch this process is not keeping was ended by something other than the user: a restart of the
   * phone, or the app being killed. It is not picked up again here, because the boat has been
   * unwatched for an unknown time and the user has to be told so.
   */
  private fun status(context: Context): Map<String, Any?>? {
    if (AnchorWatchService.isRunning) return AnchorWatchService.current
    val record = AnchorStore(context).read() ?: return null
    return if (record.ended) AnchorWatchService.endedStatus(record)
    else AnchorWatchService.markEnded(context, record)
  }

  private fun requireCircle(lat: Double, lng: Double, radiusM: Double) {
    if (!(lat in -90.0..90.0 && lng in -180.0..180.0)) {
      throw failure("ERR_ANCHOR_POSITION", "The drop point is not a position.")
    }
    if (!(radiusM in MIN_RADIUS_M..MAX_RADIUS_M)) {
      throw failure("ERR_ANCHOR_RADIUS", "The radius must be between 20 and 300 m.")
    }
  }

  private fun requireLocation(context: Context) {
    if (!AnchorWatchService.hasFineLocation(context)) {
      throw failure(
        "ERR_ANCHOR_PERMISSION",
        "The anchor alarm needs permission to use your precise location.",
      )
    }
    if (!gpsOn(context)) {
      throw failure("ERR_ANCHOR_GPS_OFF", "Location is turned off on this phone.")
    }
  }

  private fun gpsOn(context: Context): Boolean {
    val locations = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    return runCatching { locations.isProviderEnabled(LocationManager.GPS_PROVIDER) }
      .getOrDefault(false)
  }

  /** On some phones battery saver turns GPS off with the screen, which ends in "position lost". */
  private fun batterySaverStopsGps(power: PowerManager): Boolean {
    if (!power.isPowerSaveMode) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return true
    return when (power.locationPowerSaveMode) {
      PowerManager.LOCATION_MODE_GPS_DISABLED_WHEN_SCREEN_OFF,
      PowerManager.LOCATION_MODE_ALL_DISABLED_WHEN_SCREEN_OFF -> true
      else -> false
    }
  }

  private fun backgroundRestricted(context: Context): Boolean =
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
      (context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager).isBackgroundRestricted

  private fun openSettings(context: Context, which: String) {
    val app = Uri.fromParts("package", context.packageName, null)
    val details = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app)
    val intent =
      when {
        which == "notifications" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ->
          Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        which == "fullScreen" &&
          Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE ->
          Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, app)
        which == "battery" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        which == "location" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
        else -> details
      }
    try {
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (err: ActivityNotFoundException) {
      context.startActivity(details.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private fun failure(code: String, message: String) = CodedException(code, message, null)

  private companion object {
    const val EVENT_STATUS = "onStatus"
    const val START_TIMEOUT_MS = 8_000L
    const val TEST_MS = 3_000L
    const val MIN_RADIUS_M = 20.0
    const val MAX_RADIUS_M = 300.0
    const val MAX_SILENCE_MINUTES = 30.0
  }
}
