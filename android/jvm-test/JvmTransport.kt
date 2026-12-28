import ai.xoft.voice.core.Transport
import ai.xoft.voice.core.TransportHandler
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.WebSocket
import java.net.http.WebSocketHandshakeException
import java.nio.ByteBuffer
import java.util.concurrent.CompletionStage

/** Test-only Transport on the JDK's built-in WebSocket client (OkHttp is used on the phone). */
class JvmTransport : Transport {
    @Volatile private var ws: WebSocket? = null

    override fun open(url: String, headers: Map<String, String>, handler: TransportHandler) {
        val b = HttpClient.newHttpClient().newWebSocketBuilder()
        headers.forEach { (k, v) -> b.header(k, v) }
        b.buildAsync(URI.create(url), object : WebSocket.Listener {
            private val text = StringBuilder()
            private val bin = ByteArrayOutputStream()
            override fun onOpen(w: WebSocket) { ws = w; handler.onOpen(); w.request(1) }
            override fun onText(w: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*>? {
                text.append(data); if (last) { val t = text.toString(); text.setLength(0); handler.onText(t) }
                w.request(1); return null
            }
            override fun onBinary(w: WebSocket, data: ByteBuffer, last: Boolean): CompletionStage<*>? {
                val a = ByteArray(data.remaining()); data.get(a); bin.write(a)
                if (last) { handler.onBinary(bin.toByteArray()); bin.reset() }
                w.request(1); return null
            }
            override fun onClose(w: WebSocket, statusCode: Int, reason: String): CompletionStage<*>? { handler.onClosed(statusCode, reason); return null }
            override fun onError(w: WebSocket, error: Throwable) { handler.onFailure(error, null) }
        }).exceptionally { t ->
            val cause = t.cause ?: t
            handler.onFailure(cause, (cause as? WebSocketHandshakeException)?.response?.statusCode())
            null
        }
    }

    @Synchronized override fun sendText(text: String): Boolean = try { ws?.sendText(text, true)?.join(); ws != null } catch (e: Exception) { false }
    @Synchronized override fun sendBinary(bytes: ByteArray): Boolean = try { ws?.sendBinary(ByteBuffer.wrap(bytes), true)?.join(); ws != null } catch (e: Exception) { false }
    override fun close(code: Int, reason: String) { try { ws?.sendClose(code, reason) } catch (_: Exception) { } }
}
