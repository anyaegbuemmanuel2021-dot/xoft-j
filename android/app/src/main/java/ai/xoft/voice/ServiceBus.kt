package ai.xoft.voice

import android.os.Handler
import android.os.Looper

/** Lets the foreground service tell the screen what is happening (status, transcript, reply, errors). */
object ServiceBus {
    interface Listener { fun onLine(kind: String, text: String) }

    @Volatile var listener: Listener? = null
    private val main = Handler(Looper.getMainLooper())

    fun post(kind: String, text: String) {
        val l = listener ?: return
        main.post { l.onLine(kind, text) }
    }
}
