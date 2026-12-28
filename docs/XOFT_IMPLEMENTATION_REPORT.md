# Implementation Report (v2.3)

## Status by requirement
Legend: **Done** = implemented and tested here · **Done, partly verified** = implemented, some paths not run here · **Missing** = not implemented.

| Requirement | Status |
|---|---|
| Central Brain: understand, plan, select tools/agents, monitor, recover, explain | **Done** (agent loop + job engine; LLM planning when a provider exists, rules otherwise) |
| Model-independent providers, fallback, retries, health, usage, **token-level streaming** | **Done**; blocking and streaming request/response handling tested against mocks of Gemini/OpenAI/Ollama (SSE/NDJSON, retries, fallback, stalls, cancellation). **Live calls not run here** → `live-check` |
| Voice: wake word, continuous listening, STT, TTS, interruption, cancellation, sessions, languages | **Done server-side** (WebSocket/HTTP, VAD, wake word, STT/TTS adapters, barge-in, cancel), tested end to end with synthetic audio. **Android starter app added** (`android/`): native `AudioRecord`, foreground service, on-device voice gate, echo cancellation, barge-in, reconnect, TTS playback; its protocol core is tested against the real server, its shell is type-checked against the Android API jar, **it has not been built with Gradle or run on a device**. English/Pidgin/Igbo quality depends on your speech engine |
| Ten agents with permissions, shared interface, tracking | **Done** |
| Browser automation (navigate, tabs, DOM, selectors, click, type, scroll, screenshots, forms, uploads, downloads) | **Done on real Chromium**; Chrome/Edge on Windows uses the same code path but was not run; text-mode fallback has no JS |
| Computer control (apps, mouse, keyboard, screen) | **Done on Linux/X11** (real X display); **Windows backend written, not run here** |
| Autonomous task engine (decompose, assign, track, persist, cancel, retry, verify, history) | **Done** |
| Coding (read, edit, debug, test, git, backup, rollback, preview) | **Done**; tests run **sandboxed** with bubblewrap (verified) or Docker (argv verified, not run); otherwise labelled unsandboxed. "Debug/refactor" quality is the connected model's |
| Memory, knowledge, research with citations | **Done** (keyword retrieval, no embeddings; no PDF extraction) |
| Integrations: AI, search, messaging, email, calendar, storage, dev tools, browser, external APIs | **Done**: SearXNG, Brave, webhook, ntfy, Telegram, ICS, SMTP/IMAP email, S3-compatible + WebDAV storage, STT/TTS. **Not available**: Google Drive/Dropbox/OneDrive (need OAuth app registration) |
| Dashboard (17 pages, customisation, responsive) | **Done**, verified in real Chromium at desktop and phone sizes; Safari/Firefox/real phones not run |
| Security & permissions | **Done**; see `XOFT_SECURITY_REPORT.md` |
| Performance on modest hardware | ~80 MB RAM idle, ~0.3 s start, no GPU, cloud AI default, local models optional (measured at v2.0; Chromium adds its own memory when the real browser is used) |
| Windows CMD scripts, env template, docs | **Done** (CRLF, documented, env completeness tested); Windows execution not run here |
| Preserve the original XOFT project / DB compatibility | **Not possible**: the project was not provided |

## What is intentionally not built
Mouse/keyboard on macOS and Wayland; OAuth cloud drives; PDF text extraction; embeddings/vector search; multi-user roles and 2FA; an Android on-device wake-word engine, Bluetooth routing and Play-Store packaging in the Android app.

## Next steps
1. Run `scripts\live-check.cmd` and `scripts\check-computer.cmd` on your PC. 2. Open `android/` in Android Studio, sync, run on a phone, and report any build issue. 3. Add Docker Desktop for isolated test runs on Windows. 4. Optional: a local Whisper/Kokoro server for fully offline voice.
