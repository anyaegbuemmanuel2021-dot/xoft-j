package ai.xoft.voice

import ai.xoft.voice.core.Event
import ai.xoft.voice.core.LocalGate
import ai.xoft.voice.core.ReconnectPolicy
import ai.xoft.voice.core.VoiceClient
import ai.xoft.voice.core.VoiceUrl
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/** Foreground service that keeps the microphone connected to XOFT, reconnects after network drops, and plays replies. */
class VoiceService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private var client: VoiceClient? = null
    private var capture: AudioCapture? = null
    private var player: AudioPlayer? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val policy = ReconnectPolicy()
    private var attempt = 0
    @Volatile private var wanted = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> start()
            ACTION_STOP -> stopAll()
            ACTION_CANCEL -> client?.cancel()
            ACTION_END -> client?.endUtterance()
            ACTION_TEXT -> intent.getStringExtra(EXTRA_TEXT)?.let { client?.sendText(it) }
        }
        return START_NOT_STICKY
    }

    private fun start() {
        if (wanted) return
        val settings = Settings(this)
        val parsed = VoiceUrl.parse(settings.serverUrl)
        if (parsed.url == null || settings.token.isBlank()) {
            ServiceBus.post("error", parsed.error ?: "Enter the device token from the XOFT dashboard")
            stopSelf(); return
        }
        wanted = true; attempt = 0
        goForeground("Connecting…")
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xoft:voice").also { it.acquire(4 * 60 * 60 * 1000L) }
        player = AudioPlayer(this)
        connect()
    }

    private fun connect() {
        if (!wanted) return
        val s = Settings(this)
        val url = VoiceUrl.parse(s.serverUrl).url ?: return
        val c = VoiceClient(OkHttpTransport(), callbacks, VoiceClient.Config(sampleRate = 16000, language = s.language, wake = s.wake, streaming = true))
        client = c
        c.connect(url, s.token)
    }

    private val callbacks = object : VoiceClient.Callbacks {
        override fun onStatus(status: VoiceClient.Status) {
            ServiceBus.post("status", status.name)
            if (status == VoiceClient.Status.READY) { attempt = 0; ensureCapture() }
            main.post { updateNotification(label(status)) }
        }
        override fun onEvent(event: Event) {
            when (event) {
                is Event.Transcript -> ServiceBus.post("you", event.text)
                is Event.Reply -> ServiceBus.post("xoft", event.text)
                is Event.Ignored -> ServiceBus.post("note", "Ignored (${event.reason})")
                is Event.Error -> ServiceBus.post("error", event.message)
                else -> {}
            }
        }
        override fun onSpeakLocally(text: String, language: String, speed: Double, queue: Boolean) { main.post { player?.speak(text, language, speed, queue) } }
        override fun onPlayAudio(mime: String, bytes: ByteArray) { main.post { player?.playAudio(mime, bytes) } }
        override fun onStopSpeaking() { main.post { player?.stop() } }
        override fun onClosed(reason: String, fatal: Boolean) {
            capture?.stop(); capture = null
            ServiceBus.post(if (fatal) "error" else "note", reason)
            if (fatal || !wanted) { main.post { stopAll() }; return }
            val delay = policy.delayFor(attempt++)
            ServiceBus.post("note", "Reconnecting in ${delay / 1000}s…")
            main.postDelayed({ connect() }, delay)
        }
    }

    private fun ensureCapture() {
        if (capture != null) return
        val gate = LocalGate()
        capture = AudioCapture(16000, { frame -> gate.feed(frame) { client?.sendPcm(it) } }, { msg -> ServiceBus.post("error", msg) }).also { it.start() }
    }

    private fun stopAll() {
        wanted = false
        main.removeCallbacksAndMessages(null)
        capture?.stop(); capture = null
        client?.close(); client = null
        player?.shutdown(); player = null
        wakeLock?.let { if (it.isHeld) it.release() }; wakeLock = null
        ServiceBus.post("status", "STOPPED")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() { if (wanted) stopAll(); super.onDestroy() }

    private fun label(s: VoiceClient.Status) = when (s) {
        VoiceClient.Status.READY -> "Listening"
        VoiceClient.Status.HEARING -> "Hearing you…"
        VoiceClient.Status.TRANSCRIBING -> "Transcribing…"
        VoiceClient.Status.THINKING -> "Thinking…"
        VoiceClient.Status.SPEAKING -> "Speaking"
        VoiceClient.Status.CONNECTING -> "Connecting…"
        else -> "Offline, reconnecting"
    }

    private fun goForeground(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel(CHANNEL, "XOFT voice", NotificationManager.IMPORTANCE_LOW))
        val n = notification(text)
        if (Build.VERSION.SDK_INT >= 30) startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(NOTIF_ID, n)
    }

    private fun updateNotification(text: String) {
        (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIF_ID, notification(text))
    }

    private fun notification(text: String): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, VoiceService::class.java).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setContentTitle("XOFT").setContentText(text).setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(open).setOngoing(true)
            .addAction(Notification.Action.Builder(null, "Stop", stop).build())
            .build()
    }

    companion object {
        const val ACTION_START = "ai.xoft.voice.START"
        const val ACTION_STOP = "ai.xoft.voice.STOP"
        const val ACTION_CANCEL = "ai.xoft.voice.CANCEL"
        const val ACTION_END = "ai.xoft.voice.END"
        const val ACTION_TEXT = "ai.xoft.voice.TEXT"
        const val EXTRA_TEXT = "text"
        private const val CHANNEL = "voice"
        private const val NOTIF_ID = 7
    }
}
