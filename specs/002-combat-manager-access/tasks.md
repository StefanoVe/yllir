---
description: "Task list for Combat Manager Access, Creature Cards and Projector Map"
---

# Tasks: Combat Manager Access, Creature Cards and Projector Map

**Input**: Design documents from `specs/002-combat-manager-access/`.

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/ui-contract.md](contracts/ui-contract.md), [quickstart.md](quickstart.md).

**Issue**: StefanoVe/yllir#149. Commits carry `Refs #149`. `Fixes #149` is used only when the acceptance of the issue is met.

**Tests**: the plan and the quickstart ask for unit specs. Each implementation task updates the `*.spec.ts` next to the file it changes, so the files stay disjoint between tasks.

**Executors**: Haiku sub-agents (CLAUDE.md). Tasks marked [P] write disjoint files. Every task that writes UI (html or css) must first load the `frontend-design` and `dashboard-design:dashboard-design` skills.

**Paths**: all source paths are under `master-screen/client/src/app/`, abbreviated `app/`. The unit test command is `cd master-screen/client && npm run test:unit`.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup (shared labels and icon)

- [X] T001 [P] Add the new combat labels in `app/i18n/parts/combat.en.ts` and `app/i18n/parts/combat.it.ts`. The keys are `combat.minimize`, `combat.dock.restore`, `combat.dock.label` (params `n` = round, `name`), `combat.inspect.title` (param `name`), `combat.inspect.close` and `combat.inspect.open` (param `name`). Use the English and Italian wording style of the existing keys in the same files. Contract: [contracts/ui-contract.md](contracts/ui-contract.md).
- [X] T002 [P] Add `projector.more` (param `n`, e.g. "+{n} more" / "+{n} altri") next to `projector.round` in `app/i18n/en.ts` and `app/i18n/it.ts`.
- [X] T003 [P] Register a `minimize` icon (lucide `Minimize2`) in `app/cockpit/support/icon.ts`, following the existing import and map pattern (see `minus: Minus`).

---

## Phase 2: Foundational (blocks US1 and US3)

- [X] T004 Rework `app/cockpit/combat/combat-overlay.service.ts` into the display-state machine of [data-model.md](data-model.md) `CombatDisplayState.state`, `CombatDisplayState.open` and `CombatDisplayState.clicked`, with the full transitions table of that section.
  - Add the public methods `restore()`, `minimize()` and `close()`. `openFor(card)` now calls `restore()`.
  - `restore()` pushes the `combat` id on `OverlayService`. `minimize()` and `close()` remove it.
  - `sync()` follows research R2:
    - a new fight while minimized stays minimized;
    - a fight that ends closes the view from any state;
    - a session switch closes the view;
    - the first sync after a reload stays closed.
  - Write `app/cockpit/combat/combat-overlay.service.spec.ts` (create it if it is missing) with one test per row of the transitions table.

**Checkpoint**: the existing callers of `svc.open()` still compile and the unit tests pass.

---

## Phase 3: User Story 1 — Return to the fight after a reload (P1) 🎯 MVP

**Goal**: the board "Combat" button opens the current combat overlay; the old table panel is gone (FR-001, FR-002).

**Independent test**: quickstart manual check 1. Start a fight, reload, press "Combat": the overlay opens on the same round, turn, HP and conditions.

- [X] T005 [US1] In `app/cockpit/board/board.ts` and `app/cockpit/board/board.html`:
  - The "Combat" pill calls `inject(CombatOverlayService).restore()`. Remove `[class.on]` and `[attr.aria-pressed]` from it.
  - Remove `'combat'` from the `Panel` type, the `combatWasActive`/`combatSessionId` fields and the effect that auto-opens the panel (research R1).
  - Remove the `<cockpit-combat>` usage and the `CombatView` import.
