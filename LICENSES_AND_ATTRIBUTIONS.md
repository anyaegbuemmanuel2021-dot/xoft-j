# Licences & Attributions
- **XOFT source (`src/`, `public/`, `tests/`, `scripts/`):** original code written for this project; owner to choose a licence (`package.json` is marked UNLICENSED/private until then).
- **Runtime dependencies:** `express` (MIT), `linkedom` (ISC), `playwright-core` (Apache-2.0), `ws` (MIT), `nodemailer` (MIT-0), `imapflow` (MIT), `mailparser` (MIT) and their transitive dependencies (see `npm ls --omit=dev`) Dev/test only: `jsdom` (MIT), `hoodiecrow-imap` (MIT); `@sparticuz/chromium` (MIT, optional, only used to run browser tests where no Chrome is installed; not a dependency).
- **Code ported from NIRA (MIT):** `src/tools-nira.js` (wikipedia, weather, hackernews, arxiv, stackoverflow tools), ported from Python to JavaScript. Licence text below.
- **Reference projects** (design inspiration; the only copied code is the NIRA port above): Leon — MIT; Nira — MIT; Dodaios — Apache-2.0 (trademark policy: no Dodaios branding used); JARVIS-6 (psycoks/Jarvis) — **no licence published**, so its code must not be copied or redistributed; only publicly described concepts were re-implemented independently.
- If you later copy code from an MIT/Apache project, keep its copyright notice (and NOTICE file for Apache-2.0) in this file.

## NIRA AI Assistant — MIT License
Source: https://github.com/Robibiruk/Nira-AI-Assistant

Copyright (c) 2026 Robel Biruk

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Production dependency licence audit (clean `npm ci --omit=dev`, 122 packages incl. optional)
MIT 100 · ISC 6 · BSD-2-Clause 6 · BSD-3-Clause 2 · Apache-2.0 2 (playwright-core and one transitive) · MIT-0 1 (nodemailer) · 1 dual-licensed `(MIT OR EUPL-1.1+)` (`@zone-eu/mailsplit`, used under its MIT option) · 4 optional native/accelerator add-ons that are not installed. No GPL/AGPL/LGPL code is included.
