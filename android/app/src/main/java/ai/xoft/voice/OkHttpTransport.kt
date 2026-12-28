package ai.xoft.voice

import ai.xoft.voice.core.Transport
import ai.xoft.voice.core.TransportHandler
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.util.concurrent.TimeUnit

/** The phone's WebSocket: OkHttp with keep-alive pings so mobile networks do not silently drop the connection. */
class OkHttpTransport : Transport {
    private val client = OkHttpClient.Builder().pingInterval(25, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build()
    @Volatile private var socket: WebSocket? = null

    override fun open(url: String, headers: Map<String, String>, handler: TransportHandler) {
        val rb = Request.Builder().url(url)
        headers.forEach { (k, v) -> rb.header(k, v) }
        socket = client.newWebSocket(rb.build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) = handler.onOpen()
            override fun onMessage(webSocket: WebSocket, text: String) = handler.onText(text)
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = handler.onBinary(bytes.toByteArray())
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) = handler.onClosed(code, reason)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = handler.onFailure(t, response?.code)
        })
    }

    override fun sendText(text: String): Boolean = socket?.send(text) ?: false
    override fun sendBinary(bytes: ByteArray): Boolean = socket?.send(bytes.toByteString()) ?: false
    override fun close(code: Int, reason: String) { socket?.close(code, reason) }
}