- [X] T006 [US1] Delete `app/cockpit/board/combat.ts`, `app/cockpit/board/combat.html` and `app/cockpit/board/combat.css`. Remove any `@import` or reference to `combat.css` in `app/cockpit/board/board.css`. Run `grep -rn "board/combat\|cockpit-combat\b\|CombatView" master-screen/client/src` and expect no matches.
- [X] T007 [US1] Remove the `liveAgent.combat.*` keys that are no longer referenced from `app/i18n/en.ts` and `app/i18n/it.ts`. Before removing each key, check with `grep -rn "<key>" master-screen/client/src --include=*.ts --include=*.html`. Keep `liveAgent.combat.title`, which the pill uses.

**Checkpoint**: US1 works on its own (unit tests pass, plus quickstart check 1).

---

## Phase 4: User Story 2 — Stats of any creature at any time (P1)

**Goal**: one deliberate action opens any combatant's card next to the turn card, with mouse, touch and keyboard (FR-003 to FR-007, FR-014).

**Independent test**: quickstart manual check 2.

- [X] T008 [P] [US2] In `app/cockpit/combat/combat-hud.service.ts`, add the selection state of [data-model.md](data-model.md) `Inspect selection.inspectId`.
  - Add `inspect(id)`, which toggles the selection, and `clearInspect()`.
  - On medium screens (900–1199 px, i.e. `!narrow() && !wide()`), setting `inspectId` closes the chat, and opening the chat clears `inspectId`.
  - The turn changing never touches it.
  - Add tests in `app/cockpit/combat/combat-hud.service.spec.ts`.
- [X] T009 [P] [US2] In `app/cockpit/combat/turn-panel.ts`, `turn-panel.html` and `turn-panel.css`, add `inspect = input(false)` and `closed = output<void>()`, plus `select = output<string>()` for the out-of-turn heads. This follows research R5 and [data-model.md](data-model.md) "Creature card view".
  - In inspect mode:
    - build the card for `activeId` with all scopes (`own_turn`, `any_turn`, `others_turns`);
    - show the title from `combat.inspect.title`;
    - show a conditions line under the HP, using the same pill look as `combatant-row.css` and conditions read from the combatant: `conditions` and `conditionDetails` for the duration;
    - hide the "others" block;
    - show a close button (`combat.inspect.close`) that emits `closed`.
  - Player characters show the face, HP and conditions only, and never load stats.
  - In turn mode, make each `.other-head` a `<button>` that emits `select(id)`, with the `combat.inspect.open` aria-label.
  - Turn mode must otherwise render exactly as before.
  - Tests go in `app/cockpit/combat/turn-panel.spec.ts`.
- [X] T010 [P] [US2] In `app/cockpit/combat/battle-board.ts` and `battle-board.html`, add `select = output<string>()`.
  - On `pointerUp`, when the drag moved less than 6 px and ended on its start cell (or the token is a tray chip that never moved), emit `select(id)` and do not place.
  - On `keydown` Enter or Space on a map token or tray chip, emit `select(id)`. The arrow keys keep moving the token.
  - In list mode, forward the row's `select` output.
  - Tests in `app/cockpit/combat/battle-board.spec.ts`: a tap selects, a drag moves, and Enter selects. Contract: [contracts/ui-contract.md](contracts/ui-contract.md) "Creature card".
- [X] T011 [P] [US2] In `app/cockpit/combat/combatant-row.ts` and `combatant-row.html`, wrap the portrait/chip and name in a `<button type="button">` that emits `select = output<string>()` with the combatant id. Use the `combat.inspect.open` aria-label and keep the current look (reset the button styles in `combatant-row.css`). Tests go in `app/cockpit/combat/combatant-row.spec.ts`.
- [X] T012 [US2] In `app/cockpit/combat/combat-overlay.ts`, `combat-overlay.html` and `combat-overlay.css` (depends on T008 to T011):
  - Render the initiative strip tile content as a `<button>` with `[attr.aria-pressed]` bound to `hud.inspectId() === p.id`, calling `hud.inspect(p.id)`.
  - Bind `(select)` from `cockpit-battle-board` and from the turn panel's out-of-turn heads to `hud.inspect`.
  - Add the HUD slot `.inspect-card panel-card` with `<cockpit-turn-panel [inspect]="true" [activeId]="hud.inspectId()" (closed)="closeInspect()" …/>`, using the same hover and focus hold calls as the other panels.
  - Layout follows research R4: side by side with `.turn-card` at ≥ 1200 px, in the chat drawer slot at 900–1199 px, and stacked bottom sheets of up to 45vh each under 900 px. The header controls stay reachable.
  - Escape closes the inspect card first, then the overlay. Remember the trigger element and return focus to it on close.
  - Clear `inspectId` when that combatant leaves the fight or the fight ends.
  - Tests go in `app/cockpit/combat/combat-overlay.spec.ts`.

