# Changelog

## 2.4.0
Security fixes
- Delegated agents and job steps keep the "read external content" flag; hosts from untrusted text are never treated as yours.
- Saving a memory after reading external content needs approval.
- Changing a provider base URL requires entering its API key again.
- Phone (device) tokens can no longer change providers, integrations, agents, app allow-list, approval settings, sessions or password.
- The job verifier no longer fails a step just because its result mentions "is disabled" or "not implemented".

Added
- Native OpenRouter provider: model list, free-only mode, key quota view (Integrations page).
- Automatic free-model selection, the default for new OpenRouter providers: switches model on rate limits and failures.
- Hardware check with a rough local-model size suggestion.


## 2.3.1
Security: updated the transitive `css-what` dependency (selector-parser advisories, `npm audit` was reporting 1 moderate finding on a clean install) to 8.1.0; added a regression test that pathological selectors cannot crash the browser tools. Fixed: the real browser could read a page before its own JavaScript requests had finished (now waits for network quiet, capped); the desktop test now survives a stale X display lock.

## 2.3.0
Added: **token-level streaming** from Gemini, OpenAI-compatible servers and Ollama (SSE / NDJSON) through the agent loop to the chat (tokens appear as the model writes; tool-call replies are never shown), with provider fallback only while nothing has been shown, partial-answer handling for dropped connections, idle/first-byte timeouts and prompt cancellation; **first-word latency** shown in the chat and task list; **streaming voice mode** (`"streaming": true`): sentences are announced and synthesized while the model is still writing, so speech starts after the first sentence instead of the whole reply; Android core and player support (per-sentence local speech, ordered audio segments queue).

## 2.2.0
Added: **Android companion app** (`android/`): native `AudioRecord` capture, foreground microphone service, on-device voice gate, echo cancellation, barge-in, reconnect with backoff, server or Android TTS playback, encrypted token storage. Its pure-Kotlin protocol core is tested on a JVM against the real server; the shell is type-checked against the real Android API 34 jar.
Fixed (found by those tests): incomplete reply audio would have been played.

## 2.1.0
Added: real-browser engine (Chrome/Edge via playwright-core) with mutation gate and screenshots; vision input for models; desktop control (X11 tested, Windows backend) with grants and a Stop button; OS sandbox for test runs (bubblewrap/Docker); email (SMTP/IMAP) and cloud storage (S3-compatible, WebDAV); streaming voice pipeline (WebSocket/HTTP, VAD, wake word, STT/TTS, barge-in); taint tracking, strict tool-call parsing and early argument validation; first-run setup guard, login lockout, TLS option, HSTS, daily DB backups with automatic recovery; backup/restore/live-check/check-computer scripts; Docker, compose, systemd and Caddy files; real-browser test suite.
Fixed: desktop layout collapse in real browsers, stale page on rapid navigation, WebSocket oversize-frame crash, a prompt-injection path (echoed `TOOL:` lines), text-mode parsing of sloppy HTML, input validation gaps, several UI state bugs (see docs/XOFT_TEST_REPORT.md).

## 2.0.0
Job engine, coding workspace, text-mode browser, integrations registry, voice sessions, 17-page dashboard.
