# Research: Master screen survives an update and works in several tabs

Findings from the code at framework 0.119.3 / master screen 0.31.2, and the decision taken for each requirement.

## R1 — Why the page goes blank (FR-001, FR-003)

**Finding**: `master-screen/server/src/app.ts` serves the client with `express.static(PUBLIC_DIR)` and then a catch-all `app.get(/^\/(?!api…).*/)` that answers `index.html` for **every** path not found, hashed `.js`/`.css` chunks included. A page of build A that asks the server of build B for a lazy chunk that B does not have receives HTML with status 200; the module fails to parse and Angular never renders (only the body background shows). Nothing in the client reloads after an update restart: `core/update.ts` polls through `restarting` and shows the "reopen" line after 60 s, but the old code keeps running against the new server. `index.html` has no cache header, and `<app-root>` is empty, so a page whose script never runs shows nothing.

**Decision**:
- Server: a path with a file extension that is not a real file under the client folder answers **404** (plain text), never `index.html`. Only extension-less paths (client routes) get `index.html`.
- Server: `index.html` is sent with `Cache-Control: no-cache`; hashed assets keep the default (validated by ETag).
- Client `index.html`: `<app-root>` contains a short plain fallback message (Italian and English, chosen by `navigator.language`, English otherwise) saying the screen could not start and to reopen it from the Yllir icon. Angular bootstrap replaces it, so it is visible only when the script never ran. A small inline script shows the same message if bootstrap has not happened after 15 s.
- Client: a failed lazy chunk load (router navigation error whose cause is a dynamic import failure) reloads the page once, guarded by a `sessionStorage` flag with a timestamp so it never loops; a second failure within 30 s shows the fallback message.

**Alternatives rejected**: service worker or keeping old builds' chunks on disk (more moving parts, versions are pruned by the launcher); a full-page `<noscript>` only (does not cover a script that loads but fails).

## R2 — Noticing a new build (FR-002)

**Finding**: the SSE `hello` frame (`server/src/routes/events.ts`) carries only `serverTime`. `GET /api/status` already returns `screenVersion`.

**Decision**: the `hello` frame also carries `screenVersion` and `campaignSlug`. The client keeps the values from its first `hello`. On every later `hello` (each reconnect):
- different `campaignSlug` → stop, show "this address now belongs to another campaign; reopen Yllir from its icon" (FR-004), no reload;
- different `screenVersion` → reload at once, unless the master is typing (a focused `input`/`textarea`/contenteditable with content): then a banner "Yllir was updated — reload" with one button.

**Alternatives rejected**: polling `/api/status` on a timer (the stream already reconnects); comparing a build hash (the version is already the release identity, and every release bumps it).

## R3 — Old servers reject new flags (constraint for FR-008 and the launcher)

**Finding**: the server parses its arguments with `strict: true`. The launcher can start an **older** saved screen (fallback), which would refuse any flag it does not know and fail to start.

**Decision**: the launcher never passes a new flag to the server. It drops `--open` (an optional flag every version knows; omitting it is safe) and passes `--port` (known since the first server) only for the port reuse of R6. Everything new is read by the server from what it already receives (`--framework`).

## R4 — The older-screen notice (FR-008)

**Finding**: `yllir/scripts/launcher/master-screen-package.mjs` already falls back to the newest saved version and says message M8 in the launcher's terminal only; the next start already retries the pinned version. The server knows `--framework`, hence `<framework>/master-screen.json` (the pin).

**Decision**: the server compares its own `VERSION` with the pin's `version`. `GET /api/status` gains `screenOutdated: boolean` (true when the pin is a higher semver than the running screen; false when equal, lower, or either is unreadable). The client shows a quiet, non-dismissable line in the shell while it is true: "An older version of the screen is running until the new one is available." No launcher change is needed for FR-008 itself.

**Known limit**: the notice appears only when the older saved screen already contains this change (0.32.0 or later). When the fallback is older than that, only the terminal line M8 is shown. Recorded in the news file and in the issue.

