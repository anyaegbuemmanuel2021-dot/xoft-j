package ai.xoft.voice

import ai.xoft.voice.core.VoiceUrl
import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.Switch
import android.widget.TextView

/** One plain screen: server address, device token, language, wake word, start/stop, talk, cancel, type, and a live log. */
class MainActivity : Activity(), ServiceBus.Listener {
    private lateinit var settings: Settings
    private lateinit var server: EditText
    private lateinit var token: EditText
    private lateinit var language: Spinner
    private lateinit var wake: Switch
    private lateinit var status: TextView
    private lateinit var log: TextView
    private lateinit var scroll: ScrollView
    private lateinit var input: EditText
    private val codes = listOf("en", "pcm", "ig")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settings = Settings(this)
        val pad = (16 * resources.displayMetrics.density).toInt()
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad) }
        fun label(t: String) = TextView(this).apply { text = t; setPadding(0, pad / 2, 0, 0) }
        fun button(t: String, onClick: () -> Unit) = Button(this).apply { text = t; setOnClickListener { onClick() } }

        status = TextView(this).apply { text = "Not connected"; textSize = 18f }
        server = EditText(this).apply { hint = "https://your-xoft-server"; inputType = InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_CLASS_TEXT; setText(settings.serverUrl) }
        token = EditText(this).apply { hint = "Device token (xoft_…)"; inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD; setText(settings.token) }
        language = Spinner(this).apply { adapter = ArrayAdapter(this@MainActivity, android.R.layout.simple_spinner_dropdown_item, listOf("English", "Nigerian Pidgin", "Igbo")); setSelection(codes.indexOf(settings.language).coerceAtLeast(0)) }
        wake = Switch(this).apply { text = "Require the wake word"; isChecked = settings.wake }
        input = EditText(this).apply { hint = "Or type a message" }
        log = TextView(this).apply { setTextIsSelectable(true) }
        scroll = ScrollView(this).apply { addView(log) }

        col.addView(status); col.addView(label("Server")); col.addView(server); col.addView(label("Device token")); col.addView(token)
        col.addView(label("Language")); col.addView(language); col.addView(wake)
        col.addView(button("Start listening") { start() }); col.addView(button("Stop") { send(VoiceService.ACTION_STOP) })
        col.addView(button("Done talking (push to talk)") { send(VoiceService.ACTION_END) }); col.addView(button("Cancel what XOFT is saying") { send(VoiceService.ACTION_CANCEL) })
        col.addView(input); col.addView(button("Send text") { val t = input.text.toString().trim(); if (t.isNotEmpty()) { send(VoiceService.ACTION_TEXT) { it.putExtra(VoiceService.EXTRA_TEXT, t) }; input.setText("") } })
        col.addView(scroll, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, (240 * resources.displayMetrics.density).toInt()))
        setContentView(ScrollView(this).apply { addView(col) })
    }

    override fun onStart() { super.onStart(); ServiceBus.listener = this }
    override fun onStop() { if (ServiceBus.listener === this) ServiceBus.listener = null; super.onStop() }

    private fun start() {
        val parsed = VoiceUrl.parse(server.text.toString())
        if (parsed.url == null) { line("error", parsed.error ?: "Invalid address"); return }
        if (token.text.isBlank()) { line("error", "Paste the device token from the XOFT dashboard (Voice page)"); return }
        settings.serverUrl = server.text.toString(); settings.token = token.text.toString(); settings.language = codes[language.selectedItemPosition]; settings.wake = wake.isChecked
        val needed = buildList { if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) add(Manifest.permission.RECORD_AUDIO); if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) add(Manifest.permission.POST_NOTIFICATIONS) }
        if (needed.isEmpty()) launchService() else requestPermissions(needed.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        val micIndex = permissions.indexOf(Manifest.permission.RECORD_AUDIO)
        if (micIndex >= 0 && grantResults[micIndex] != PackageManager.PERMISSION_GRANTED) { line("error", "XOFT needs the microphone permission to listen"); return }
        launchService()
    }

    private fun launchService() = send(VoiceService.ACTION_START)

    private fun send(action: String, extra: (Intent) -> Unit = {}) {
        val i = Intent(this, VoiceService::class.java).setAction(action).also(extra)
        if (action == VoiceService.ACTION_START) startForegroundService(i) else startService(i)
    }

    override fun onLine(kind: String, text: String) {
        if (kind == "status") { status.text = when (text) { "READY" -> "Listening"; "HEARING" -> "Hearing you…"; "TRANSCRIBING" -> "Transcribing…"; "THINKING" -> "Thinking…"; "SPEAKING" -> "Speaking"; "CONNECTING" -> "Connecting…"; "STOPPED" -> "Stopped"; else -> "Disconnected" }; return }
        line(kind, text)
    }

    private fun line(kind: String, text: String) {
        val tag = when (kind) { "you" -> "You: "; "xoft" -> "XOFT: "; "error" -> "⚠ "; else -> "· " }
        val next = (log.text.toString() + tag + text + "\n").takeLast(6000)
        log.text = next
        scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
    }
}
