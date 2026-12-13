# Implementation Plan: Master screen survives an update and works in several tabs

**Branch**: `main` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/005-master-screen-reload-multitab/spec.md` (issue StefanoVe/yllir#154)

## Summary

The blank page comes from the server answering `index.html` for missing hashed chunks, so an old page loading a chunk of a build that is gone fails silently; nothing reloads the page after an update restart. "Several tabs break everything" comes from every master tab holding up to three long-lived streams on an HTTP/1.1 loopback server (6 connections per address), and the server stops one minute after the last stream closes, which hidden tabs do.

Approach: the server 404s missing assets, sends `index.html` uncached, and adds the screen version and campaign to the stream's `hello`; the client reloads on a build change, recovers from a failed chunk once, and shows a plain message instead of an empty page. One main window per campaign through a browser Web Lock; other windows wait with "Use it here" and hold no stream. Presence pings replace the stream count for the auto-stop. The server flags an older-than-pinned screen in `/api/status` and the client shows a notice. The launcher becomes the only opener, opens a Chromium app window (`--app=`) when one is installed, and keeps the same port across restarts. No new server flag is ever passed, so an older saved screen still starts.

## Technical Context

**Language/Version**: Node.js ESM (`.mjs`) for the launcher; TypeScript for the master screen (server Express on Node 24, client Angular standalone + signals)

**Primary Dependencies**: none new (Web Locks API and `navigator.sendBeacon` are browser built-ins)

**Storage**: `<campaign>/.campaign/state/master-screen/last-port` (one number, launcher-owned); everything else in memory

**Testing**: `node --test` for the launcher scripts (`find … | xargs node --test`); master screen server tests and client specs (headless)

**Target Platform**: macOS, Windows, Linux desktop; Chrome/Edge/Brave/Chromium for the app window, any modern browser otherwise

**Project Type**: framework launcher scripts plus local web app (server, client, shared types)

**Performance Goals**: main window and projector responsive with 2 extra waiting tabs (SC-002, SC-003); build change detected on the first reconnect

**Constraints**: no new server CLI flag (old saved screens parse strictly); messages in the campaign language through i18n (it, en), plain words; master-only block never reaches the projector (unchanged)

**Scale/Scope**: 1 launcher module set, ~4 server files, ~8 client files, 2 i18n parts, API.md

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template: no gates. The repo rules in `CLAUDE.md` apply and pass: single source of truth (the launcher is the only opener; the pin in `yllir/master-screen.json` is the only expected version), deterministic code does the mechanics, tests next to touched scripts, master screen version bump with pin, framework bump, news file; executors are Haiku sub-agents, frontend briefs load `frontend-design` and `dashboard-design:dashboard-design`. Re-checked after design: no violation.

## Project Structure

### Documentation (this feature)

```text
specs/005-master-screen-reload-multitab/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── server-contract.md
│   ├── launcher-contract.md
│   └── client-contract.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
yllir/scripts/launcher/launch-lib.mjs (+ test)          # browserCommand: app window lookup; last-port read/write; port free check
yllir/scripts/launcher/launch.mjs (+ test)              # no --open; open <url>/?main=1 after READY; --port reuse and retry
master-screen/server/src/app.ts (+ app.test.ts)         # 404 for missing assets; index.html no-cache
master-screen/server/src/routes/events.ts (+ test)      # hello carries screenVersion, campaignSlug
master-screen/server/src/routes/status.ts               # screenOutdated
master-screen/server/src/campaign.ts                    # readScreenPin(frameworkRoot), semver compare
master-screen/server/src/presence.ts (new, + test)      # presence registry, alive check
master-screen/server/src/routes/presence.ts (new, + test) # POST /presence, /presence/bye
master-screen/server/src/index.ts (+ cli.test.ts)       # exit-when-closed uses presence + streams
master-screen/shared/src/types.ts                       # StatusResponse.screenOutdated, hello payload
master-screen/client/src/index.html                     # fallback message + 15 s watchdog
master-screen/client/src/app/app.config.ts              # chunk load failure → reload once
master-screen/client/src/app/core/window-role.service.ts (new, + spec) # Web Lock roles, presence pings
master-screen/client/src/app/core/live.service.ts (+ specs)     # start only in main; hello compare → reload/banner
master-screen/client/src/app/cockpit/cockpit.service.ts         # stream only in main
master-screen/client/src/app/cockpit/combat/combat-chat.service.ts # stream only in main
master-screen/client/src/app/shell/* (+ spec)            # waiting overlay, reload banner, outdated line
master-screen/client/src/app/i18n/parts/window.{it,en}.ts (new) # texts
master-screen/API.md                                     # contracts
master-screen/VERSION, yllir/master-screen.json, yllir/.claude-plugin/plugin.json, yllir/news/<v>.md
```

**Structure Decision**: the launcher owns opening and the port; the server owns asset serving, build identity, presence and the outdated flag; the client owns the window role and recovery. No shared code between launcher and server.

## Delivery slices (for /speckit-tasks)

Parallel executors never share a file:

1. **Launcher** (`yllir/scripts/launcher/*`): R5, R6. Works with the currently pinned screen.
2. **Server assets + identity** (`app.ts`, `events.ts`, `status.ts`, `campaign.ts`, `shared/types.ts`): R1 server part, R2, R4.
3. **Server presence** (`presence.ts`, `routes/presence.ts`, `index.ts`, route registration): R8.
4. **Client recovery** (`index.html`, `app.config.ts`, `live.service.ts` hello compare): R1 client part, R2.
5. **Client window role** (`window-role.service.ts`, gating in `live`/`cockpit`/`combat-chat` services, shell overlay, i18n): R7, R8 client part, R4 notice. Depends on 4 for `live.service.ts` — run after it.
6. **Docs, versions, news**: `API.md`, `VERSION` 0.32.0, pin, framework minor bump, news file, issue comment; one commit `Refs #154`.

## Phase 0 and 1

See [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md).

## Complexity Tracking

No violations to justify.
