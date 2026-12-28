# XOFT Architecture
Single Node.js process, one runtime dependency (Express). JSON-file database with atomic writes (fits an i3/8 GB machine; no native modules, no GPU).

| Module | File | Role |
|---|---|---|
| Core/API | `src/server.js` | Routes, auth, sessions, CSRF, rate limits, SSE chat, scheduler |
| Brain | `src/brain.js` | Gemini / OpenAI-compatible / Ollama callers, default+priority fallback chain, 2 attempts with backoff on 429/5xx/timeouts, health + usage tracking, encrypted keys, offline rules fallback |
| Memory | `src/memory.js` | Categories (long_term, preference, project, task_history, summary, event), dedupe (Jaccard ≥ 0.8), ranked search, edit/delete, per-category enable, retention purge |
| Knowledge | `src/knowledge.js` | Chunking + BM25-style ranking over text documents (no PDF) |
| Agents | `src/agents.js` | 10-agent registry, routing, task lifecycle, tool loop, approvals, cancellation, delegation (depth ≤ 2) |
| Tools | `src/tools.js` | 12 tools with risk levels: safe / write / destructive / external |
| Security | `src/security.js` | scrypt, AES-256-GCM, rate limiter, path sandbox, SSRF guard, redaction |
| Dashboard | `public/` | Vanilla JS SPA, no build step, no external requests (CSP `default-src 'self'`) |

**Request flow:** UI → `/api/chat` (SSE) → Orchestrator picks agent → builds prompt (agent role + permitted tools + relevant memories) → Brain → if reply is `TOOL: {...}` the call is permission-checked, approval-gated if risky, executed, result wrapped in `<untrusted>` and fed back (≤ max steps) → final text streamed.

**Prompt-injection model:** tool output is delimited as untrusted data and the closing tag is neutralised; agents may only call tools on their own list; risky tools require a human approval regardless of what any model or document says; unattended runs (voice, schedules) auto-deny them.

**Streaming:** the server runs the whole task, then streams the final text in small chunks (activity steps and approvals stream live). Token-level provider streaming is not implemented.

## Advanced modules (v2)
| Module | File | Role |
|---|---|---|
| Job engine | `src/engine.js` | plan (LLM JSON or rules) → assign agents → sequential execution with `{{prev}}` chaining → verification (deterministic + optional LLM PASS/FAIL) → retry with backoff → summary; jobs persisted in the DB, `interrupted` on restart, resumable |
| Coding | `src/code.js` | tree, diff, write with backup (`workspace/.xoft-backups/<change>/`), rollback, test runners (`node --test`, `npm test`, `pytest`; no shell for user input, minimal env, 60 s timeout, 20 KB output cap), git via fixed argument lists |
| Browser | `src/browser.js` | per-user tabs (max 5, 30 min TTL), fetch + linkedom DOM, SSRF-guarded redirects, form model, sensitive-form detection |
| Tools | `src/tools-xoft.js`, `src/tools-nira.js`, `src/tools.js` | 46 tools; risk classes `safe`, `external`, `write`, `exec`, `send`, `destructive`; optional `preview()` and dynamic `needsApproval()` |
| Integrations | `src/integrations.js` | typed registry (catalog), encrypted credentials, search/notify/calendar adapters |
| Voice sessions | `src/server.js` | session state, barge-in (cancels the running task), cancel, language-aware prompt |
Approval rules: `destructive`, `exec`, `send` always ask; `write` asks unless disabled; `external` asks only if enabled, except sensitive browser submits (POST, password, payment-like) which always ask. Unattended runs (voice, schedules, `interactive:false` jobs) deny anything that needs approval. `/api/tools/:name` (dashboard buttons) requires a browser session, so device tokens cannot bypass approvals.

## v2.1 additions
| Module | File | Notes |
|---|---|---|
| Real browser | `src/browser-pw.js` | Chrome/Edge/Chromium via `playwright-core`; per-user isolated contexts, request guard (SSRF), **mutation gate** (non-GET blocked unless the action was a sensitive, approved one), no downloads/dialogs, `data-xoft-*` element numbering; `BrowserFacade` in `src/browser.js` falls back to the text engine |
| Desktop | `src/desktop.js` | X11 (xdotool + ImageMagick) and Windows (PowerShell/.NET) backends behind one interface; grants and kill switch live in the orchestrator |
| Sandbox | `src/code.js` | `sandboxCommand()` builds Docker or bubblewrap argv; detection `auto|docker|bwrap|none` |
| Voice | `src/voice.js`, `src/speech.js` | `ws` server (`/ws/voice`), VAD, wake word, STT/TTS adapters, generation counter for barge-in/cancel |
| Email / storage | `src/email.js`, `src/storage.js` | nodemailer + imapflow + mailparser; SigV4 implemented with `node:crypto`; WebDAV |
| Vision | `src/brain.js` | messages may carry `images: [path]` (≤3 MB) → Gemini `inlineData`, OpenAI `image_url`, Ollama `images` |
| Taint tracking | `src/agents.js` | after a task reads external content, `web.fetch/browser.open/browser.download` to a host the user did not type needs approval |
| Tool hooks | `src/tools*.js` | `validate()` (reject bad args before asking), `preview()`, async `needsApproval()` |
| Page rendering | `public/app.js` | each navigation renders into its own container, attached only if still the newest (no stale pages) |
Risk classes: `safe`, `external`, `write`, `exec`, `send`, `destructive`, `desktop`.

## v2.2: Android companion
`android/app/src/main/java/ai/xoft/voice/core/` is a pure-Kotlin protocol layer (`VoiceClient` over a `Transport` interface; OkHttp on the phone, `java.net.http` in tests) with `LocalGate` (on-device speech gate), `FrameChunker`, `ReconnectPolicy` and `VoiceUrl`. The Android shell (`VoiceService`, `AudioCapture`, `AudioPlayer`, `Settings`, `MainActivity`) owns the microphone, speaker and notification. See `android/README.md`.

## v2.3: streaming
`Brain.completeStream()` streams from each provider (`builders` build the request once for blocking and streaming calls; `streamProvider` reads SSE/NDJSON with a first-byte timeout and an idle timeout). Fallback to the next provider happens only while nothing has been shown; once text is visible a dropped connection returns the partial answer flagged `interrupted`. The agent loop passes deltas through `ToolGate`, which swallows a reply that begins with `TOOL:` (tool calls are never displayed) and streams everything else; the chat endpoint forwards them as `token` events and records `metrics.firstDeltaMs/totalMs`. Voice streaming mode (`src/voice.js`) cuts the delta stream with `SentenceSplitter`, starts synthesis per sentence immediately and sends audio segments in order; a generation counter drops anything belonging to a cancelled or interrupted reply.
