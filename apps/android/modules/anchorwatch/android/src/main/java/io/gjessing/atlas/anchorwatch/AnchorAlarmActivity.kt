package io.gjessing.atlas.anchorwatch

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * The alarm over the lock screen: what is wrong, and two buttons that can be hit half asleep.
 *
 * Plain Android views, not React: it has to come up when the app's JavaScript is not running. Going
 * back or pressing the power button only hides it; the alarm sounds until it is answered.
 */
class AnchorAlarmActivity : Activity() {
  private lateinit var title: TextView
  private lateinit var text: TextView
  private lateinit var stop: Button
  private var stopArmed = false

  private val disarmStop = Runnable {
    stopArmed = false
    stop.text = STOP
  }

  /** Follows the alarm, and leaves when there is nothing left to answer. */
  private val onStatus: (Map<String, Any?>?) -> Unit = { show() }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O_MR1) {
      @Suppress("DEPRECATION")
      window.addFlags(
        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
          WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      )
    }
    volumeControlStream = AudioManager.STREAM_ALARM

    title = label(34f, bold = true)
    text = label(24f, bold = false)
    val silence = button("Silence 5 min", Color.WHITE, Color.BLACK, 96)
    silence.setOnClickListener { command(AnchorWatchService.ACTION_SILENCE) }
    stop = button(STOP, Color.rgb(48, 48, 48), Color.WHITE, 72)
    stop.setOnClickListener { onStopPressed() }

    val column =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_VERTICAL
        setBackgroundColor(Color.BLACK)
        // Android 15 draws behind the system bars; this keeps the buttons clear of them.
        setOnApplyWindowInsetsListener { view, insets ->
          @Suppress("DEPRECATION")
          view.setPadding(
            dp(24) + insets.systemWindowInsetLeft,
            dp(24) + insets.systemWindowInsetTop,
            dp(24) + insets.systemWindowInsetRight,
            dp(24) + insets.systemWindowInsetBottom,
          )
          insets
        }
        addView(title, row(0))
        addView(text, row(12))
        addView(View(context), LinearLayout.LayoutParams(0, 0, 1f))
        addView(silence, row(0))
        addView(stop, row(16))
      }
    setContentView(column)
  }

  override fun onStart() {
    super.onStart()
    AnchorWatchService.addListener(onStatus)
    show()
  }

  override fun onStop() {
    AnchorWatchService.removeListener(onStatus)
    stop.removeCallbacks(disarmStop)
    disarmStop.run()
    super.onStop()
  }

  private fun show() {
    val words = AnchorWatchService.alarmWords
    if (words == null) {
      finishAndRemoveTask()
      return
    }
    title.text = words.first
    text.text = words.second
  }

  /** Ending the watch takes two presses: one stray thumb must not leave the boat unwatched. */
  private fun onStopPressed() {
    if (stopArmed) {
      command(AnchorWatchService.ACTION_STOP)
      return
    }
    stopArmed = true
    stop.text = "Press again to stop the watch"
    stop.postDelayed(disarmStop, STOP_ARMED_MS)
  }

  private fun command(action: String) {
    startService(Intent(this, AnchorWatchService::class.java).setAction(action))
  }

  private fun label(sizeSp: Float, bold: Boolean): TextView =
    TextView(this).apply {
      setTextColor(Color.WHITE)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
      if (bold) typeface = Typeface.DEFAULT_BOLD
    }

  private fun button(label: String, background: Int, foreground: Int, heightDp: Int): Button =
    Button(this).apply {
      text = label
      isAllCaps = false
      minHeight = dp(heightDp)
      setTextColor(foreground)
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
      this.background =
        GradientDrawable().apply {
          setColor(background)
          cornerRadius = dp(16).toFloat()
        }
    }

  private fun row(topDp: Int): LinearLayout.LayoutParams =
    LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT,
        ViewGroup.LayoutParams.WRAP_CONTENT,
      )
      .apply { topMargin = dp(topDp) }

  private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

  private companion object {
    const val STOP = "Stop watch"
    const val STOP_ARMED_MS = 4_000L
  }
}
