---

description: "Tasks for combat turns and rounds following the game system's turn model (issue #151)"
---

# Tasks: Combat turns and rounds follow the game system's turn model

**Input**: `specs/004-adapter-turn-model/` (plan.md, spec.md, research.md, data-model.md, contracts/turn-contract.md, quickstart.md)

**Tests**: requested by the issue (Tests section): included, written before the code they cover.

**Format**: `- [ ] T### [P?] [US?] description with file path`. `[P]` = different files, no dependency on an open task. Executors per CLAUDE.md: briefs to Haiku sub-agents; two parallel agents never write the same file.

## Phase 1: Foundational (blocks every story)

Declares the model and exposes it. Fields: `adapter.yaml turn_order`, `CombatRules.turnOrder`, `Combat.actors` per [data-model.md](data-model.md).

- [X] T001 [P] Add `turn_order: initiative` to `yllir/modules/systems/dnd-2024/adapter.yaml` (data-model.md `adapter.yaml turn_order`)
- [X] T002 [P] Add `turn_order: alternating-sides` to `yllir/modules/systems/fabula-ultima/adapter.yaml` (data-model.md `adapter.yaml turn_order`)
- [X] T003 Allow `turn_order` in the adapter loader and reject any value other than `initiative` or `alternating-sides` (absent = `initiative`) in `yllir/scripts/lib/adapter.mjs`; add cases in `yllir/scripts/lib/adapter.test.mjs` (data-model.md `adapter.yaml turn_order`)
- [X] T004 [P] Add `turnOrder` to `CombatRules` in `master-screen/shared/src/types.ts` and optional `actors?: string[]` to `Combat` in `master-screen/shared/src/cockpit-types.ts` (data-model.md `CombatRules.turnOrder`, `Combat.actors`)
- [X] T005 Return `turnOrder` from `rules()` in `master-screen/server/src/cockpit-host/battle.ts` (`initiative` when there is no adapter or no field); add a case in `master-screen/server/src/routes/battle.test.ts`; document it in `master-screen/API.md` (contracts/turn-contract.md "GET /api/battle/rules")

**Checkpoint**: the screen can read the model.

## Phase 2: User Story 1 - The round counter is the real one (P1) 🎯 MVP

**Goal**: one press = one adapter step; the round shown is the adapter's.

**Independent Test**: quickstart steps 2 and 4: 50 presses never jump the round; projector equals master screen equals `combat.json`.

### Tests (write first, must fail)

- [X] T006 [P] [US1] Server test: `combat.turn` calls the adapter `next` at most once per action, with the fake framework counting calls, in `master-screen/server/src/cockpit/cockpit-turns.test.ts`
- [X] T007 [P] [US1] Adapter test: N presses with K living combatants give round `1 + floor((N-1)/K)` (defeated skipped) in `yllir/modules/systems/dnd-2024/encounter.test.mjs`, and alternation plus the 2-turns combatant case for Fabula Ultima in `yllir/modules/systems/fabula-ultima/encounter.test.mjs`

### Implementation

- [X] T008 [US1] Add optional `id?: string` to the `{ op: 'next' }` member of `CombatOp` in `master-screen/shared/src/types.ts`; in `combatOf` of `master-screen/server/src/cockpit/live.ts` show `state.round` as is (no `Math.max(1, ...)`, FR-004) and `activeId: null` while `state.round === 0`; then in `case "combat.turn"` of `master-screen/server/src/cockpit/live.ts` remove the loop: run `{ op: "next" }` once, adding `id` when an id was given (the adapter refuses an id in the initiative model with `fixed-order`, so the server needs no model check); `activeId: null` sends `next` without id (no 409); an adapter refusal returns 409 in plain words (contracts/turn-contract.md "Action combat.turn")
- [X] T009 [US1] Make the next button send `activeId: null` and stop computing the id: edit `nextTurn()` in `master-screen/client/src/app/cockpit/combat/combat-overlay.ts`; remove the use of `nextTurnId` there and keep it (or delete it with its spec in `combat-model.ts` / `combat-model.spec.ts`) only if nothing else uses it
- [X] T010 [US1] Check that the master screen and the projector show only `combat.round` (`master-screen/client/src/app/cockpit/combat/combat-overlay.html`, `master-screen/client/src/app/projector/projector-page.html`); fix any computed value found

