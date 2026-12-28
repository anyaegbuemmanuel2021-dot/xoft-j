# Integration Plan & Feature Matrix
Decision: **re-implement ideas, and copy code only where the licence allows and it fits the Node stack.** Jarvis has no licence (nothing copied). Dodaios (Apache-2.0, ~8k source files) and Leon (MIT, ~1.6k files) are large frameworks that cannot be dropped into a small Node app without importing their whole runtime, so only ideas were used. **Copied/ported code:** five keyless research tools from Nira (MIT): Wikipedia, Open-Meteo weather, Hacker News, arXiv, Stack Overflow (`src/tools-nira.js`).

| Capability | Best reference (claimed) | In XOFT now | Status |
|---|---|---|---|
| Multi-provider + fallback | Nira / Leon | Gemini, OpenAI-compat, Ollama, retries, health, usage | Implemented |
| Structured memory | Leon | 6 categories, dedupe, edit/delete, retention | Implemented (keyword search, no embeddings) |
| Agent registry + delegation | Dodaios | 10 agents, permissions, planner delegation, cancel | Implemented (7), partial (3), 1 unavailable |
| Approval workflow + audit | Dodaios / Jarvis | Approvals, audit log | Implemented |
| Dashboard / workspace UX | Nira | Customisable widgets, 5 layouts, themes | Implemented |
| Knowledge base | Leon / Nira | Text docs, ranked retrieval | Implemented (no PDF) |
| Scheduled tasks | Dodaios | Interval automations | Implemented (single-step, no workflows) |
| Voice (wake word, VAD, STT, TTS) | Jarvis | Server endpoint + settings | Server pipeline done; Android starter app in `android/` (core tested against the real server; shell type-checked, not built on a device) |
| Browser automation (DOM, click, screenshots) | Jarvis | Text fetch only | **Not implemented** (needs Playwright) |
| Computer control | Jarvis | Registered, disabled | **Deliberately unavailable** |
| Speaker verification, screen vision | Jarvis | — | Not implemented |
| Local models | Nira / Jarvis | Ollama provider | Implemented (untested against a live Ollama) |

| Public research tools (Wikipedia, weather, HN, arXiv, Stack Overflow) | Nira | Ported to JS (MIT, attributed) | Implemented; tested with stubbed network only |

## v2 additions (independent implementations)
| Capability (requested) | Reference idea | XOFT implementation | Status |
|---|---|---|---|
| Task decomposition, tracking, retry, verification, persistence, cancel | Dodaios / Jarvis | `engine.js` | Implemented, tested |
| Coding: edit + backup + preview + rollback, tests, git | Leon / Dodaios | `code.js` | Implemented, tested (no isolation beyond approval + minimal env; **not a sandbox**) |
| Browser: navigation, tabs, DOM, selectors, click, type, forms, downloads | Jarvis (Playwright) | `browser.js` (HTTP + DOM) | Partial: **no JS, screenshots, uploads, scrolling** |
| Computer: app launching, file organising | Jarvis | allow-list launcher, organise | Partial: **no mouse/keyboard/screen** |
| Research reports with citations | Nira | `research.report` + search integrations | Implemented; live web search needs SearXNG/Brave |
| Integrations registry | Leon / Dodaios | `integrations.js` | 6 types implemented; email/storage **not available** |
| Voice session management, barge-in, cancel, language | Jarvis | server endpoints | Implemented server-side; **native audio not included** |
| Wake word, VAD, STT, TTS | Jarvis | Server-side + `android/` app (on-device voice gate) | Implemented; **speaker verification not implemented** |
| Playwright/screenshots | Jarvis | — | Not implemented (needs a browser binary) |

## v2.1 status of the previously missing items
| Item | Now |
|---|---|
| Voice audio: wake word, STT, TTS | Server pipeline done and tested; Android starter app added (`android/`), core tested against the real server, shell type-checked against the Android SDK jar, not yet built/run on a device |
| Browser JavaScript + screenshots | Done (real Chromium tested) with fallback |
| Computer control: mouse, keyboard, screen | Done on X11 (tested); Windows backend written, untested here |
| Email | SMTP + IMAP done (mock servers) |
| Cloud storage | S3-compatible + WebDAV done (mock servers; SigV4 vs AWS vector); consumer drives not available |
| Code safety | OS sandbox (bubblewrap tested, Docker argv-tested) with explicit "NOT isolated" fallback |
| Live services | Request formats tested against mocks; `live-check` script provided to run against the real services |