## R5 — Opening a minimal window (FR-010a)

**Finding**: two openers exist: the server's `openBrowser` (on `--open`, `open`/`start`/`xdg-open`) and the launcher's `browserCommand` (used when a server is already running). Both open the default browser as an ordinary tab.

**Decision**: the launcher is the only opener. It starts the server without `--open` and opens the URL itself after the READY line (which already carries the URL). `browserCommand` looks for a Chromium-family browser and runs its executable directly with `--app=<url>`:
- macOS: `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`, then Microsoft Edge, Brave, Chromium (also under `~/Applications`). The executable is run directly, not through `open -a … --args`, because `open` drops `--args` when the browser is already running; a running Chrome receives the request and opens the app window in the existing profile.
- Windows: `msedge.exe` (always present on Windows 10/11) from the usual Program Files paths, then Chrome.
- Linux: `google-chrome`, `chromium`, `chromium-browser`, `microsoft-edge`, `brave-browser` on PATH.
- None found (Safari-only, Firefox-only): today's command, an ordinary window.

The URL the launcher opens carries `?main=1` so the new window takes over as main window (R7). The server's own `--open` stays for developers and is unchanged.

**Alternatives rejected**: Electron or another wrapper (new install weight, against the "no new tool" stance); a PWA install prompt (needs the master to act and HTTPS-like conditions).

**Known limit**: Firefox and Safari have no app mode; the screen then opens as an ordinary window (FR-010a fallback).

## R6 — Same address after a restart (FR-004)

**Finding**: the server takes the first free port from 4317; with `--port <n>` it tries only `n` and fails when busy. After an update the old server has exited before the helper starts the new launcher, so 4317 is usually free again, but not when another campaign's screen took it meanwhile.

**Decision**: after READY the launcher saves the port in `<campaign>/.campaign/state/master-screen/last-port` (one number). On the next start it checks that port is free (a quick listen test on 127.0.0.1) and, if so, passes `--port <n>`; otherwise it omits `--port`. If the server still fails to start with `--port` (race), the launcher retries once without it. The open tab keeps polling its own origin, so it reconnects by itself when the port is kept; when it is not, the existing 60 s reopen notice applies and the launcher's new window replaces it.

**Alternatives rejected**: tab-side port scanning (cross-origin, could reach another campaign).

## R7 — One main window (FR-010)

**Finding**: no cross-window coordination exists in the client.

**Decision**: the Web Locks API (`navigator.locks`), lock name `yllir-main:<campaignSlug>`:
- On start a master window requests the lock with `ifAvailable: true`. Granted → main window. Not granted → waiting window. A URL with `?main=1` (launcher-opened) requests it with `steal: true` and becomes main at once; the parameter is then removed from the address with `history.replaceState`.
- A waiting window shows a full-page overlay (campaign language) "Yllir is open in another window" with "Use it here" (request with `steal: true`). It also queues a normal request, so when the main window closes the waiting one is granted the lock and its overlay changes to "The other window was closed" with the same button (US2 AC4; it does not take over by itself, so two waiting windows do not race).
- A main window whose lock is stolen (the held promise rejects with `AbortError`) becomes waiting: it closes its streams and shows the overlay. The overlay covers the page without destroying it, so typed text stays.
- Waiting windows open no SSE stream and run no polling except presence (R8). Every stream service (`live`, `cockpit`, `combat-chat`) is started only in the main window.
- The projector route (`/projector`) never takes or waits for the lock.
- Steal is atomic in the browser, so two clicks at the same moment end with exactly one main window.

**Known limit**: locks are per browser profile; the screen open at the same time in two different browsers (for example Chrome app window and Safari) gives two main windows. Accepted.

**Alternatives rejected**: a server-side lease (more state, races to handle on the server, and must survive reloads with a grace period); `BroadcastChannel` election (no atomic take-over).

## R8 — The server stops while windows are open (FR-009)

