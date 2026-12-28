package ai.xoft.voice

import android.content.Context
import android.media.MediaPlayer
import android.speech.tts.TextToSpeech
import java.io.File
import java.util.Locale

/** Speaks replies: the server's synthesized audio when it has one, otherwise Android's own TextToSpeech. */
class AudioPlayer(private val context: Context) {
    private var tts: TextToSpeech? = null
    @Volatile private var ttsReady = false
    private var queued: Triple<String, String, Double>? = null
    private var player: MediaPlayer? = null
    private var file: File? = null
    private val waiting = ArrayDeque<Pair<String, ByteArray>>()

    init {
        tts = TextToSpeech(context) { status ->
            ttsReady = status == TextToSpeech.SUCCESS
            queued?.let { q -> queued = null; if (ttsReady) speak(q.first, q.second, q.third) }
        }
    }

    fun speak(text: String, language: String, speed: Double, queue: Boolean = false) {
        val t = tts
        if (t == null || !ttsReady) { queued = Triple(text, language, speed); return }
        val wanted = when (language) { "pcm" -> Locale("en", "NG"); "ig" -> Locale("ig", "NG"); else -> Locale.ENGLISH }
        t.setLanguage(if (t.isLanguageAvailable(wanted) >= TextToSpeech.LANG_AVAILABLE) wanted else Locale.ENGLISH)
        t.setSpeechRate(speed.toFloat().coerceIn(0.5f, 2f))
        t.speak(text, if (queue) TextToSpeech.QUEUE_ADD else TextToSpeech.QUEUE_FLUSH, null, "xoft-reply")
    }

    /** Plays reply audio. Segments (one per sentence in streaming mode) are queued and played back to back, never on top of each other. */
    fun playAudio(mime: String, bytes: ByteArray) {
        if (player != null) { waiting.addLast(mime to bytes); return }
        start(mime, bytes)
    }

    private fun start(mime: String, bytes: ByteArray) {
        val ext = when { mime.contains("wav") -> "wav"; mime.contains("ogg") -> "ogg"; else -> "mp3" }
        val f = File.createTempFile("reply", ".$ext", context.cacheDir).also { it.writeBytes(bytes) }
        val mp = MediaPlayer()
        try {
            mp.setDataSource(f.path)
            mp.setOnCompletionListener { stopPlayer(); next() }
            mp.setOnErrorListener { _, _, _ -> stopPlayer(); next(); true }
            mp.prepare(); mp.start()
            player = mp; file = f
        } catch (e: Exception) {
            mp.release(); f.delete()
        }
    }

    private fun next() { val n = waiting.removeFirstOrNull() ?: return; start(n.first, n.second) }

    fun stop() { queued = null; waiting.clear(); tts?.stop(); stopPlayer() }

    private fun stopPlayer() {
        try { player?.stop() } catch (_: IllegalStateException) { }
        player?.release(); player = null
        file?.delete(); file = null
    }

    fun shutdown() { stop(); tts?.shutdown(); tts = null }
}
