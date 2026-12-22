package io.gjessing.atlas.appupdate

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean

/**
 * In-app APK self-update: download the published APK, verify it, and hand it
 * to Android's package installer — instead of opening the URL in a browser and
 * fishing the file out of Downloads.
 *
 * The flow is the same as Termnook's: one PackageInstaller session pinned to
 * Atlas's own package name (a wrong file can only fail), Android's own
 * signature check on top (an APK signed with another key is refused), and the
 * result arrives at [InstallResultReceiver], which raises the system's "Update
 * this app?" confirmation and reports back as `onInstallStatus`.
 */
class AppUpdateModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val busy = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("AtlasAppUpdate")
    Events(PROGRESS_EVENT, STATUS_EVENT)

    OnCreate {
      InstallResultReceiver.listener = { status, message ->
        if (status != "pendingUser") busy.set(false)
        sendEvent(STATUS_EVENT, mapOf("status" to status, "message" to message))
      }
      // A downloaded APK is only needed until the installer session has its
      // bytes; one left behind by a killed process is dead weight.
      runCatching { downloadDir().deleteRecursively() }
    }

    OnDestroy { InstallResultReceiver.listener = null }

    /** Android 8+ asks the user once to let an app install packages (here: update itself). */
    Function("canInstall") {
      Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
    }

    /** The per-app "Install unknown apps" switch. */
    Function("openInstallSettings") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return@Function false
      val intent =
        Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:${context.packageName}"),
        ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      runCatching { context.startActivity(intent) }.isSuccess
    }

    /**
     * Forget the link Atlas was opened with. A restart into an update keeps the
     * activity and its intent, so the new runtime would read the same link as
     * its initial URL and open an old search or pin again.
     */
    Function("forgetLaunchLink") {
      appContext.currentActivity?.let { activity ->
        activity.intent = Intent(activity.intent).setAction(Intent.ACTION_MAIN).setData(null)
      }
    }

    /**
     * Download [url] (exactly [bytes] long, and matching [sha256] when the
     * server gave one), then commit it to an installer session. Resolves once
     * the session is committed; what the user and the installer then do
     * arrives as `onInstallStatus`. On success Android replaces the app and
     * ends this process.
     */
    AsyncFunction("install") { url: String, bytes: Double, sha256: String? ->
      if (!busy.compareAndSet(false, true)) throw UpdateException("BUSY", "An update is already running")
      try {
        val apk = download(url, bytes.toLong(), sha256?.lowercase()?.takeIf { it.isNotEmpty() })
        try {
          commit(apk)
        } finally {
          // The session copied the bytes; the file is no longer needed.
          apk.delete()
        }
      } catch (error: Throwable) {
        busy.set(false)
        throw error
      }
    }
  }

  private fun downloadDir() = File(context.cacheDir, "app-update")

  private fun download(url: String, expected: Long, sha256: String?): File {
    if (expected <= 0 || expected > MAX_BYTES) throw UpdateException("BAD_SIZE", "Implausible APK size $expected")
    val dir = downloadDir()
    dir.deleteRecursively()
    dir.mkdirs()
    val target = File(dir, "atlas-update.apk")
    val connection = URL(url).openConnection() as HttpURLConnection
    try {
      connection.connectTimeout = TIMEOUT_MILLIS
      connection.readTimeout = TIMEOUT_MILLIS
      connection.useCaches = false
      // A redirect means the file moved or sits behind a login page; either
      // way it is not the release that /api/app/version described.
      connection.instanceFollowRedirects = false
      val code = connection.responseCode
      if (code != HttpURLConnection.HTTP_OK) throw UpdateException("HTTP", "Download failed (HTTP $code)")
      val digest = MessageDigest.getInstance("SHA-256")
      var done = 0L
      var lastPercent = -1L
      connection.inputStream.use { input ->
        target.outputStream().use { output ->
          val buffer = ByteArray(BUFFER_BYTES)
          while (true) {
            val read = input.read(buffer)
            if (read < 0) break
            done += read
            if (done > expected) throw UpdateException("VERIFY", "Download is larger than announced")
            digest.update(buffer, 0, read)
            output.write(buffer, 0, read)
            val percent = done * 100 / expected
            if (percent != lastPercent) {
              lastPercent = percent
              sendEvent(PROGRESS_EVENT, mapOf("bytesDone" to done.toDouble(), "bytesTotal" to expected.toDouble()))
            }
          }
        }
      }
      if (done != expected) throw UpdateException("VERIFY", "Download ended early ($done of $expected bytes)")
      if (sha256 != null) {
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        if (actual != sha256) throw UpdateException("VERIFY", "Downloaded APK does not match its checksum")
      }
      return target
    } catch (error: Throwable) {
      target.delete()
      if (error is IOException) throw UpdateException("DOWNLOAD", error.message ?: "Download failed", error)
      throw error
    } finally {
      connection.disconnect()
    }
  }

  private fun commit(apk: File) {
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    // The session refuses an APK for any other package, so a wrong file can
    // only fail, never install a different app.
    params.setAppPackageName(context.packageName)
    params.setSize(apk.length())
    try {
      val sessionId = installer.createSession(params)
      installer.openSession(sessionId).use { session ->
        session.openWrite(APK_NAME, 0, apk.length()).use { output ->
          apk.inputStream().use { input -> input.copyTo(output) }
          session.fsync(output)
        }
        session.commit(resultCallback(sessionId).intentSender)
      }
    } catch (error: IOException) {
      throw UpdateException("INSTALLER", error.message ?: "Installer session failed", error)
    } catch (error: SecurityException) {
      throw UpdateException("PERMISSION", error.message ?: "Not allowed to install updates", error)
    }
  }

  private fun resultCallback(sessionId: Int): PendingIntent {
    val intent = Intent(context, InstallResultReceiver::class.java)
    // The installer adds the status extras, so the intent has to be mutable on
    // Android 12+. It is explicit (our own non-exported receiver), so nobody
    // else can fill it in.
    val mutability = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    return PendingIntent.getBroadcast(context, sessionId, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutability)
  }

  private class UpdateException(code: String, message: String, cause: Throwable? = null) :
    CodedException(code, message, cause)

  private companion object {
    const val PROGRESS_EVENT = "onDownloadProgress"
    const val STATUS_EVENT = "onInstallStatus"
    const val APK_NAME = "atlas.apk"
    const val TIMEOUT_MILLIS = 30_000
    const val BUFFER_BYTES = 64 * 1024
    /** Today's APK is ~100 MB; anything past this is not a release. */
    const val MAX_BYTES = 400L * 1024 * 1024
  }
}
