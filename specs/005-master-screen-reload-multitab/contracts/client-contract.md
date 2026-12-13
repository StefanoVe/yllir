# Contract: master screen client (behaviour)

- Boot fallback: `index.html` holds a plain fallback message in `<app-root>` (it/en, en default). The boot logic is in `public/boot.js`, loaded by `index.html` (the CSP forbids inline scripts): it sets the boot language from `navigator.language` on `<html>`, and after 15 s shows the fallback if the app has not replaced it.
- Failed lazy chunk: reload once (sessionStorage guard, 30 s); second failure shows the fallback message.
- Window role per data-model. The main window is decided by the server (`mainId` from `POST /api/presence`), not a browser lock.
- A `window { mainId }` event on the live stream is applied at once: a main that receives another id becomes waiting (`other-window`) and closes its streams; a waiting window that receives its own id becomes main.
- Waiting windows show the overlay with "Use it here" (claim `take`). Overlay texts in the campaign language through i18n (`window.*` keys, it and en).
- Only the main window opens `/api/events`, the cockpit session stream and the combat chat stream; waiting windows open none.
- Presence: every window sends a beat at load and on becoming visible. Main and projector beat every 30 s (`auto` for main, `none` for projector); waiting and pending windows beat every 10 s with `none`.
- Bye: on `pagehide` and `beforeunload` (once per page), sent with `fetch(..., { keepalive: true })`; `navigator.sendBeacon` only when fetch is missing or throws synchronously.
- Reload banner: on a `hello` with a newer `screenVersion` the page reloads at once, or, when the master is typing, shows the update line with the reload button (`window.updated`, `window.reload`). The automatic reload removes the sessionStorage flag first.
- Other campaign: a `hello` with another `campaignSlug` closes the stream, does not reload, and shows the overlay `window.otherCampaign` ("open Yllir again from its icon").
- "Screen did not come back" (`window.notBack`, it/en): after 60 s without the live connection, main window only, and only when no restart was started from the screen.
- `screenOutdated` true → a quiet shell line `screen.outdated` (it and en).
- `?main=1` is removed from the address after the role is decided.
