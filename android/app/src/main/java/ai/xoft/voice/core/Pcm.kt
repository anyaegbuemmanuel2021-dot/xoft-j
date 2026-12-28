package ai.xoft.voice.core

/** Re-cuts arbitrary AudioRecord reads into exact fixed-size frames (default 20 ms of 16-bit mono PCM). */
class FrameChunker(private val frameBytes: Int) {
    private var buf = ByteArray(0)

    init { require(frameBytes > 0 && frameBytes % 2 == 0) { "frameBytes must be a positive even number" } }

    fun feed(data: ByteArray, length: Int, out: (ByteArray) -> Unit) {
        require(length in 0..data.size) { "length out of range" }
        buf += data.copyOf(length)
        var off = 0
        while (buf.size - off >= frameBytes) { out(buf.copyOfRange(off, off + frameBytes)); off += frameBytes }
        buf = buf.copyOfRange(off, buf.size)
    }

    fun pending(): Int = buf.size

    companion object {
        fun frameBytes(sampleRate: Int, ms: Int = 20): Int = sampleRate * ms / 1000 * 2
    }
}

fun rms16(frame: ByteArray): Double {
    val n = frame.size / 2; if (n == 0) return 0.0
    var sum = 0.0
    for (i in 0 until n) { val v = ((frame[i * 2 + 1].toInt() shl 8) or (frame[i * 2].toInt() and 0xff)).toShort() / 32768.0; sum += v * v }
    return Math.sqrt(sum / n)
}

/**
 * On-device gate: forwards audio only while someone is speaking (plus a short pre-roll so the first syllable is not clipped and a
 * hang-over so the server can hear the end of the sentence). Without it a phone would upload ~115 MB of silence per hour.
 */
class LocalGate(private val frameMs: Int = 20, private val prerollMs: Int = 300, private val hangoverMs: Int = 900, private val openAfterMs: Int = 60, private val minLevel: Double = 0.012) {
    private var floor = 0.004
    private val pre = ArrayDeque<ByteArray>()
    private var run = 0
    private var quiet = 0
    var isOpen = false
        private set

    fun feed(frame: ByteArray, out: (ByteArray) -> Unit) {
        val level = rms16(frame)
        val loud = level > maxOf(minLevel, floor * 3.5)
        if (!isOpen) {
            if (!loud) floor = floor * 0.97 + level * 0.03
            pre.addLast(frame); while (pre.size > prerollMs / frameMs) pre.removeFirst()
            run = if (loud) run + 1 else 0
            if (run * frameMs >= openAfterMs) { isOpen = true; quiet = 0; pre.forEach(out); pre.clear() }
        } else {
            out(frame)
            quiet = if (loud) 0 else quiet + 1
            if (quiet * frameMs >= hangoverMs) { isOpen = false; run = 0; pre.clear() }
        }
    }
}

/** Exponential backoff for reconnecting: 1 s, 2 s, 4 s … capped. */
class ReconnectPolicy(private val baseMs: Long = 1000, private val maxMs: Long = 30000) {
    fun delayFor(attempt: Int): Long = minOf(maxMs, baseMs shl minOf(attempt.coerceAtLeast(0), 20))
}

/** Turns what the user typed in the "server" box into the WebSocket URL, refusing unsafe or malformed input. */
object VoiceUrl {
    data class Parsed(val url: String?, val error: String?)

    fun parse(input: String): Parsed {
        var s = input.trim()
        if (s.isEmpty()) return Parsed(null, "Enter the server address")
        if (!s.contains("://")) s = "https://$s"
        val u = try { java.net.URI(s) } catch (e: Exception) { return Parsed(null, "That address is not valid") }
        val host = u.host ?: return Parsed(null, "That address has no host name")
        val ws = when (u.scheme?.lowercase()) {
            "https", "wss" -> "wss"
            "http", "ws" -> "ws"
            else -> return Parsed(null, "Use an https:// address")
        }
        val local = host == "localhost" || host == "127.0.0.1" || host == "10.0.2.2"
        if (ws == "ws" && !local) return Parsed(null, "Plain http is only allowed for localhost or the emulator (10.0.2.2). Use https.")
        return Parsed("$ws://$host${if (u.port > 0) ":${u.port}" else ""}/ws/voice", null)
    }
}
