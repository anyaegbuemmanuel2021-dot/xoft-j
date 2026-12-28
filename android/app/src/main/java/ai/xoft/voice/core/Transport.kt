package ai.xoft.voice.core

interface TransportHandler {
    fun onOpen()
    fun onText(text: String)
    fun onBinary(bytes: ByteArray)
    fun onClosed(code: Int, reason: String)
    /** [httpCode] is set when the server rejected the WebSocket upgrade (for example 401 for a bad device token). */
    fun onFailure(error: Throwable, httpCode: Int?)
}

/** Thin WebSocket abstraction: OkHttp on Android, java.net.http in the JVM tests. */
interface Transport {
    fun open(url: String, headers: Map<String, String>, handler: TransportHandler)
    fun sendText(text: String): Boolean
    fun sendBinary(bytes: ByteArray): Boolean
    fun close(code: Int = 1000, reason: String = "")
}