**Checkpoint**: the round-27 bug is gone for both systems; releasable alone.

## Phase 3: User Story 2 - Choose who acts when the side chooses (P2)

**Goal**: in `alternating-sides` the master picks among allowed combatants; refusals in plain words.

**Independent Test**: quickstart step 4: hero, enemy, then a hero on the enemies' turn is refused with a message.

- [X] T011 [P] [US2] Test for `actors` (ids of the due side that can act, empty when nobody) in `yllir/modules/systems/fabula-ultima/encounter.test.mjs`
- [X] T012 [US2] Export `actors(adapter, state)` in `yllir/modules/systems/fabula-ultima/encounter.mjs`, using the same predicates as `advanceTurn` (data-model.md `encounter.mjs actors`)
- [X] T012a [US2] DECISION first (C1): the server reaches the adapter only through `framework.combat.get/apply` and `rules()` in `battle.ts`; DECIDED (research.md R4): async read-only `getActors(root)` in `yllir/skills/library/combat-tracker/scripts/lib/combat-store.mjs` (+ test in `combat.test.mjs`), wrapped as `combat.actors()` in `master-screen/server/src/cockpit/framework.ts`, used by T013
- [X] T013 [US2] Fill `Combat.actors` (data-model.md `Combat.actors`) in the live combat view on the server (`master-screen/server/src/cockpit/live.ts`, where the combat state is built) from the adapter's `actors` when `turnOrder` is `alternating-sides`
- [X] T014 [P] [US2] Server test: refusals `wrong-side` and `no-turns-left` become 409 with plain words and leave the state unchanged, in `master-screen/server/src/cockpit/cockpit-combat-turn.test.ts` (same file as T006)
- [X] T015 [US2] Make the 409 carry the adapter's error `code` (e.g. `wrong-side`, `no-turns-left`, `fixed-order`) besides the message (`master-screen/server/src/cockpit/live.ts`, error class in the store module; document it in `master-screen/API.md`), and translate each code to plain words (it, en) in the client: `master-screen/client/src/app/i18n/parts/combat.it.ts`, `combat.en.ts`, shown where `combat.error.turn` is set in `combat-overlay.ts` (C2)
- [X] T016 [P] [US2] Client spec: in `alternating-sides` a choice among `actors` is offered and sends that id; in `initiative` none, in `master-screen/client/src/app/cockpit/combat/combat-model.spec.ts`
- [X] T017 [US2] Add the choice control (the combatants in `Combat.actors`) next to "Next turn" in `master-screen/client/src/app/cockpit/combat/combat-overlay.ts` and `combat-overlay.html`, hidden when `turnOrder` is `initiative`; load `frontend-design` and `dashboard-design:dashboard-design` first (CLAUDE.md)

## Phase 4: User Story 3 - Fixed order offers only "next"; no system keeps initiative (P2)

**Independent Test**: a D&D fight shows no choice; a campaign with `adapter: none` follows the plain order.

- [X] T018 [P] [US3] Test that with no adapter `rules()` answers `turnOrder: initiative` (`master-screen/server/src/routes/battle.test.ts`) and that the overlay shows no choice then (already covered by the overlay spec of T017; cite it)
- [X] T019 [US3] DROPPED by the author's decision of 2026-12-12 (issue #151 comment): no fallback order without an adapter

## Phase 5: User Story 4 - First turn on "next" (P3)

**Independent Test**: a new fight shows "not started", then round 1 after the first press.

