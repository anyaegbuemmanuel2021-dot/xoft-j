package ai.xoft.voice.core

import java.io.ByteArrayOutputStream

/**
 * Speaks the XOFT voice protocol over any [Transport]. Pure Kotlin: no Android classes, so it is tested on a JVM
 * against the real server. The Android service owns the microphone, speaker and notification; this class owns the conversation.
 */
class VoiceClient(
    private val transport: Transport,
    private val callbacks: Callbacks,
    private val config: Config = Config(),
) : TransportHandler {

    data class Config(val sampleRate: Int = 16000, val language: String = "en", val wake: Boolean = false, val conversationId: String? = null, val streaming: Boolean = false)
    enum class Status { DISCONNECTED, CONNECTING, READY, HEARING, TRANSCRIBING, THINKING, SPEAKING, CLOSED }

    interface Callbacks {
        fun onStatus(status: Status)
        fun onEvent(event: Event) {}
        /** The server has no text-to-speech service: speak [text] with Android TextToSpeech. [queue] = add after what is already being spoken (streaming sentences) instead of replacing it. */
        fun onSpeakLocally(text: String, language: String, speed: Double, queue: Boolean)
        /** A complete synthesized reply (for example MP3). Only called when every byte arrived. */
        fun onPlayAudio(mime: String, bytes: ByteArray)
        /** Stop anything being spoken right now (interrupt, cancel). */
        fun onStopSpeaking()
        fun onClosed(reason: String, fatal: Boolean)
    }

    @Volatile var status = Status.DISCONNECTED
        private set
    @Volatile var ttsOnServer = false
        private set
    private var audio: ByteArrayOutputStream? = null
    private var audioMime = "audio/mpeg"
    private var audioExpected = 0
    private var sentencesThisTurn = 0
    @Volatile private var closing = false

    fun connect(url: String, token: String) {
        closing = false; set(Status.CONNECTING)
        transport.open(url, mapOf("Authorization" to "Bearer $token"), this)
    }

    /** Sends one PCM16 mono frame. Returns false when the socket is not ready (frames are dropped, never queued: audio must stay live). */
    fun sendPcm(frame: ByteArray): Boolean = status != Status.DISCONNECTED && status != Status.CONNECTING && status != Status.CLOSED && transport.sendBinary(frame)
    fun sendText(text: String): Boolean = transport.sendText(Json.obj("type" to "text", "text" to text))
    fun endUtterance(): Boolean = transport.sendText(Json.obj("type" to "end"))
    fun cancel() { resetAudio(); callbacks.onStopSpeaking(); transport.sendText(Json.obj("type" to "cancel")) }
    fun close() { closing = true; resetAudio(); transport.close(1000, "client closed"); set(Status.CLOSED) }

    private fun set(s: Status) { if (status != s) { status = s; callbacks.onStatus(s) } }
    private fun resetAudio() { audio = null; audioExpected = 0 }

    override fun onOpen() {
        val conv = config.conversationId
        transport.sendText(Json.obj("type" to "start", "sampleRate" to config.sampleRate, "language" to config.language, "wake" to config.wake, "streaming" to config.streaming, "conversationId" to conv))
    }

    override fun onText(text: String) {
        val e = Event.parse(text)
        callbacks.onEvent(e)
        when (e) {
            is Event.Ready -> { ttsOnServer = e.tts; set(Status.READY) }
            is Event.Vad -> if (e.speaking) set(Status.HEARING) else if (status == Status.HEARING) set(Status.TRANSCRIBING)
            is Event.Transcribing -> set(Status.TRANSCRIBING)
            is Event.Thinking -> set(Status.THINKING)
            is Event.Sentence -> if (!ttsOnServer) { sentencesThisTurn++; set(Status.SPEAKING); callbacks.onSpeakLocally(e.text, config.language, 1.0, sentencesThisTurn > 1) }
            is Event.Reply -> { if (!ttsOnServer && sentencesThisTurn == 0) { set(Status.SPEAKING); callbacks.onSpeakLocally(e.text, e.language ?: config.language, e.speed, false) }; sentencesThisTurn = 0 }
            is Event.Speaking -> set(Status.SPEAKING)
            is Event.AudioStart -> { audio = ByteArrayOutputStream(); audioMime = e.mime; audioExpected = e.bytes }
            is Event.AudioEnd -> finishAudio()
            is Event.Interrupt, is Event.Cancelled -> { resetAudio(); sentencesThisTurn = 0; callbacks.onStopSpeaking(); set(Status.READY) }
            is Event.Done -> set(Status.READY)
            is Event.Ignored, is Event.Listening -> set(Status.READY)
            else -> {}
        }
    }

    override fun onBinary(bytes: ByteArray) { audio?.write(bytes) }

    private fun finishAudio() {
        val buf = audio ?: return
        val expected = audioExpected
        resetAudio()
        if (buf.size() == expected || expected == 0) callbacks.onPlayAudio(audioMime, buf.toByteArray())
        else callbacks.onEvent(Event.Error("Reply audio was incomplete (${buf.size()} of $expected bytes) and was discarded"))
    }

    override fun onClosed(code: Int, reason: String) {
        resetAudio(); callbacks.onStopSpeaking(); set(Status.DISCONNECTED)
        if (!closing) callbacks.onClosed(if (reason.isBlank()) "Connection closed ($code)" else reason, false)
    }

    override fun onFailure(error: Throwable, httpCode: Int?) {
        resetAudio(); callbacks.onStopSpeaking(); set(Status.DISCONNECTED)
        if (closing) return
        when (httpCode) {
            401 -> callbacks.onClosed("Unauthorized: the device token was rejected. Create a new one in the XOFT dashboard.", true)
            403, 404 -> callbacks.onClosed("The server refused the voice connection (HTTP $httpCode). Check the address.", true)
            else -> callbacks.onClosed("Connection failed: ${error.message ?: error::class.simpleName}", false)
        }
    }
}
