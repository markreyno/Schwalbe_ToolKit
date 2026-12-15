# Agent map

Run `node scripts/context.mjs <area>` before opening source. It prints owner files, symbol line numbers, and test names. A second word searches that area and prints a short window around each hit, including inside minified phone pages.

Areas: `hub`, `counter`, `pallet`, `raffle`, `picker-water`, `freight`, `palletvision`, `connect-pwa`, `library`, `inventory`, `admin`, `remote`, `tls`, `web`, `updates`.

Read the one file and line the outline names. Do not open a second tool. Do not read `README.md`, `PROJECT_BRIEF.md`, `docs/library`, `package-lock.json`, or `electron/freightBrand.ts` unless the task is that file.

Python (`python/main.py`) implements only the counter and pallet labels. Every other tool is Electron IPC plus a React page. Phone pages are inline HTML and JS, not React.

Checks: `npm test` for Python, `npm run test:remote` for the Node admin and tunnel tests, `npm run test:context` for this map, `npm run web:test` for the website. `npm run test:e2e` rebuilds Electron; run it only when the change needs the desktop app.
