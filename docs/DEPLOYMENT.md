# Deployment Guide

Everything below was written against XOFT's actual configuration. Items marked **(untested here)** could not be run in the build environment (no Windows, no Docker daemon, no systemd); the rest was exercised by the test suite or by running the process.

## 1. Pick a topology
| Goal | Setup |
|---|---|
| Just me, one PC | Run XOFT on that PC, open `http://127.0.0.1:3000`. Nothing else needed. |
| Me + my Android phone at home/anywhere | Run XOFT on an always-on PC/server behind an **HTTPS** reverse proxy (or a tunnel), connect the phone to `https://your-domain`. |
| Server/VPS | Same, plus a firewall that only exposes 443. Never expose plain HTTP. |

## 2. Windows 10/11 (the target PC)
1. Install **Node.js 20+** (nodejs.org). Optional: **Chrome or Edge** (real browser engine; usually already installed), **Docker Desktop** (isolated test runs).
2. Run `scripts\install.cmd`, then `scripts\start.cmd`. Open http://127.0.0.1:3000 and create the owner account.
3. Start at sign-in **(untested here)**: `scripts\install-service.cmd` (removes with `scripts\uninstall-service.cmd`).
4. Edit `.env` (copy of `.env.example`). Restart after changes.
5. Verify desktop control **(untested here — the Windows backend uses PowerShell/.NET calls written to the documented APIs)**: run `scripts\check-computer.cmd`. It reads the screen size, takes a screenshot and lists windows without moving the mouse. If it fails, desktop control stays off; nothing else is affected.
6. After adding your API keys run `scripts\live-check.cmd`: it calls every configured provider and service with your real credentials and prints OK/FAIL per item.

## 3. Linux
```
sudo apt install nodejs npm bubblewrap            # bubblewrap = test sandbox
sudo apt install xdotool imagemagick              # optional: desktop control on X11 (not Wayland)
npm install --omit=dev && cp .env.example .env && npm start
```
Service: `deploy/xoft.service` **(untested here)**. Check capabilities any time: `npm run live-check`.

## 4. Docker **(untested here: no Docker daemon in the build environment; the Dockerfile and compose file were reviewed, not built)**
```
cp .env.example .env            # set XOFT_SETUP_TOKEN to a long random value
docker compose up -d --build    # add --build-arg INSTALL_CHROMIUM=true for the real browser engine
```
* Published on `127.0.0.1:3000` only. Put `deploy/Caddyfile` (automatic HTTPS) or another TLS proxy in front.
* First-run setup is localhost-only unless `XOFT_SETUP_TOKEN` is set; inside a container "localhost" is not you, so **set the token** and enter it on the setup screen.
* Inside the container there is no Docker/bubblewrap, so `code.test` reports `NOT isolated`. The container is then the only boundary. Set `XOFT_REQUIRE_SANDBOX=true` to refuse test runs instead.
* Desktop control cannot control the host from a container (by design).

## 5. HTTPS (required for phones over the internet)
Option A — built in: set `XOFT_TLS_CERT` and `XOFT_TLS_KEY` (PEM files). Cookies become `Secure`, HSTS is sent. *(tested with a self-signed certificate)*
Option B — reverse proxy: `deploy/Caddyfile` **(untested here)**; in `.env` set `XOFT_TRUST_PROXY=true` and `XOFT_HTTPS=true` so rate limits use the real client IP and cookies are `Secure`. The proxy must pass WebSocket upgrades for `/ws/voice` (Caddy does by default).

## 6. Backups and recovery
* Automatic: XOFT keeps one rolling copy of the database per day (newest 7) in `data/backups/`, and if the database file is ever damaged it restores the newest readable copy automatically *(tested)*.
* Manual full backup (database + key + workspace): `npm run backup` or `scripts\backup.cmd`; restore with `node scripts/restore.mjs <backup-folder> --yes` after stopping XOFT *(both tested)*. **A backup contains `data/.secret`, which decrypts your stored API keys: store it privately.**
* If you lose `data/.secret` (or change `XOFT_SECRET`), stored keys cannot be decrypted; XOFT says so clearly and you re-enter them. Nothing crashes.

## 7. Upgrading
Stop XOFT → `npm run backup` → replace the code (keep `data/` and `.env`) → `npm install --omit=dev` → start. The database has a `schemaVersion` field; additive changes need no migration.

## 8. What each optional capability needs
| Capability | Needs | If missing |
|---|---|---|
| Real browser (JS, screenshots, scrolling, uploads) | Chrome/Edge/Chromium; `XOFT_BROWSER_PATH` if not auto-found | Falls back to the text-mode browser, and says so on the Browser page |
| Test sandbox | Docker, or bubblewrap on Linux | Runs are labelled `NOT isolated`; `XOFT_REQUIRE_SANDBOX=true` refuses them |
| Desktop control | Windows (PowerShell), or Linux X11 with xdotool + ImageMagick; enabled by you on the Computer Control page | Unavailable with a reason shown |
| Speech-to-text / text-to-speech (server side) | A service under Integrations (OpenAI-compatible, Gemini; a local server works) | The phone can send text from on-device recognition and speak with Android TextToSpeech |
| Web search | SearXNG (free, self-hosted) or Brave Search API (limited free plan, may need a card) | `search.web` explains that no provider is configured |
| Email / calendar / storage / notifications | Added under Integrations | Tools report "not configured" |

Paid services (identified so nothing surprises you): OpenAI, Brave Search (beyond its free plan), Groq/OpenAI speech, S3-compatible storage (provider billing). Free options: Ollama or any OpenAI-compatible local server, Gemini free tier (rate limited), SearXNG, WebDAV/Nextcloud, ntfy, Telegram bots, ICS calendars.

## 8b. Android app
Open `android/` in Android Studio, run it, paste the server address (HTTPS) and a device token from **Voice → Connected devices**. Details and the verification status: `android/README.md`. To test against XOFT on your PC from the emulator use `http://10.0.2.2:3000`.

## 9. Troubleshooting
| Symptom | Fix |
|---|---|
| "First-run setup is only allowed from the machine running XOFT" | Open it on that machine, or set `XOFT_SETUP_TOKEN` |
| "Too many failed attempts" | Wait 5 minutes (per-account lockout) |
| Browser page says text mode | Install Chrome/Edge or set `XOFT_BROWSER_PATH`; check Security → Platform capabilities |
| `code.test` says NOT isolated | Install Docker (or bubblewrap), see §8 |
| Stored key "cannot be decrypted" | `XOFT_SECRET`/`data/.secret` changed; re-enter the key |
| Phone cannot connect | HTTPS proxy not passing WebSockets; token revoked; wrong host in the app |
| Port in use | Change `PORT` in `.env` |