- [X] T020 [US4] Show "not started" when `round === 0` (no active) instead of "Round 0": `master-screen/client/src/app/cockpit/combat/combat-dock.ts` (line 29 shows `round ?? 0`), `master-screen/client/src/app/cockpit/combat/combat-overlay.html`, `master-screen/client/src/app/projector/projector-page.html`, strings in `combat.it.ts` and `combat.en.ts` and the projector's i18n part; also grep the client for readers of `activeId` that assume someone is active right after the start (highlights, cards) and make them cope with `null` (C5)
- [X] T020a [US4] Found at T020 review: `master-screen/server/src/projector/projector.ts` line ~93 marks `state.order[state.turn]` as `current` even at `state.round === 0`, so the projector highlights the first creature before the first turn; make `currentId` undefined while `state.round === 0`, with a test in `master-screen/server/src/routes/projector.test.ts`
- [X] T021 [P] [US4] Client spec for the "not started" state in `master-screen/client/src/app/projector/projector-page.spec.ts`
- [X] T022 [US4] At round 0 in `alternating-sides` the choice control (T017) lists the starting sides' combatants (heroes and enemies); `Combat.actors` from T013 covers it at round 0 (check `actors` returns all able combatants then; adjust `fabula-ultima/encounter.mjs` and its test)

## Phase 6: User Story 5 - Combat assistant (P3)

- [X] T023 [US5] Drop `round` from the `combat_turn` tool and state in its description that the game system decides the turn: `master-screen/server/src/cockpit/tools.ts` (and `Combat` action type in `master-screen/shared/src/cockpit-types.ts`); first `grep` for callers of `round` in `combat.turn`
- [X] T024 [P] [US5] Update `master-screen/server/src/cockpit/cockpit-tools.test.ts` and `cockpit-prompt.test.ts` for the new tool shape; add a test that the tool and the button give the same state

## Phase 7: Polish and release

- [X] T025 [P] Test that each adapter's declared `turn_order` matches its `advanceTurn` (`initiative`: `next` with id refused with `fixed-order`; `alternating-sides`: id accepted when due) in `yllir/modules/systems/dnd-2024/encounter.test.mjs` and `fabula-ultima/encounter.test.mjs` (issue comment 2026-12-12)
- [X] T026a [P] Test that a `combat.json` saved before this change (round and turn set) is shown unchanged (FR-011), and a test that 50 consecutive `next` presses on each adapter never raise the round by more than the rules allow (SC-004), in `yllir/modules/systems/*/encounter.test.mjs` and `master-screen/server/src/cockpit/cockpit-combat-turn.test.ts`
- [X] T026 Run `find yllir -name '*.test.mjs' | xargs node --test` and the master screen server and client test suites; report failures, do not commit on failure
- [X] T027 Versions: framework minor bump in `yllir/.claude-plugin/plugin.json`; master screen minor bump in `master-screen/VERSION` with the same version and release URL in `yllir/master-screen.json`; news file `yllir/news/<version>.md` for the master (plain words)
- [X] T028 One commit with this task's files only, message ending `Refs #151` (`Fixes #151` only if the acceptance of the issue is met), and a comment on issue 151 with the progress, shown to the author before posting

## Dependencies

- Phase 1 before everything. T003 after T001/T002; T005 after T004.
- US1 (Phase 2) is the MVP and needs only Phase 1. US2 needs US1's T008. US3 needs T008. US4 needs T017. US5 needs T008.
- Same-file order: `live.ts` T008 → T013 → T015 → T019; `cockpit-combat-turn.test.ts` T006 → T014 → T018; `combat-overlay.*` T009 → T010 → T017 → T020; `fabula-ultima/encounter.test.mjs` T007 → T011 → T022 → T025.

## Parallel examples

- Phase 1: T001, T002, T004 together.
- US1 tests: T006 and T007 together.
- US2: T011 and T016 together, then T012.

## Implementation strategy

MVP = Phases 1 and 2 (the reported bug fixed). Then US2 and US3, then US4 and US5, then polish. Open issue 151 until its acceptance is met by the work.
