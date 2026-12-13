# Contract: master screen server (additions)

All additions are backwards compatible: older clients ignore new fields, older servers never receive a new flag.

## SSE `hello` frame (GET /api/events)

```json
{ "serverTime": "2026-12-13T10:00:00.000Z", "screenVersion": "0.32.0", "campaignSlug": "my-campaign" }
```

## SSE `window` event (GET /api/events)

```json
{ "mainId": "<uuid> or null" }
```

Published on every change of the main window (claim, bye of the main, or main gone after 90 s without a beat). The client that receives it compares `mainId` with its own id (data-model, R11).

## GET /api/status

Adds `screenOutdated: boolean` (see data-model).

## POST /api/presence

Body `{ "windowId": "<uuid>", "claim"?: "auto" | "take" | "none" }`:

- `windowId`: string, 1..64 chars. Invalid = `400`.
- `claim`: missing = `auto`. Any other value = `400`.
- `auto`: becomes main when there is no main (or the main has had no beat for 90 s). `take`: becomes main now. `none`: beat only.

Answers `200 { "mainId": "<uuid> or null" }` (the main after the claim). Requests are handled one at a time, so two simultaneous `take` claims end with exactly one main. Same security rules as the other `/api` routes (same origin, loopback).

## POST /api/presence/bye

Body `{ "windowId": "<uuid>" }`. Removes the window; when it was the main, the main is cleared (`mainId` null, `window` event published). Sent by the client with `fetch(..., { keepalive: true })`; `navigator.sendBeacon` only as fallback. Both `text/plain` and `application/json` bodies are accepted. Answers `204`. Unknown id = `204`.

## Static client

- A path with a file extension that is not a file of the client build: `404` text, never `index.html`.
- `index.html` (any extension-less non-`/api` path): `Cache-Control: no-cache`.

## Shutdown with `--exit-when-closed`

Stops 60 s after no window is alive (no SSE stream and no presence within 180 s). Unchanged without the flag.
