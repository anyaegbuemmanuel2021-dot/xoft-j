package ai.xoft.voice.core

/** Messages the XOFT server sends over /ws/voice (see docs/ANDROID_VOICE_PROTOCOL.md). */
sealed class Event {
    data class Ready(val sessionId: String, val sampleRate: Int, val wake: Boolean, val language: String, val stt: Boolean, val tts: Boolean) : Event()
    data class Vad(val speaking: Boolean) : Event()
    object Transcribing : Event()
    data class Transcript(val text: String) : Event()
    data class Wake(val word: String?) : Event()
    object Listening : Event()
    data class Ignored(val reason: String) : Event()
    object Thinking : Event()
    data class ReplyDelta(val text: String) : Event()
    data class Sentence(val text: String, val index: Int) : Event()
    data class Reply(val text: String, val conversationId: String?, val language: String?, val speed: Double) : Event()
    object Speaking : Event()
    data class AudioStart(val mime: String, val bytes: Int) : Event()
    object AudioEnd : Event()
    object Interrupt : Event()
    object Cancelled : Event()
    data class Done(val tts: Boolean) : Event()
    data class Error(val message: String) : Event()
    data class Unknown(val type: String) : Event()

    companion object {
        /** Never throws: anything unparseable becomes [Error] or [Unknown] so one bad message cannot kill the session. */
        fun parse(text: String): Event {
            val m = try { Json.parseObject(text) } catch (e: IllegalArgumentException) { return Error("Unreadable server message: ${e.message}") }
            fun s(k: String): String? = m[k] as? String
            fun b(k: String, d: Boolean = false): Boolean = m[k] as? Boolean ?: d
            fun n(k: String, d: Double): Double = (m[k] as? Number)?.toDouble() ?: d
            return when (val t = s("type")) {
                "ready" -> Ready(s("sessionId") ?: "", n("sampleRate", 16000.0).toInt(), b("wake"), s("language") ?: "en", b("stt"), b("tts"))
                "vad" -> Vad(s("state") == "speech")
                "transcribing" -> Transcribing
                "transcript" -> Transcript(s("text") ?: "")
                "wake" -> Wake(s("word"))
                "listening" -> Listening
                "ignored" -> Ignored(s("reason") ?: "")
                "thinking" -> Thinking
                "reply_delta" -> ReplyDelta(s("text") ?: "")
                "sentence" -> Sentence(s("text") ?: "", n("index", 0.0).toInt())
                "reply" -> Reply(s("text") ?: "", s("conversationId"), s("language"), n("speed", 1.0))
                "speaking" -> Speaking
                "audio_start" -> AudioStart(s("mime") ?: "audio/mpeg", n("bytes", 0.0).toInt())
                "audio_end" -> AudioEnd
                "interrupt" -> Interrupt
                "cancelled" -> Cancelled
                "done" -> Done(b("tts"))
                "error" -> Error(s("error") ?: "Unknown server error")
                null -> Error("Server message without a type")
                else -> Unknown(t)
            }
        }
    }
}
