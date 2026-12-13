# Data model: Master screen survives an update and works in several tabs

No campaign content changes and no migration. Only runtime state and one small state file.

## Window role (client, per browser window)

| Field | Values | Notes |
|---|---|---|
| `windowId` | random UUID | created at page load, kept in memory only |
| `role` | `pending` \| `projector` \| `main` \| `waiting` | `projector` for the `/projector` route, fixed; `pending` until the first presence answer; `main` when the server's `mainId` equals `windowId` (R11) |
| `waitingReason` | `other-window` \| `other-closed` | text of the waiting overlay |
| `bootVersion` | screen version string | from the first SSE `hello`; compared on every reconnect (R2) |
| `bootCampaign` | campaign slug | from the first SSE `hello` |

Transitions:

```text
load ── ?main=1 or sessionStorage flag yllir.mainWindow set ──▶ POST claim take
load ── otherwise ───────────────────────────────────────────▶ POST claim auto

answer mainId = own id   ──▶ main      (flag set)
answer mainId = other id ──▶ waiting(other-window)   (flag cleared)
answer mainId = null     ──▶ waiting(other-closed)  (flag cleared)

waiting ── "Use it here" (claim take) ──▶ main
main ──── window event with another id ──▶ waiting(other-window)
waiting ── every 10 s (claim none) ──▶ learns mainId; other-closed when it becomes null
main ──── every 30 s (claim auto) ──▶ stays main while the server names it

reload after a new build ── flag removed first ──▶ reloads with claim auto (not take)
```

The main window opens SSE streams (`/api/events`, cockpit session, combat chat); waiting windows open none. `projector` keeps its own projector stream. Every role sends presence.

## Presence (server, in memory)

| Field | Notes |
|---|---|
| `windowId → lastSeen` | updated by `POST /api/presence`; removed by `POST /api/presence/bye`; a window with no beat for 180 s is dropped |
| `mainId` | id of the main window, or null. Set by a `take` claim, or by an `auto` claim while there is none. Cleared by a bye from the main, or when the main has no beat for 90 s (`MAIN_FRESH_MS`). The 90 s drop is checked on each claim and read, so it is published at the next one (waiting windows beat every 10 s) |
| alive | open SSE stream count > 0, or any `lastSeen` within 180 s |

`MAIN_FRESH_MS` (90 s) applies only to the main role. The 180 s window still decides the exit (auto-stop).

The exit timer (60 s, only with `--exit-when-closed`) starts when nothing is alive and is cancelled when anything becomes alive again.

## Status (server → client)

`StatusResponse.screenOutdated: boolean` — true when the semver in `<framework>/master-screen.json` is higher than the running screen's `VERSION`; false when equal, lower or unreadable.

## Last port (launcher, file)

`<campaign>/.campaign/state/master-screen/last-port` — one decimal port number and a newline, written by the launcher after the server's READY line. Malformed or missing = ignored. Under `.campaign/state/` (operational state, not canon, not committed by the screen).
