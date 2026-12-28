// Compile-check stubs: only the OkHttp/Okio surface the app uses, written from the OkHttp 4.12 API. They let the Android shell be
// type-checked against the REAL android.jar without Gradle or Maven. They are never packaged into the app.
package okhttp3

import java.util.concurrent.TimeUnit

class OkHttpClient {
    class Builder {
        fun pingInterval(interval: Long, unit: TimeUnit): Builder = this
        fun readTimeout(timeout: Long, unit: TimeUnit): Builder = this
        fun build(): OkHttpClient = OkHttpClient()
    }
    fun newWebSocket(request: Request, listener: WebSocketListener): WebSocket = TODO()
}
class Request {
    class Builder {
        fun url(url: String): Builder = this
        fun header(name: String, value: String): Builder = this
        fun build(): Request = Request()
    }
}
class Response { val code: Int = 0 }
interface WebSocket {
    fun send(text: String): Boolean
    fun send(bytes: okio.ByteString): Boolean
    fun close(code: Int, reason: String?): Boolean
}
open class WebSocketListener {
    open fun onOpen(webSocket: WebSocket, response: Response) {}
    open fun onMessage(webSocket: WebSocket, text: String) {}
    open fun onMessage(webSocket: WebSocket, bytes: okio.ByteString) {}
    open fun onClosed(webSocket: WebSocket, code: Int, reason: String) {}
    open fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {}
}
