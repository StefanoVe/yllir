# Contract: master screen server (additions)

All additions are backwards compatible: older clients ignore new fields, older servers never receive a new flag.

## SSE `hello` frame (GET /api/events)

```json
{ "serverTime": "2026-12-13T10:00:00.000Z", "screenVersion": "0.32.0", "campaignSlug": "my-campaign" }
```

## GET /api/status

Adds `screenOutdated: boolean` (see data-model).

## POST /api/presence

Body `{ "windowId": "<uuid>" }` (string, 1..64 chars). Answers `204`. Invalid body = `400`. Same security rules as the other `/api` routes (same origin, loopback).

## POST /api/presence/bye

Same body; sent with `navigator.sendBeacon` (content type `text/plain` or `application/json`, both accepted). Answers `204`. Unknown id = `204`.

## Static client

- A path with a file extension that is not a file of the client build: `404` text, never `index.html`.
- `index.html` (any extension-less non-`/api` path): `Cache-Control: no-cache`.

## Shutdown with `--exit-when-closed`

Stops 60 s after no window is alive (no SSE stream and no presence within 180 s). Unchanged without the flag.
