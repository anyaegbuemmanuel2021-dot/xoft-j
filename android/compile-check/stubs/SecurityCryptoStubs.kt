package androidx.security.crypto

import android.content.Context
import android.content.SharedPreferences

class MasterKey {
    enum class KeyScheme { AES256_GCM }
    class Builder(context: Context) {
        fun setKeyScheme(scheme: KeyScheme): Builder = this
        fun build(): MasterKey = MasterKey()
    }
}
class EncryptedSharedPreferences {
    enum class PrefKeyEncryptionScheme { AES256_SIV }
    enum class PrefValueEncryptionScheme { AES256_GCM }
    companion object {
        fun create(context: Context, fileName: String, masterKey: MasterKey, keyScheme: PrefKeyEncryptionScheme, valueScheme: PrefValueEncryptionScheme): SharedPreferences = TODO()
    }
}
