package ai.xoft.voice

import ai.xoft.voice.core.FrameChunker
import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor

/**
 * Native microphone capture (AudioRecord, not the browser): 16-bit mono PCM cut into exact 20 ms frames.
 * VOICE_COMMUNICATION plus echo cancellation lets you talk over the assistant without it hearing itself.
 */
class AudioCapture(
    private val sampleRate: Int,
    private val onFrame: (ByteArray) -> Unit,
    private val onError: (String) -> Unit,
) {
    @Volatile private var running = false
    private var thread: Thread? = null

    @SuppressLint("MissingPermission") // the Activity requests RECORD_AUDIO before the service starts
    fun start() {
        if (running) return
        val frame = FrameChunker.frameBytes(sampleRate)
        val min = AudioRecord.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) { onError("This device does not support $sampleRate Hz microphone capture"); return }
        val rec = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, frame * 8))
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); onError("The microphone could not be opened (is another app using it?)"); return }
        if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(rec.audioSessionId)?.setEnabled(true)
        if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(rec.audioSessionId)?.setEnabled(true)
        running = true
        rec.startRecording()
        thread = Thread({
            val chunker = FrameChunker(frame)
            val buf = ByteArray(frame * 4)
            try {
                while (running) {
                    val n = rec.read(buf, 0, buf.size)
                    if (n < 0) { onError("Microphone read failed (code $n)"); break }
                    chunker.feed(buf, n, onFrame)
                }
            } finally {
                running = false
                try { rec.stop() } catch (_: IllegalStateException) { }
                rec.release()
            }
        }, "xoft-audio-capture").also { it.start() }
    }

    fun stop() {
        running = false
        thread?.join(500)
        thread = null
    }
}
