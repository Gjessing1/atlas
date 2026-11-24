package io.gjessing.atlas.appupdate

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

/**
 * Receives the package installer's result for an update session. Not exported:
 * only the explicit PendingIntent from [AppUpdateModule] reaches it.
 */
class InstallResultReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
    when (status) {
      PackageInstaller.STATUS_PENDING_USER_ACTION -> {
        val confirm =
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
          } else {
            @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
          }
        if (confirm == null) {
          listener?.invoke("failed", message ?: "Installer gave no confirmation screen")
          return
        }
        // The user just tapped Update, so Atlas is in the foreground and may
        // start the system's "Update this app?" screen.
        confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
          context.startActivity(confirm)
          listener?.invoke("pendingUser", null)
        } catch (error: RuntimeException) {
          listener?.invoke("failed", error.message ?: "Could not open the installer")
        }
      }
      PackageInstaller.STATUS_SUCCESS -> listener?.invoke("success", null)
      PackageInstaller.STATUS_FAILURE_ABORTED -> listener?.invoke("cancelled", message)
      else -> listener?.invoke("failed", message ?: "Install failed (status $status)")
    }
  }

  companion object {
    /** Set by the live [AppUpdateModule]; null while no JS runtime listens. */
    @Volatile var listener: ((status: String, message: String?) -> Unit)? = null
  }
}
