package io.gjessing.atlas.anchorwatch

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.ApplicationExitInfo
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import android.util.Log

/**
 * One system alarm, always a quarter of an hour ahead and pushed back while the watch is alive.
 *
 * It goes off only when the process was killed without a word (some makers do that at night) and the
 * system did not bring the service back, which would otherwise be a watch that silently is not there.
 *
 * On Android 14 and older it is an *alarm clock*, for a second reason: a phone that lies still enters
 * deep Doze after about an hour, and there Android 12-14 turn GPS off and hand out the last position
 * again and again with a new time on it (StationaryThrottlingLocationProvider), while older versions
 * just turn it off. Doze is not entered while an alarm clock is due within half an hour. From
 * Android 15 a high-accuracy request is exempt, so there the alarm need not show in the status bar.
 */
internal object AnchorDeadMan {
  private const val AHEAD_MS = 15 * 60_000L
  private const val REQUEST = 7310

  fun arm(context: Context) {
    hearRestarts(context, true)
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pending = pending(context)
    val at = SystemClock.elapsedRealtime() + AHEAD_MS
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    try {
      when {
        exact && dozeStopsGps() ->
          alarms.setAlarmClock(
            AlarmManager.AlarmClockInfo(
              System.currentTimeMillis() + AHEAD_MS,
              AnchorNotifications(context).openApp(),
            ),
            pending,
          )
        exact -> alarms.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
        else -> alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
      }
    } catch (err: SecurityException) {
      alarms.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, at, pending)
    }
  }

  fun disarm(context: Context) {
    hearRestarts(context, false)
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    alarms.cancel(pending(context))
  }

  private fun hearRestarts(context: Context, on: Boolean) {
    val state =
      if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED
      else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
    val receiver = ComponentName(context, AnchorBootReceiver::class.java)
    if (context.packageManager.getComponentEnabledSetting(receiver) == state) return
    context.packageManager.setComponentEnabledSetting(receiver, state, PackageManager.DONT_KILL_APP)
  }

  /** Whether deep Doze takes GPS away on this version of Android, whatever the app asks for. */
  fun dozeStopsGps(): Boolean = Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM

  private fun pending(context: Context): PendingIntent =
    PendingIntent.getBroadcast(
      context,
      REQUEST,
      Intent(context, AnchorDeadManReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
}

class AnchorDeadManReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (AnchorWatchService.isRunning) {
      AnchorDeadMan.arm(context)
      return
    }
    val record = AnchorStore(context).read() ?: return
    if (record.ended) return
    // "Stop" in Android's list of active apps is the user's own choice, so it is not undone.
    if (stoppedByUser(context)) {
      AnchorWatchService.markEnded(context, record)
      return
    }
    try {
      context.startService(
        Intent(context, AnchorWatchService::class.java)
          .setAction(AnchorWatchService.ACTION_RESTORE)
      )
    } catch (err: RuntimeException) {
      Log.w("AnchorWatch", "the watch could not be restarted", err)
      AnchorWatchService.markEnded(context, record, insistent = true)
    }
  }

  private fun stoppedByUser(context: Context): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false
    val activity = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val last = activity.getHistoricalProcessExitReasons(null, 0, 1).firstOrNull()
    return last?.reason == ApplicationExitInfo.REASON_USER_REQUESTED
  }
}

/**
 * The phone restarted during a watch. Android does not let the watch start again from here, so the
 * one thing left to do is to wake whoever relies on it.
 */
class AnchorBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (
      intent.action != Intent.ACTION_LOCKED_BOOT_COMPLETED &&
        intent.action != Intent.ACTION_BOOT_COMPLETED
    ) {
      return
    }
    // Already told before the phone was unlocked, or a new watch was started since.
    if (AnchorWatchService.isRunning) return
    val store = AnchorStore(context)
    val record = store.read() ?: return
    if (record.ended || !store.rebootedSince(record)) return
    AnchorWatchService.markEnded(context, record, insistent = true)
  }
}
