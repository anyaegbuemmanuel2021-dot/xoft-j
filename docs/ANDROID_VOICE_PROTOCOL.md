# Android ↔ XOFT voice protocol

The phone owns the microphone and speaker (native `AudioRecord`, wake-word engine, on-device or server speech recognition, `TextToSpeech`). XOFT owns the conversation, agents, permissions and (optionally) speech-to-text, text-to-speech, voice-activity detection and wake-word matching. A starter Android app implementing this contract lives in `android/` (see `android/README.md` for exactly what is verified); this document is the contract. The server side is covered by `tests/voice-audio.test.js` (streaming, VAD, wake word, barge-in, cancel, error handling).

## Authentication
Create a device token in the dashboard (Voice or Integrations → Connected devices). It is shown once. Send it as `Authorization: Bearer xoft_…` (or `?token=` if your client cannot set headers). Device tokens can chat and use voice but **cannot** create devices, run direct tools, or grant desktop-control time.

## WebSocket `wss://HOST/ws/voice`
Client → server
| Message | Meaning |
|---|---|
| `{"type":"start","sampleRate":16000,"language":"en|pcm|ig","wake":true,"streaming":true,"conversationId":"…"}` | Must be first. Sample rates 8000/16000/24000/48000. `streaming:true` (recommended) enables the low-latency mode below. |
| binary frames | PCM16 little-endian mono, any chunk size ≤ 256 KB. XOFT detects speech start/end itself. |
| `{"type":"text","text":"…"}` | Send recognised text (on-device STT). Skips server STT. |
| `{"type":"end"}` | Flush the current utterance now (push-to-talk). |
| `{"type":"cancel"}` | Stop thinking/speaking immediately. |
Server → client (JSON unless noted)
`ready{sessionId,stt,tts,wake}` · `vad{state:speech|silence}` · `transcribing` · `transcript{text}` · `wake` · `listening` (wake word alone: speak your command) · `ignored{reason}` · `thinking` · `reply{text,conversationId,language,speed}` · `speaking` · `audio_start{mime,bytes}` + binary audio chunks + `audio_end` · `interrupt` (you spoke over the reply) · `cancelled` · `done{tts}` · `error{error}`.
## Streaming mode (`"streaming": true`)
The server forwards the model's words as they are written and speaks sentence by sentence:
`reply_delta{text}` (raw increments, for live captions) · `sentence{text,index}` (a finished sentence) · with a server TTS service each sentence also arrives as its own audio segment `audio_start{mime,bytes,segment}` + binary chunks + `audio_end{segment}`, **in order, queued back to back** by the client; the final `reply{text}` follows once the model is done. Speech therefore starts after the first sentence instead of after the whole answer. Without server TTS, speak each `sentence` with Android `TextToSpeech` (first one replaces, later ones queue). Barge-in/cancel discards every segment that has not been sent yet. Clients that omit the flag get the original behaviour (one `reply`, then one audio clip).

If `tts` is false in `ready`/`done`, speak `reply.text` with Android `TextToSpeech`.
Behaviour: speaking while XOFT thinks or speaks interrupts it and discards its audio; a reply is never delivered after it was cancelled. With `wake:true`, utterances without the wake word are `ignored`; after a reply, follow-ups within the configured window need no wake word. Voice sessions run unattended: anything needing approval (file writes, sending, desktop control…) is refused and the reply says so; approve such things in the dashboard.

## HTTP alternatives
`POST /api/voice/audio?wake=false&language=en` with the audio as the body (`audio/wav`, `audio/webm`, `audio/mpeg`) → `{transcript, reply, audio:{mime,base64}}`.
`POST /api/voice/utterance {text, sessionId?, language?}` → `{reply}`. `POST /api/voice/session`, `POST /api/voice/cancel {sessionId}`.

## Minimal Kotlin sketch (the real implementation is in `android/`)
```kotlin
val ws = OkHttpClient().newWebSocket(
  Request.Builder().url("wss://host/ws/voice").header("Authorization", "Bearer $token").build(),
  object : WebSocketListener() {
    override fun onOpen(w: WebSocket, r: Response) { w.send("""{"type":"start","sampleRate":16000,"wake":true}""") }
    override fun onMessage(w: WebSocket, text: String) { /* parse JSON: reply -> TextToSpeech, interrupt -> tts.stop() */ }
    override fun onMessage(w: WebSocket, bytes: ByteString) { /* play audio chunk */ }
  })
// AudioRecord(MIC, 16000, CHANNEL_IN_MONO, ENCODING_PCM_16BIT): read 640-byte frames and ws.send(frame.toByteString())
```
Speech engines: Whisper-class models do not officially support Igbo or Nigerian Pidgin; transcription quality for those depends on the engine you configure. XOFT passes a language hint only for English and replies in the chosen language when the model can.