**Finding**: with `--exit-when-closed` (always passed by the launcher) the server stops 60 s after its SSE client count reaches 0. `live.service`, `cockpit.service` and `combat-chat.service` close their streams when the tab is hidden; only the projector keeps its stream. So a minimised browser stops the server after one minute; with R7, waiting windows would too. This likely explains "the old server had stopped" in the report.

**Decision**: presence instead of streams. Every window (main, waiting, hidden, projector) sends `POST /api/presence { windowId }` at load, every 30 s, and on `visibilitychange` to visible; on `pagehide` it sends `navigator.sendBeacon('/api/presence/bye', …)`. A window is alive while it has an open stream or was seen in the last 180 s and did not say bye. The server stops 60 s after no window is alive. 180 s is well above Chrome's intensive throttling of hidden tabs (chained timers at most once a minute after 5 minutes hidden) and Safari/Firefox background timer clamping (≈1 s–1 min). Old clients (no presence) keep working through the stream count, as today.

## R9 — Too many connections (FR-006, FR-007)

**Finding**: the server is plain HTTP/1.1 on loopback; browsers allow 6 connections per host and port for the whole profile. A main window on the live table with a fight holds up to 3 streams (live, cockpit session, combat chat), the projector 1. Before this change a second master tab could add 3 more and exhaust the 6, so every later fetch in every window hung: the "everything breaks" of the report.

**Decision**: solved by R7 (waiting windows hold no stream): main window ≤ 3 + projector 1 = 4, leaving 2 for requests. No multiplexing of the streams now (YAGNI); a test asserts that a waiting window opens no `EventSource`.

**Alternatives rejected**: merging the three streams into one (larger change, not needed once only one window streams); HTTP/2 (needs TLS on loopback).

## R10 — Versions and delivery

The launcher half (R5, R6) ships with the framework and must work with the screen version currently pinned (it adds no server flag). The screen half (R1, R2, R4, R7, R8) ships as master screen 0.32.0. One commit: master screen minor bump to 0.32.0, pin in `yllir/master-screen.json`, framework minor bump (new launcher behaviour), news file `yllir/news/<version>.md`, `Refs #154`.

## R11 — Main window across browsers (replaces the Web Lock of R7, author review 2026-12-13)

**Finding**: a Web Lock is per browser profile, so Chrome and Safari open together gave two main windows; the author rejected this.

**Decision**: the server keeps `mainId` in the presence registry. `POST /api/presence { windowId, claim }` with `claim` = `auto` (become main if there is no main or the main is no longer alive), `take` (become main now: "Use it here", the launcher's `?main=1`, a reload of the main window flagged in sessionStorage) or `none` (projector; waiting windows asking only for news) answers `200 { mainId }`; a window is main when `mainId` equals its id. A bye from the main clears `mainId`. Every change of `mainId` is published on the live stream as event `window { mainId }`, so the former main learns at once that it was replaced; waiting windows (no stream) ask every 10 s. Requests are handled one at a time, so two simultaneous takes end with exactly one main. An older server without the route (404) makes the window main, as before this feature. The Web Lock is removed (one source of truth).

## R12 — Yllir's own Mac window (author decision 2026-12-13)

**Decision**: on macOS without a Chromium-family browser the launcher runs `osascript -l JavaScript <launcher>/mac-window.js <url>`: a JavaScript for Automation script that creates an NSWindow with a WKWebView (system WebKit, nothing to install). It handles: `window.open` (the projector pop-up and other pop-ups) as new windows; links to other origins and downloads (`Content-Disposition: attachment` or a type the view cannot show) open in the default browser; `<input type=file>` through an open panel; `alert`/`confirm` through native alerts; closing the last window quits. WKWebView supports EventSource, sessionStorage and `navigator.sendBeacon`.

**Known limits**: the Dock shows the script host's name and icon; Linux without a Chromium browser opens an ordinary window, accepted by the author (2026-12-13).
