---

description: "Tasks for the master screen surviving an update and working with several windows (issue #154)"
---

# Tasks: Master screen survives an update and works in several tabs

**Input**: `specs/005-master-screen-reload-multitab/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included (CLAUDE.md: `node --test` and the master screen tests must pass before the commit). Each test task is written before the code it covers and must fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`. `[P]` = different files, no dependency on an open task. Executors per CLAUDE.md: briefs to Haiku sub-agents; two parallel agents never write the same file. Every brief that writes UI loads the `frontend-design` and `dashboard-design:dashboard-design` skills.

## Path Conventions

- Launcher: `yllir/scripts/launcher/`
- Server: `master-screen/server/src/`; shared types: `master-screen/shared/src/types.ts`
- Client: `master-screen/client/src/` (app code under `app/`)

## Phase 1: Setup

- [X] T001 Confirm the baseline is green before any change: run the launcher tests (`find yllir/scripts/launcher -name '*.test.mjs' | xargs node --test`), the master screen server tests and the client specs; record failures that already exist (for example the flaky `live.service.dispatch.spec`, issue #150) in a comment on #154 so they are not blamed on this work

## Phase 2: Foundational (blocks every story)

Types and texts that several stories read. Fields per [data-model.md](data-model.md).

- [X] T002 [P] In `master-screen/shared/src/types.ts` add `screenOutdated: boolean` to `StatusResponse` (data-model.md `Status.screenOutdated`) and export `interface HelloEvent { serverTime: string; screenVersion: string; campaignSlug: string }` for the SSE `hello` payload (contracts/server-contract.md "SSE hello frame"); make every place that builds a `StatusResponse` compile (`master-screen/server/src/routes/status.ts`: `screenOutdated: false` for now; test fixtures that build one)
- [X] T003 [P] Create `master-screen/client/src/app/i18n/parts/window.en.ts` and `window.it.ts` (same shape as `update.en.ts` / `update.it.ts`) and register them in `master-screen/client/src/app/i18n/en.ts` and `it.ts` with these keys: `window.otherWindow` ("Yllir is open in another window." / "Yllir è aperto in un'altra finestra."), `window.otherClosed` ("The other window was closed." / "L'altra finestra è stata chiusa."), `window.useHere` ("Use it here" / "Usalo qui"), `window.updated` ("Yllir was updated." / "Yllir è stato aggiornato."), `window.reload` ("Reload" / "Ricarica"), `window.otherCampaign` ("This address now belongs to another campaign: open Yllir again from its icon." / "Questo indirizzo ora appartiene a un'altra campagna: riapri Yllir dalla sua icona."), `screen.outdated` ("An older version of the screen is running until the new one is available." / "È in uso una versione precedente dello schermo finché quella nuova non è disponibile.")

**Checkpoint**: server and client compile with the new fields; texts exist in both languages.

## Phase 3: User Story 1 - The open tab recovers after an update (P1) 🎯 MVP

**Goal**: never an empty page; a tab reloads into the new build by itself, or says what to do.

**Independent Test**: quickstart scenarios 5, 6 and 7.

### Tests (write first, must fail)

- [X] T004 [P] [US1] Server test in `master-screen/server/src/app.test.ts`: with a fake client folder holding `index.html` and `main-abc.js`, `GET /chunk-missing.js` → 404 (not HTML), `GET /main-abc.js` → 200, `GET /live` and `GET /doc/a/b` → `index.html` with `Cache-Control: no-cache` (contracts/server-contract.md "Static client")
- [X] T005 [P] [US1] Server test in `master-screen/server/src/routes/events.test.ts`: the `hello` frame carries `screenVersion` and `campaignSlug` besides `serverTime` (data-model.md `Window role.bootVersion`, `Window role.bootCampaign`)
- [X] T006 [P] [US1] Client spec in `master-screen/client/src/app/core/live.service.spec.ts` (new `describe`): first `hello` stores version and slug; a later `hello` with another `screenVersion` calls the injected reload function once; with a focused non-empty `textarea` it sets the `updateReady` signal instead of reloading; a later `hello` with another `campaignSlug` sets `otherCampaign` and does not reload; the same values do nothing
- [X] T007 [P] [US1] Client spec `master-screen/client/src/app/core/chunk-recovery.spec.ts`: a navigation error whose message matches a failed dynamic import reloads once and stores the guard in `sessionStorage`; a second failure within 30 s does not reload and shows the fallback; another error kind is ignored

### Implementation

- [X] T008 [US1] In `master-screen/server/src/app.ts` (static part, lines ~94-101): before the SPA fallback, answer 404 `text/plain` "Not found." for any non-`/api` path whose last segment has a file extension; send `index.html` with header `Cache-Control: no-cache` (research.md R1)
- [X] T009 [US1] In `master-screen/server/src/routes/events.ts` send `{ serverTime, screenVersion, campaignSlug }` in `hello`, typed as `HelloEvent`; read the version with `readScreenVersion()` and the slug from `readCampaignSummary(ctx)` (`master-screen/server/src/campaign.ts`) once per server start, cached; document the payload in `master-screen/API.md` (SSE events section)
- [X] T010 [US1] In `master-screen/client/src/app/core/live.service.ts`: parse `hello` as `HelloEvent`; keep the first values; on a later `hello` apply the rules of T006 (research.md R2); expose signals `updateReady` and `otherCampaign`; make the reload function injectable (default `() => location.reload()`) for tests; "typing" = `document.activeElement` is an `input`, `textarea` or contenteditable with non-empty value/text
- [X] T011 [US1] Create `master-screen/client/src/app/core/chunk-recovery.ts` (function `installChunkRecovery(router)` subscribing to `NavigationError`; match `/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/`; guard key `yllir.chunkReload` with a timestamp, 30 s) and call it from `master-screen/client/src/app/app.config.ts` through `provideAppInitializer` (research.md R1)
- [X] T012 [US1] In `master-screen/client/src/index.html` put inside `<app-root>` a centred plain message (inline style, theme-neutral) with two hidden variants, Italian ("Lo schermo non è riuscito ad aprirsi. Chiudi questa finestra e riapri Yllir dalla sua icona.") and English ("The screen could not open. Close this window and open Yllir again from its icon."), chosen by an inline script from `navigator.language` (`it*` → Italian, else English); the same script, if `<app-root>` still has the fallback after 15 s, makes it visible (it is hidden for the first 15 s so a normal start never flashes it); chunk-recovery's second failure (T011) shows it by setting `document.body.dataset.fallback = '1'` (research.md R1)
- [X] T013 [US1] In `master-screen/client/src/app/shell/shell.html` / `shell.ts` show, from `LiveService`: a banner with `window.updated` and a `window.reload` button while `updateReady` is true; a full-page message `window.otherCampaign` while `otherCampaign` is true; add cases to `master-screen/client/src/app/shell/shell.spec.ts` (load `frontend-design` and `dashboard-design:dashboard-design`; follow the shell's existing banner style, e.g. the update notice)

**Checkpoint**: an old tab can never stay blank; a new build reloads it.

## Phase 4: User Story 2 - One main window, the projector, and no freeze (P1)

**Goal**: one main window per campaign; waiting windows hold no stream; the server stops only when no window is open.

**Independent Test**: quickstart scenarios 2, 3 and 4.

### Tests (write first, must fail)

- [X] T014 [P] [US2] Server test `master-screen/server/src/presence.test.ts`: `beat(id)` marks alive; alive expires 180 s after the last beat (fake clock); `bye(id)` removes it; `isAlive(streamCount)` is true with a stream and no beat (data-model.md `Presence.windowId`, `Presence.alive`)
- [X] T015 [P] [US2] Server test `master-screen/server/src/routes/presence.test.ts`: `POST /api/presence` with `{windowId}` → 204; missing or >64-char id → 400; `POST /api/presence/bye` accepts `text/plain` and `application/json` bodies → 204, unknown id → 204 (contracts/server-contract.md "POST /api/presence", "POST /api/presence/bye")
- [X] T016 [P] [US2] Client spec `master-screen/client/src/app/core/window-role.service.spec.ts` with a fake `navigator.locks`: lock free → `main`; held → `waiting` (`other-window`); `?main=1` → requests with `steal: true`, becomes `main` and removes the parameter with `history.replaceState`; stolen lock (held promise rejects `AbortError`) → `waiting`; queued request granted while waiting → reason `other-closed`, lock released at once, role still `waiting`; `useHere()` steals → `main`; route `/projector` → `projector`, no lock call; presence is posted at start, every 30 s and on becoming visible, and `sendBeacon('/api/presence/bye')` on `pagehide` (data-model.md `Window role.role`, `Window role.waitingReason`, `Window role.windowId`)
- [X] T017 [P] [US2] Client spec additions: in `master-screen/client/src/app/core/live.service.spec.ts`, `master-screen/client/src/app/cockpit/cockpit.service.spec.ts` (create if missing) and `master-screen/client/src/app/cockpit/combat/combat-chat.service.spec.ts` (create if missing): no `EventSource` is created while the role is `waiting`; streams open when it turns `main` and close when it turns `waiting`

### Implementation

- [X] T018 [P] [US2] Create `master-screen/server/src/presence.ts`: class `Presence` with `beat(id)`, `bye(id)`, `isAlive(streamCount, now?)`, injectable clock, 180 s window (research.md R8); attach one instance to the context in `master-screen/server/src/context.ts`
- [X] T019 [US2] Create `master-screen/server/src/routes/presence.ts` (`registerPresenceRoutes(api, ctx)`; `bye` parses a `text/plain` body as JSON) and register it in `master-screen/server/src/app.ts` next to the status routes; document both routes in `master-screen/API.md`
- [X] T020 [US2] In `master-screen/server/src/index.ts` (`--exit-when-closed` block): replace the stream-count-only rule with `ctx.presence.isAlive(ctx.bus.clientCount())`, checked on client changes, on every beat/bye, and by a 15 s interval (unref'd); stop 60 s after not alive, cancel when alive again; add a case in `master-screen/server/src/cli.test.ts` or a unit test of the extracted decision function (contracts/server-contract.md "Shutdown")
- [X] T021 [US2] Create `master-screen/client/src/app/core/window-role.service.ts` per T016 and data-model.md "Window role" transitions: signals `role` and `waitingReason`; lock name `yllir-main:<campaignSlug>` (slug from `StatusService`); method `useHere()`; presence posting through `ApiService`; when `navigator.locks` is missing, always `main`
- [X] T022 [US2] Gate the streams on `WindowRoleService.role() === 'main'` with an `effect`: `master-screen/client/src/app/core/live.service.ts` (connect/close), `master-screen/client/src/app/cockpit/cockpit.service.ts`, `master-screen/client/src/app/cockpit/combat/combat-chat.service.ts`; the hidden-tab logic stays as it is; on turning main again they refetch as on a reconnect (research.md R7, R9)
- [X] T023 [US2] In `master-screen/client/src/app/shell/shell.html` / `shell.ts`: while `role() === 'waiting'` show a full-page overlay above the page (page kept mounted underneath, so typed text stays) with `window.otherWindow` or `window.otherClosed` and the `window.useHere` button calling `useHere()`; never on the projector route; add cases to `master-screen/client/src/app/shell/shell.spec.ts` (load `frontend-design` and `dashboard-design:dashboard-design`)

**Checkpoint**: a second tab waits; the main window and the projector never freeze; a minimised browser keeps the server running.

## Phase 5: User Story 3 - The screen version matches the assistant (P2)

**Goal**: an older screen is never run silently.

**Independent Test**: quickstart scenario 8.

### Tests (write first, must fail)

- [X] T024 [P] [US3] Server test in `master-screen/server/src/campaign.test.ts` (create if missing): `isScreenOutdated(running, pinned)` → true for `0.31.2` vs `0.32.0`, false for equal, lower, `unknown` or missing pin; `readScreenPin(frameworkRoot)` reads `version` from `<frameworkRoot>/master-screen.json` and returns null when missing or malformed (data-model.md `Status.screenOutdated`)

### Implementation

- [X] T025 [US3] Add `readScreenPin` and `isScreenOutdated` (numeric semver compare, no dependency) to `master-screen/server/src/campaign.ts`; set `screenOutdated` in `buildStatus` of `master-screen/server/src/routes/status.ts`; document the field in `master-screen/API.md` (research.md R4)
- [X] T026 [US3] In `master-screen/client/src/app/shell/shell.html` / `shell.ts` show a quiet, non-dismissable line `screen.outdated` while `status().screenOutdated` is true; add a case to `master-screen/client/src/app/shell/shell.spec.ts` (load `frontend-design` and `dashboard-design:dashboard-design`); runs after T023 (same files)

**Checkpoint**: the fallback screen tells the master.

## Phase 6: User Story 4 - The screen opens in its own minimal window (P2)

**Goal**: the launcher opens a Chromium app window, takes over as main window, keeps the same address.

**Independent Test**: quickstart scenarios 1 and 9.

### Tests (write first, must fail)

- [X] T027 [P] [US4] Launcher tests in `yllir/scripts/launcher/launch-lib.test.mjs`: `browserCommand(url, platform, { exists, which, env })` returns `{ cmd: '<chrome exe>', args: ['--app=<url>'] }` when the injected `exists` finds Chrome on darwin (and the order Chrome, Edge, Brave, Chromium; `/Applications` before `~/Applications`), `msedge.exe` first on win32, the first of the PATH names on linux, and today's command when nothing is found; `readLastPort`/`writeLastPort` round-trip, malformed or missing file → null; `isPortFree(port)` true for a free port and false for a port held by a test server (contracts/launcher-contract.md, data-model.md `Last port`)
- [X] T028 [P] [US4] Launcher tests in `yllir/scripts/launcher/launch.test.mjs`: the server is spawned without `--open`; with a free saved port it gets `--port <n>`; a start that fails before READY with `--port` is retried once without it; after READY `last-port` is written and the opened URL ends with `/?main=1`; with a live server of the same version only `<url>/?main=1` is opened (contracts/launcher-contract.md)

### Implementation

- [X] T029 [US4] In `yllir/scripts/launcher/launch-lib.mjs`: extend `browserCommand(url, platform = process.platform, probe = defaultProbe)` per contracts/launcher-contract.md (probe = `{ exists(path), which(name), env }`, injectable for tests; macOS paths `<root>/<App>.app/Contents/MacOS/<App>` for `Google Chrome`, `Microsoft Edge`, `Brave Browser`, `Chromium` under `/Applications` then `~/Applications`; Windows `msedge.exe` under `%ProgramFiles(x86)%\Microsoft\Edge\Application`, `%ProgramFiles%\Microsoft\Edge\Application`, then `chrome.exe` under `%ProgramFiles%\Google\Chrome\Application`, `%ProgramFiles(x86)%\…`, `%LocalAppData%\Google\Chrome\Application`); add `lastPortFile(campaign)`, `readLastPort`, `writeLastPort`, `isPortFree(port)` (listen on 127.0.0.1, close) (research.md R5, R6)
- [X] T030 [US4] In `yllir/scripts/launcher/launch.mjs`: drop `--open` from the server arguments; add `--port <n>` when `readLastPort` gives a port and `isPortFree` says yes; if that start exits before READY, run once more without `--port`; after READY write `last-port` and open `<url>/?main=1` with `browserCommand`; for an already-running server of the same version open `<url>/?main=1` (contracts/launcher-contract.md); never pass any other new flag (research.md R3)
- [X] T031 [US4] Check the generated launchers still work: `yllir/scripts/launcher/start.sh`, `start.ps1` and `write-shortcut.mjs` need no change (they call `launch.mjs`); run `start.test.mjs` and `windows-scripts.test.mjs`

**Checkpoint**: the screen opens as its own window and takes over as main window.

## Phase 7: Polish & Cross-Cutting

- [X] T032 Run the full suites: `find yllir/scripts/launcher -name '*.test.mjs' | xargs node --test`, master screen server tests, client specs; build the master screen (`master-screen/scripts`); all green or report the failure without committing
- [X] T033 (accepted by the author, 2026-12-13) (partial, 2026-12-13: scenarios 2, 3, 5, 6, 7 checked headless; 1, 4, 8, 9 still to run on a real desktop) Run quickstart.md scenarios 1-9 manually against a scratch copy of a testbench campaign (update.yaml migrations marked complete) and note the result of each in a comment on #154
- [X] T034 Versions in one commit (read `plugin.json` from HEAD first, parallel sessions commit too): `master-screen/VERSION` → `0.32.0`; `yllir/master-screen.json` version `0.32.0` and its release URL; `yllir/.claude-plugin/plugin.json` minor bump; news file `yllir/news/<framework version>.md` in the format of the existing files (what changes for the master: the screen opens in its own window, a second window offers "use it here", the screen no longer stops when minimised, reloads by itself after an update, a notice when an older screen runs; no decision needed; documents untouched)
- [X] T035 Commit only the files of this task (never `git add -A`), message `Master screen: own window, one main window, reload after update, no stop when minimised; version <X.Y.Z> (master screen 0.32.0)` with `Refs #154` and the attribution line; mark this tasks.md; comment on #154 with what was done (close only when acceptance is met, on the author's push)

## Phase 8: Author review 2026-12-13 (FR-010a Mac window, FR-010b main window across browsers)

- [X] T036 [P] [US2] Server: main window in the presence registry (`master-screen/server/src/presence.ts`, `routes/presence.ts`, tests), SSE event `window { mainId }` in `master-screen/shared/src/types.ts`, contract in `master-screen/API.md` (research.md R11)
- [X] T037 [US2] Client: `master-screen/client/src/app/core/window-role.service.ts` uses the server's `mainId` instead of the Web Lock; `core/live.service.ts` forwards the `window` event; specs (research.md R11); after T036
- [X] T038 [P] [US4] Launcher: `yllir/scripts/launcher/mac-window.js` (JXA WebKit window) and the macOS fallback in `browserCommand` of `yllir/scripts/launcher/launch-lib.mjs`, tests (research.md R12)
- [X] T039 (accepted by the author, 2026-12-13) (partial, 2026-12-13: two browsers give one main, checked with Chrome + WebKit; the Mac window opened and became main; projector pop-up and a download inside the Mac window not yet checked) Check: two browsers at once give one main (headless Chrome + WebKit); the Mac window opens the screen, the projector pop-up and a download; versions, news, commit `Refs #154`

## Dependencies & Execution Order

### Phase Dependencies

- Setup (T001) → Foundational (T002, T003) → stories.
- US1 and US4 are independent of each other; US2 needs `live.service.ts` from US1 (T010 before T022) and the shell from US1 (T013 before T023); US3's shell task T026 runs after T023.
- Polish after every story.

### User Story Dependencies

- **US1 (P1)**: after Foundational. MVP.
- **US2 (P1)**: after US1 (shared files `live.service.ts`, `shell.*`, `app.ts`).
- **US3 (P2)**: server part (T024, T025) any time after Foundational; client part T026 after T023.
- **US4 (P2)**: launcher only; any time after Setup. Its `?main=1` takes effect once US2 is in.

### Within Each User Story

Tests first and failing → server → client → shell.

### Parallel Opportunities

- T002 ‖ T003.
- T004 ‖ T005 ‖ T006 ‖ T007 ‖ T014 ‖ T015 ‖ T016 ‖ T024 ‖ T027 ‖ T028 (all different files).
- Whole US4 (launcher files) in parallel with US1/US2 (master screen files).
- T018 ‖ T008 (different server files).
- Not parallel: T019 after T008 (both touch `app.ts`); T009, T019 and T025 one after another (all touch `master-screen/API.md`); T013 → T023 → T026 (all touch `shell.*`); T010 → T022 (`live.service.ts`).

## Parallel Example: User Story 1

```text
Agent A (haiku): T004 + T008 (master-screen/server/src/app.ts, app.test.ts)
Agent B (haiku): T005 + T009 (master-screen/server/src/routes/events.ts, events.test.ts, API.md)
Agent C (haiku): T007 + T011 + T012 (client chunk-recovery, app.config.ts, index.html)
Agent D (haiku): T027-T030 (launcher, US4) in parallel
then T006 + T010 (live.service.ts), then T013 (shell)
```

## Implementation Strategy

### MVP First (User Story 1 Only)

US1 alone removes the blank page and reloads after an update. Validate with quickstart 5-7.

### Incremental Delivery

US1 → US2 (the multi-tab freeze and the stop when minimised) → US3 → US4. All ship in one release (master screen 0.32.0), one commit per CLAUDE.md.

## Notes

- `?main=1` and the presence routes are additive: an older client ignores them, an older server answers 404 to presence (the client ignores presence errors).
- The launcher never passes a new server flag (research.md R3).
- Known limits are recorded in research.md (R4, R5, R7) and go in the final comment on #154.

## Phase 9: Convergence

- [X] T040 When the live stream of an open page stays down for 60 s and no update was started from the screen (an update or restart from the terminal), replace the generic offline line with a plain message that the screen did not come back and how to open it again (`window.notBack` it/en), in `master-screen/client/src/app/shell/shell.ts`, `shell.html`, `master-screen/client/src/app/i18n/parts/window.{it,en}.ts`, with shell spec cases, per FR-005 (partial)
- [X] T041 Bring the design artifacts in line with what was built after the author review: `specs/005-master-screen-reload-multitab/data-model.md` (server-decided main window with claim auto/take/none, 90 s main staleness, no Web Lock), `contracts/server-contract.md` (`POST /presence` answers `200 { mainId }`, SSE `window`), `contracts/client-contract.md` (boot fallback in `public/boot.js`, not an inline script) and `contracts/launcher-contract.md` (macOS fallback `osascript -l JavaScript mac-window.js`), per plan: research R11/R12 (contradicts)
