package okio

open class ByteString {
    fun toByteArray(): ByteArray = ByteArray(0)
    companion object {
        fun ByteArray.toByteString(offset: Int = 0, byteCount: Int = size): ByteString = ByteString()
    }
}
