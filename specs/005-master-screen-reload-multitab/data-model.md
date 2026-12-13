# Data model: Master screen survives an update and works in several tabs

No campaign content changes and no migration. Only runtime state and one small state file.

## Window role (client, per browser window)

| Field | Values | Notes |
|---|---|---|
| `windowId` | random UUID | created at page load, kept in memory only |
| `role` | `projector` \| `main` \| `waiting` | `projector` for the `/projector` route, fixed; the others from the Web Lock `yllir-main:<campaignSlug>` (research R7) |
| `waitingReason` | `other-window` \| `other-closed` | text of the waiting overlay |
| `bootVersion` | screen version string | from the first SSE `hello`; compared on every reconnect (R2) |
| `bootCampaign` | campaign slug | from the first SSE `hello` |

Transitions:

```text
load (no ?main=1) ── lock free ──▶ main
load (no ?main=1) ── lock held ──▶ waiting(other-window)
load (?main=1) ───── steal ──────▶ main            (former main ▶ waiting(other-window))
waiting ── "Use it here" (steal) ─▶ main            (former main ▶ waiting(other-window))
waiting ── queued request granted ─▶ waiting(other-closed)  (lock released immediately; still needs a click)
main ──── lock stolen (AbortError) ▶ waiting(other-window): streams closed, page kept under the overlay
```

Only `main` opens SSE streams (`/api/events`, cockpit session, combat chat). `projector` keeps its own projector stream. Every role sends presence.

## Presence (server, in memory)

| Field | Notes |
|---|---|
| `windowId → lastSeen` | updated by `POST /api/presence`; removed by `POST /api/presence/bye` |
| alive | open SSE stream count > 0, or any `lastSeen` within 180 s |

The exit timer (60 s, only with `--exit-when-closed`) starts when nothing is alive and is cancelled when anything becomes alive again.

## Status (server → client)

`StatusResponse.screenOutdated: boolean` — true when the semver in `<framework>/master-screen.json` is higher than the running screen's `VERSION`; false when equal, lower or unreadable.

## Last port (launcher, file)

`<campaign>/.campaign/state/master-screen/last-port` — one decimal port number and a newline, written by the launcher after the server's READY line. Malformed or missing = ignored. Under `.campaign/state/` (operational state, not canon, not committed by the screen).