**Checkpoint**: US2 works with US1 (unit tests pass, plus quickstart check 2 at 1280, 1000 and 400 px).

---

## Phase 5: User Story 3 — Minimize the fight (P2)

**Goal**: "Minimize" and "Close" are separate. Minimize frees the cockpit and shows the dock, and the dock restores the same panels (FR-008 to FR-012).

**Independent test**: quickstart manual checks 3 to 5.

- [X] T013 [P] [US3] Create `app/cockpit/combat/combat-dock.ts`, `combat-dock.html` and `combat-dock.css` (standalone component, selector `cockpit-combat-dock`).
  - It renders only when `CombatOverlayService` `state() === 'minimized'` ([data-model.md](data-model.md) `CombatDisplayState.state`) and the session has a combat (`CockpitService.session()?.state.combat`).
  - It is one `<button>` with the `swords` icon, `combat.dock.label` (round and the name of the combatant on turn) and `combat.dock.restore` as the accessible name, plus an `aria-live="polite"` span.
  - A click calls `restore()`.
  - It is `position: fixed` at the bottom-left, above the board and below other overlays, and does not cover the chat composer.
  - Tests in `app/cockpit/combat/combat-dock.spec.ts`: hidden when open or closed, hidden without a fight, shows the round and the name, and a click restores.
- [X] T014 [US3] Mount `<cockpit-combat-dock />` next to `<cockpit-combat-overlay />` in `app/cockpit/cockpit.html`, and add `CombatDock` to the `imports` of `app/cockpit/cockpit.ts` (depends on T013).
- [X] T015 [US3] In `app/cockpit/combat/combat-overlay.html` and `combat-overlay.ts` (after T012), add a "Minimize" icon button (`minimize` icon, `combat.minimize` label and tooltip) just before the close (X) button, calling `svc.minimize()`. Close (X) keeps calling `close()`.
  - Check that the open effect does not reset the HUD panels or `inspectId` (research R3).
  - Add tests in `app/cockpit/combat/combat-overlay.spec.ts`: Minimize gives `minimized` and Close gives `closed`, and after minimize and restore the panels and `inspectId` are unchanged.

**Checkpoint**: US1 to US3 all work (unit tests, plus quickstart checks 3 to 5).

---

## Phase 6: User Story 4 — Battle map on the whole projector (P2)

**Goal**: with a battle map, the map uses the whole projector screen, and the order is a fixed corner box (FR-015 to FR-019).

**Independent test**: quickstart manual check 8.

- [X] T016 [P] [US4] In `app/projector/projector-page.ts`, add the computeds of [data-model.md](data-model.md) `Projected order window.visibleOrder`, `Projected order window.hiddenCount` and `Projected order window.alignLeft`.
  - Add a constant `ORDER_BOX_ROWS = 8`.
  - For `alignLeft`, compare the right band `100vw − min(100vw, 100vh × ratio)` with the box width `clamp(220px, 20vw, 420px)`, using window size signals updated on `resize`.
  - Tests in `app/projector/projector-page.spec.ts`: the window starts at the creature on turn, wraps, is capped, and gives the right `hiddenCount`; without a map the whole order is shown; `alignLeft` is true only when the band fits.
