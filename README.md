# XOFT AI — Personal AI Operating System (v2.3)

A self-hosted personal assistant with a customisable dashboard, multi-provider AI with fallback, structured memory, ten permissioned agents, an autonomous multi-step job engine, a real browser, desktop control, a sandboxed coding workspace, email / cloud storage / calendar / search / notification integrations, and a streaming voice endpoint for your Android app.

> **Read first.** This XOFT codebase (Node.js server plus a new Android starter app) was written from scratch in this project; no earlier XOFT code was ever provided, so none is carried over. If you have older XOFT code you want to bring in, see "Merging older XOFT code". The only third-party code is five tools ported from Nira (MIT, attributed in `src/tools-nira.js`). What is verified and what is not: `docs/XOFT_TEST_REPORT.md`, `docs/XOFT_IMPLEMENTATION_REPORT.md`.

## New in 2.4
Security fixes and a native OpenRouter provider with free-only mode: see `CHANGELOG.md` and `docs/OPENROUTER_SETUP.md`.

## Quick start (Windows 10/11)
1. Install Node.js 20+ (nodejs.org). Optional: Chrome or Edge (real browser), Docker Desktop (isolated test runs).
2. Run `scripts\install.cmd`, then `scripts\start.cmd`.
3. Open http://127.0.0.1:3000 and create the owner account (first run, localhost only, password ≥ 10 characters).
4. Add an AI provider under **Integrations** (Gemini, OpenAI-compatible, or Ollama), then run `scripts\live-check.cmd` to confirm your keys work. Without a provider XOFT still runs an offline rules engine for direct commands (`calculate 12*8`, `weather in Lagos`, `research solar power`, `open https://example.com`, `code write demo/a.js: console.log(1)`, `git status demo`, …).

Linux/macOS: `npm install --omit=dev && cp .env.example .env && npm start`. Full instructions, HTTPS, Docker, backups, troubleshooting: **`docs/DEPLOYMENT.md`**.

## Capabilities and how each was verified
| Area | What it does | Verification in this build |
|---|---|---|
| Chat & agents | 10 agents (auto-routed), tool permissions, approvals with previews, cancel; **replies stream token by token** (Gemini, OpenAI-compatible, Ollama) with first-word latency shown | API, streaming (mock providers) and real-Chromium UI tests |
| **Jobs** | Goal → plan → agents → verify → retry → summary; persisted, cancellable, resumable | Tests (incl. injected LLM planner/verifier) |
| **Browser** | **Real Chrome/Edge** (JavaScript, scrolling, screenshots, uploads, tabs, forms) with a **mutation gate** (pages cannot POST unless you approved a sensitive action); automatic fallback to text-mode | Tested against real Chromium; Chrome/Edge on Windows untested |
| **Desktop control** | Screenshot, mouse, keyboard, window titles; off by default; every action asks or runs under a time-boxed grant; unattended runs never allowed; Stop button | Linux/X11 tested against a real X display; **Windows backend not run here** (`scripts\check-computer.cmd` tests it on your PC) |
| **Coding** | Tree, edit with backup + diff + rollback, test runner in a sandbox, git | Sandbox tested (bubblewrap: no network, no files outside the project, no env); **Docker backend argv-tested, not run** |
| **Vision** | Screenshots are shown to vision-capable models | Request shapes tested for Gemini/OpenAI/Ollama (mock) |
| **Voice (server)** | WebSocket + HTTP audio: VAD, wake word, STT, TTS, barge-in, cancel; or send on-device text | Tested end to end with synthetic audio and mock speech services |
| **Android app** (`android/`) | Native `AudioRecord` capture, foreground service, on-device voice gate, echo cancellation, barge-in, reconnect, TTS playback | Protocol core **tested on a JVM against the real server**; shell **type-checked against the real Android API 34 jar**; **not built with Gradle or run on a phone** (`android/README.md`) |
| **Email** | SMTP send (always approved), IMAP search/read (read-only, content untrusted) | Tested against a mock SMTP server and a mock IMAP server |
| **Cloud storage** | S3-compatible (SigV4, matches the AWS test vector) and WebDAV | Tested against mock servers |
| Integrations | SearXNG, Brave, webhook, ntfy, Telegram, ICS, speech services; credentials encrypted | Request formats tested against mocks of each service's documented API |
| Memory / knowledge | 6 memory categories, dedupe, retention; document search | Tests |
| Security | Auth, CSRF, lockout, SSRF guard, path sandbox, prompt-injection defences incl. taint tracking | Tests; see `docs/XOFT_SECURITY_REPORT.md` |
| Dashboard | 17 pages, widgets/layouts/themes/sidebar/start page, responsive | Real-Chromium tests at 1280×800 and 390×844 |

**Not verified in this build** (so please run `live-check` and try them): live calls to Gemini / OpenAI / Brave / Telegram / ntfy / real speech services; Windows desktop control; Docker sandbox and Docker image; systemd/Caddy files; building and running the Android app on an emulator or phone (open `android/` in Android Studio); Safari/Firefox.

## Merging older XOFT code
The server is modular (`src/*.js`, one concern per file, shared tool registry in `src/tools*.js`, services injected via `createApp`). Upload your project and its native Android audio code and they can be wired to `/ws/voice` (`docs/ANDROID_VOICE_PROTOCOL.md`); your existing providers/memory can be mapped onto `src/brain.js` and `src/memory.js`.

## Commands
`npm start` · `npm test` (≈210 tests; browser/desktop/sandbox suites skip with a reason if the machine lacks Chrome / X11 / bubblewrap) · `npm run test:ui` · `npm run live-check` · `npm run backup` · `npm run check-computer`.

## Documentation
`docs/DEPLOYMENT.md` · `docs/XOFT_ARCHITECTURE.md` · `docs/XOFT_SECURITY_REPORT.md` · `docs/XOFT_TEST_REPORT.md` · `docs/XOFT_IMPLEMENTATION_REPORT.md` · `docs/XOFT_INTEGRATION_PLAN.md` (feature matrix) · `docs/XOFT_SWOT_ANALYSIS.md` · `docs/XOFT_CUSTOMIZATION_GUIDE.md` · `docs/ANDROID_VOICE_PROTOCOL.md` · `android/README.md` · `LICENSES_AND_ATTRIBUTIONS.md`.
