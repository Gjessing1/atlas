package io.gjessing.atlas.anchorwatch

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import android.text.format.DateFormat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import java.util.Date

/**
 * Three channels, because they must be tunable apart: the quiet line that is always there, the alarm
 * itself (silent as a channel, the service makes the noise), and one-off notices with a sound.
 */
internal class AnchorNotifications(private val context: Context) {
  private val manager =
    context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  fun createChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    manager.createNotificationChannels(
      listOf(
        NotificationChannel(CHANNEL_WATCH, "Anchor watch", NotificationManager.IMPORTANCE_LOW)
          .apply {
            description = "Shown while the anchor alarm is keeping watch"
            setShowBadge(false)
          },
        NotificationChannel(CHANNEL_ALARM, "Anchor alarm", NotificationManager.IMPORTANCE_HIGH)
          .apply {
            description = "The anchor may be dragging, or the position is lost"
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            // The service plays the alarm in a loop; a channel sound would play over it once.
            setSound(null, null)
            enableVibration(false)
          },
        NotificationChannel(
            CHANNEL_NOTICE,
            "Anchor watch notices",
            NotificationManager.IMPORTANCE_HIGH,
          )
          .apply {
            description = "Low battery during the watch, or the watch was stopped by the system"
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            // On the alarm stream: these matter most to somebody asleep with the ringer off.
            setSound(
              RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
              AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build(),
            )
            enableVibration(true)
          },
      )
    )
  }

  /** False when the app's notifications are off, or the alarm channel alone has been turned off. */
  fun alarmsAllowed(): Boolean {
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
    val channel = manager.getNotificationChannel(CHANNEL_ALARM) ?: return true
    return channel.importance >= NotificationManager.IMPORTANCE_HIGH
  }

  fun fullScreenAllowed(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE ||
      manager.canUseFullScreenIntent()

  fun quiet(title: String, text: String): Notification =
    NotificationCompat.Builder(context, CHANNEL_WATCH)
      .setSmallIcon(R.drawable.ic_atlas_anchor)
      .setContentTitle(title)
      .setContentText(text)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)
      .setContentIntent(openApp())
      .build()

  fun postQuiet(title: String, text: String) = manager.notify(ID_WATCH, quiet(title, text))

  /**
   * `fresh` takes the old notification away first: Android only lights the screen and opens the
   * full-screen alarm for a notification it has not shown yet.
   */
  fun postAlarm(title: String, text: String, fresh: Boolean) {
    if (fresh) manager.cancel(ID_ALARM)
    val fullScreen =
      PendingIntent.getActivity(
        context,
        REQUEST_FULL_SCREEN,
        Intent(context, AnchorAlarmActivity::class.java)
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_USER_ACTION),
        PENDING_FLAGS,
      )
    manager.notify(
      ID_ALARM,
      NotificationCompat.Builder(context, CHANNEL_ALARM)
        .setSmallIcon(R.drawable.ic_atlas_anchor)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setCategory(NotificationCompat.CATEGORY_ALARM)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(openApp())
        // Where the user has withheld full-screen alarms this becomes a heads-up notification.
        .setFullScreenIntent(fullScreen, true)
        .addAction(0, "Silence 5 min", command(AnchorWatchService.ACTION_SILENCE))
        .addAction(0, "Stop watch", command(AnchorWatchService.ACTION_STOP))
        .build(),
    )
  }

  fun cancelAlarm() = manager.cancel(ID_ALARM)

  fun postBatteryLow(percent: Int) =
    postNotice(
      ID_BATTERY,
      "Phone battery $percent %",
      "Charge the phone: the anchor alarm stops when it runs out.",
    )

  fun cancelBatteryLow() = manager.cancel(ID_BATTERY)

  fun postEnded(insistent: Boolean) =
    postNotice(
      ID_ENDED,
      "Anchor watch stopped",
      "The system ended it. Nobody is watching the anchor. Open Atlas to start it again.",
      insistent,
    )

  fun cancelEnded() = manager.cancel(ID_ENDED)

  fun cancelAll() {
    for (id in listOf(ID_WATCH, ID_ALARM, ID_BATTERY, ID_ENDED)) manager.cancel(id)
  }

  fun clock(epochMs: Long): String = DateFormat.getTimeFormat(context).format(Date(epochMs))

  private fun postNotice(id: Int, title: String, text: String, insistent: Boolean = false) {
    createChannels()
    val builder =
      NotificationCompat.Builder(context, CHANNEL_NOTICE)
        .setSmallIcon(R.drawable.ic_atlas_anchor)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(NotificationCompat.BigTextStyle().bigText(text))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_ERROR)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
        .setContentIntent(openApp())
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
      builder.setDefaults(NotificationCompat.DEFAULT_ALL)
    }
    val notification = builder.build()
    if (insistent) notification.flags = notification.flags or Notification.FLAG_INSISTENT
    manager.notify(id, notification)
  }

  fun openApp(): PendingIntent? =
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, REQUEST_OPEN, it, PENDING_FLAGS)
    }

  private fun command(action: String): PendingIntent =
    PendingIntent.getService(
      context,
      REQUEST_COMMAND,
      Intent(context, AnchorWatchService::class.java).setAction(action),
      PENDING_FLAGS,
    )

  companion object {
    /** The foreground service's own notification. */
    const val ID_WATCH = 7300
    private const val ID_ALARM = 7301
    private const val ID_BATTERY = 7302
    private const val ID_ENDED = 7303
    private const val CHANNEL_WATCH = "atlas_anchor_watch"
    private const val CHANNEL_ALARM = "atlas_anchor_alarm"
    private const val CHANNEL_NOTICE = "atlas_anchor_notice"
    private const val REQUEST_OPEN = 7300
    private const val REQUEST_FULL_SCREEN = 7301
    private const val REQUEST_COMMAND = 7302
    private const val PENDING_FLAGS =
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  }
}
