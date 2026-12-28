# XOFT Voice — Android companion (starter app)

Native Android client for XOFT's `/ws/voice` endpoint (`docs/ANDROID_VOICE_PROTOCOL.md`). It captures the microphone with **`AudioRecord`** (not the browser), streams speech to your XOFT server, and plays the reply (server-synthesized audio, or Android `TextToSpeech` when the server has no TTS service).

## Build and run
1. Install **Android Studio** (Koala or newer) and open the `android/` folder. Studio downloads Gradle 8.7 and the Android SDK 34 automatically (the Gradle wrapper jar is generated on first sync).
2. Run the `app` configuration on a phone (USB debugging) or an emulator.
3. In the XOFT dashboard open **Voice → Connected devices**, create a token, and paste it into the app with your server address.
   * Real server: use an **HTTPS** address (`https://xoft.example.com`). Plain `http://` is refused except for `localhost`, `127.0.0.1` and the emulator's `10.0.2.2`.
   * Emulator → XOFT on your PC: `http://10.0.2.2:3000`.
4. Tap **Start listening** and allow the microphone. A notification shows while it listens; **Stop** is in the notification too.

## What it does
* Foreground service (`microphone` type): keeps listening with the screen off, reconnects with 1 s → 30 s backoff after network drops.
* **On-device voice gate:** streams audio only while someone is speaking (plus pre-roll and hang-over). Raw streaming would upload ~115 MB of silence per hour; the gate sends under a third of that in the tests.
* **Streaming mode** (on by default in the app): the reply is spoken sentence by sentence while the model is still writing; with a server TTS service the audio segments are queued and played back to back.
* Echo cancellation + noise suppression (`VOICE_COMMUNICATION` source) so you can **talk over the assistant** (barge-in): the server cancels the old reply and the app stops playback at once. **Cancel** stops it manually; **Done talking** flushes a push-to-talk utterance; a text box sends typed messages.
* Language choice (English, Nigerian Pidgin, Igbo) and "require the wake word" (the wake word is matched on the *transcript* by the server, so it needs a speech-to-text service configured under Integrations).
* Token and address are stored with `EncryptedSharedPreferences` (Android Keystore).
* Voice requests are unattended: anything that needs approval (file writes, sending email, desktop control…) is refused and the reply says so; approve such actions in the dashboard.

## What is verified here, and what is not
| Part | Status |
|---|---|
| Protocol core (`app/src/main/java/ai/xoft/voice/core/`: JSON, events, client state machine, audio assembly, framing, voice gate, backoff, address parsing) | **Tested**: 25+ unit checks and 6 integration scenarios running on a JVM **against the real XOFT server** (connect, speech→transcript→reply→audio, wake word, barge-in, cancel, bad token, local-TTS path, bandwidth gate). `npm test` runs them (needs Java and Kotlin; skipped otherwise). |
| Android shell (service, capture, playback, settings, UI) | **Type-checked** against the real `android.jar` (API 34) with Kotlin 2.0.21. **Not built with Gradle, not run on an emulator or phone.** |
| OkHttp and `androidx.security` usage | Written from their documented APIs and checked only against small stubs; the first Gradle sync will confirm them. |
| Manifest, network security config, Gradle files | Validated for consistency by `npm test`; not built. |

Expect small first-run fixes (SDK versions, a permission prompt behaviour on your specific phone, Bluetooth-headset routing, OEM battery optimisation that kills background services: exempt the app in system settings). Not included: an on-device wake-word engine (it is server-side), audio-focus handling for other apps, Bluetooth routing, and a Play-Store-ready icon/signing setup.

## Project layout
`app/src/main/java/ai/xoft/voice/core/` pure Kotlin (no Android imports) · `…/voice/` Android shell · `jvm-test/` JVM harness (`java.net.http` WebSocket) · `compile-check/stubs/` OkHttp/androidx stubs used only to type-check.