- [X] T017 [US4] In `app/projector/projector-page.html` and `projector-page.css` (after T016), follow research R8.
  - With a map:
    - `.map-area` takes the full screen, and `justify-content: flex-start` applies when `alignLeft()`;
    - `.order` becomes a `position: fixed` box at the top right: width `clamp(220px, 20vw, 420px)`, `max-height: 50vh`, background `rgb(0 0 0 / 0.6)` with `backdrop-filter: blur()` where supported, rounded corners, no left border;
    - the box iterates `visibleOrder()` and shows `projector.more` when `hiddenCount() > 0`;
    - the type sizes are the R8 ones.
  - Leave the `.fight:not(.with-map)` rules and output unchanged.
  - Check that the box stays within 25% of the width and 50% of the height at 1920×1080 and 1280×720 (SC-006).

**Checkpoint**: all stories work.

---

## Phase 7: Polish and release

- [X] T018 Run `cd master-screen/client && npm run test:unit` and `npm run build`, and fix any failure in the file that caused it.
- [X] T019 Run the manual checks 1 to 8 of [quickstart.md](quickstart.md) on the master screen preview, with migrations marked complete in the test copy. Record the results in a comment on #149.
- [X] T020 Versions (CLAUDE.md, same commit as the code):
  - Bump `master-screen/VERSION` minor (read the current value first; 0.26.0 → 0.27.0 at planning time).
  - Set the same version and its release URL in `yllir/master-screen.json`.
  - Bump the patch of `yllir/.claude-plugin/plugin.json`, read from `HEAD` at commit time.
  - Add `yllir/news/<framework version>.md` in plain words for the master, in the format of the existing files. It says: the fight can be minimized, any creature's card is at hand, the Combat button returns to the fight after a reload, and the projector shows the map on the whole screen. There is nothing to decide, and no documents are touched.
- [X] T021 Commit only the files of this task list (no `git add -A`), with the message `Combat view: any creature's card, minimize and dock, return after reload, projector map full screen; version X.Y.Z` followed by `Refs #149` (or `Fixes #149` if every acceptance item of #149 is met) and the attribution line. Never push.


## Phase 8: US4 refinement — order as a row of tiles (author, 2026-12-12, after the first preview)

- [X] T022 [P] [US4] Server: add `image?: string` to `ProjectedCombatant` in `master-screen/shared/src/types.ts` (data-model.md `ProjectedCombatant.image`); fill it in `master-screen/server/src/projector/projector.ts` from the sheet's first public image through the projector gate (research R9); tests in `master-screen/server/src/projector/`; document the field in `master-screen/API.md` (Combat projection).
- [X] T023 [P] [US4] Client: rewrite the order of `master-screen/client/src/app/projector/projector-page.{ts,html,css}` as the row of tiles of contracts/ui-contract.md (Projector fight view), with `visibleOrder`, `hiddenCount`, `alignTop` (data-model.md); update `projector-page.spec.ts`.
- [X] T023c [US4] Projector shows the map cells (FR-020): server `mapSource` sends the gridded map when the grid size is unknown; client draws the grid over the map with `gridLinesOf` when it is known.
- [X] T024 [US4] Review, full client and server tests, build; version bump (master screen patch or minor, pin, plugin patch, news file); commit with `Refs #149`.
- [X] T025 [US4] Manual preview of the tiles (quickstart step 8) with the author.

---

## Dependencies and execution order

- Setup (T001 to T003) has no dependencies, and its tasks run in parallel.
- T004 (foundational) blocks US1 (T005) and US3 (T013 to T015).
- US1: T005 → T006 → T007.
- US2: T008, T009, T010 and T011 run in parallel → T012.
- US3: T013 runs in parallel with US2 → T014. T015 comes after T012, because they share the overlay files.
- US4: T016 → T017. It is independent of US1 to US3 and can run at any time after Setup.
- Polish: T018 → T019 → T020 → T021 after all stories.

## Parallel examples

- After Setup: T004, T008, T009, T010, T011 and T016 at once (disjoint files).
- After T004: T005 (US1) and T013 (US3) at once.

## Implementation strategy

1. **MVP**: Setup, T004 and US1. This alone fixes the reload problem and removes the old panel.
2. **Add US2**, the most-used gain at the table, then **US3**.
3. **US4** is independent and can ship in the same release or right after.
4. One release at the end (T020 and T021). Each checkpoint is a working, testable state.
