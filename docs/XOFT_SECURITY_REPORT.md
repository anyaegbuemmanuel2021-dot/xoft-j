# Security Report (v2.2)

Principle: **autonomy never means unrestricted access.** Every control below names the test that exercises it. "Not verified" items are listed at the end.

## Identity, sessions, network
| Control | Test |
|---|---|
| First-run setup only from localhost, or with `XOFT_SETUP_TOKEN` (timing-safe compare); owner created once | hardening |
| scrypt password hashing; ≥10 chars; per-account lockout (5 failures → 5 min) on top of per-IP rate limits | api, hardening |
| httpOnly + SameSite=Strict cookies; `Secure` + HSTS when TLS/HTTPS is configured; 7-day sessions, listable and revocable; password change signs out other sessions | api, hardening |
| CSRF header required for cookie-authenticated writes; WebSocket Origin must match for cookie auth | api, voice-audio |
| Device tokens (hashed): can chat/voice, **cannot** create devices, run direct tools, or grant desktop-control time | advanced, desktop |
| CSP `default-src 'self'`, nosniff, frame deny, no-referrer; no inline script/style; zero CSP violations in the real-browser run | e2e |
| Clean errors: malformed/oversized JSON, unknown routes, traversal-style URLs, oversized WebSocket frames never crash the server or leak stack traces | hardening, voice-audio |
| Built-in TLS option; automatic daily DB backups; corrupt DB auto-restored from backup | hardening |

## Secrets
Provider and integration credentials are AES-256-GCM encrypted with `XOFT_SECRET` / `data/.secret` (mode 0600), never returned by any API, absent from the database file in clear text, and redacted in the audit log. A changed key produces a clear "cannot be decrypted" error and a skipped provider, not a crash. (advanced, email-storage, providers, voice-audio, hardening)

## What an agent may do
* **Permission lists:** an agent can call only the tools on its own list (api, advanced).
* **Risk classes:** `safe` runs; `external` (network reads) asks only if you enable it — and **always** asks for a *new host* once the task has read external content (taint tracking); `write` asks (configurable); `exec`, `send`, `destructive`, `desktop` **always** ask. Unattended runs (voice, schedules, `interactive:false` jobs) refuse anything that needs approval, and desktop control is never available to them even during a grant.
* **Previews** show the exact diff / moves / command / email / upload / click before approval. Invalid arguments are rejected **before** you are ever asked.
* **Prompt injection:** tool output is wrapped as untrusted data; a model reply is executed as a tool call only if the *entire* reply is one `TOOL:` line (an echoed line inside email/web text is never run — this was a real bug found and fixed during testing); injected instructions in an email or page cannot trigger tools (email-storage, advanced).
* **Files:** every path is resolved with `realpath` inside the workspace (blocks `..`, absolute paths, symlink escapes). Code edits are backed up and reversible.
* **Network:** SSRF guard on web fetch and the browser (private/loopback/link-local/metadata addresses, redirect re-checks, size and time caps).

## Browser (real Chrome/Edge)
Isolated context per user, discarded when idle; every request (including sub-resources) passes the SSRF guard; **non-GET requests are blocked unless the current action was a sensitive one you approved** (so a harmless "Like" button cannot make a page POST; a "Buy now" click needs approval); downloads and JS dialogs are refused; file upload always asks; max 5 tabs. (browser-pw)

## Desktop control
Off until you enable it; every action asks or runs under a ≤15-minute, ≤200-action grant only a signed-in dashboard session can give; **Stop** cancels running tasks and revokes grants; inputs validated (screen bounds, key names, 500-char text); typed text is passed as data, never through a shell. (desktop)

## Code execution
`code.test` runs only allow-listed runners after approval, in a sandbox when available: Docker (`--network none`, memory/PID limits, dropped capabilities, read-only root, only the project mounted) or bubblewrap (`--unshare-all`, cleared environment, only `/usr` and the project). **Tested:** sandboxed tests could not read files outside the project, see sibling projects, reach the network, or see XOFT's environment; runaway tests are killed. `XOFT_REQUIRE_SANDBOX=true` refuses to run without isolation. (sandbox)

## Email, storage, messaging
Sending email, uploading to cloud storage, notifications to messengers and browser uploads **always** need approval; header injection, >5 recipients and malformed addresses are refused; sending is rate-limited; IMAP access is read-only and message bodies are untrusted data; storage keys are validated (no traversal) and objects capped at 5 MB. (email-storage)

## Android app
HTTPS/WSS only (cleartext allowed solely for `localhost`, `127.0.0.1`, `10.0.2.2` via the network-security config, and refused again in code for any other plain-`http` address); device token stored with `EncryptedSharedPreferences` (Keystore-backed AES-256-GCM); no storage or contacts permissions; backups disabled; the service is not exported; a rejected token is a fatal error (no retry loop). Voice requests are unattended and cannot approve anything. Verified by the manifest/config checks and the Kotlin core tests; **not** by a device run.

## Dependencies
`npm audit --omit=dev`: 0 vulnerabilities at build time. New advisories appear over time (one did during this build and was fixed): run `npm audit` periodically and `npm audit fix` when it reports something. Runtime deps: express, linkedom, playwright-core, ws, nodemailer, imapflow, mailparser.

## Not verified / known limits
* **Docker sandbox backend** was not run (no Docker daemon here); only its argument list is tested. **Windows** desktop control, the Windows scripts and the systemd/Caddy/compose files were not run.
* **No sandbox on a machine with neither Docker nor bubblewrap** (typical Windows without Docker): tests then run with your user permissions, labelled `NOT isolated`, behind approval.
* Cross-origin iframes/WebSockets inside the real browser are not intercepted by the request guard; the browser runs without your cookies or profile.
* No 2FA, no multi-user roles (the owner controls everything). The JSON database is not encrypted at rest (only credentials are): protect the `data/` folder and backups.
* The rate limiter and lockout are in memory, per process. DNS-rebinding between check and use is not fully closed.
* Prompt-injection defences lower risk; they cannot make an LLM immune. The approval gates are the hard control.
* No third-party penetration test was performed.
