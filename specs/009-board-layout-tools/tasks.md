---

description: "Tasks for board layout tools for the assistant, and clicks that do not select text (issue #157)"
---

# Tasks: Board layout tools for the assistant, and clicks that do not select text

**Input**: `specs/009-board-layout-tools/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included. The quickstart lists the checks, and CLAUDE.md requires green tests before the commit. Write each test task before the code it covers, and see it fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`.
- `[P]` means a different file with no dependency on an open task.
- Executors follow CLAUDE.md: Haiku sub-agents, and two parallel agents never write the same file. `tools.ts`, `actions.ts`, `store.ts` and `prompt.ts` are each written by one executor at a time. Tasks that touch the same one of these files are never `[P]` with each other.
- Every brief that writes UI loads `frontend-design` and `dashboard-design:dashboard-design`.
- Tool descriptions and error texts are in Italian, in the style of the existing ones in `tools.ts`.

## Path Conventions

- Server: `master-screen/server/src/cockpit/`. Shared types: `master-screen/shared/src/cockpit-types.ts`. Client: `master-screen/client/src/app/`.
- Server tests: `cd master-screen/server && npm test`. Client specs: `cd master-screen/client && npm test`.

## Phase 1: Setup

- [X] T001 Confirm the baseline is green: run the server tests and client specs in `master-screen/`. Record any failure that already exists (for example the flaky `live.service.dispatch.spec`, #150) in a comment on #157.

## Phase 2: Foundational (blocks every story)

- [X] T002 Add to `master-screen/shared/src/cockpit-types.ts`:
  - `ElementState` (data-model.md `ElementState.*`);
  - `BoardFilter` (data-model.md `BoardFilter.*`);
  - `WriteResult` (data-model.md "WriteResult");
  - `LayoutRequest` (data-model.md `LayoutRequest.*`);
  - `PlacementAlign = "start" | "center" | "end"`;
  - the optional `exact`, `align` and `push` fields on `ModuleInput` and `FrameInput` (data-model.md "Placement options" `exact`, `align`, `push`);
  - the action `{ type: "board.geometry"; items: ... }` in `CockpitAction` (data-model.md "Group move actions");
  - the optional `moved?: string[]` on `ActionGroup` (data-model.md `ActionGroup.moved`).

  Types only, no behavior. Run `npm run build` (or `tsc --noEmit`) for server and client: both compile.
- [X] T003 [P] In `master-screen/server/src/cockpit/layout.ts`, export:
  - `slotOrder(board, frameId): string[]`, which returns the frame's card ids in `sortByReadingOrder` order (research.md R2);
  - `MAX_FRAME_SIZE = 20000` (data-model.md "Constants");
  - the existing `runDagre` (no behavior change).

  Add tests in `master-screen/server/src/cockpit/cockpit-layout.test.ts`:
  - three cards in one row with y offsets of 0, 10 and −8 come back left to right;
  - two rows come back row by row;
  - an empty frame gives `[]`.
- [X] T004 [P] Create `master-screen/server/src/cockpit/board-state.ts`, with tests in `board-state.test.ts`:
  - `elementStates(board, ids, resolveTitle)`: the shape of data-model.md `ElementState` (`ElementState.type` is `"card"` or `"frame"`). `slot` comes from `slotOrder` (T003). `overlaps` uses the same rule as `overlappingPairs` in `layout.ts`: a card and its own frame do not count. Frames get `cardIds`.
  - `diffChanged(before, after, named)`: returns the ids in `named` ∪ the ids whose x, y, w, h, frameId or slot differ between the two boards (data-model.md "WriteResult" `changed`). Removed ids are left out.
  - `filterBoard(board, filter)`: the rules in data-model.md `BoardFilter.frames`, `.ids`, `.kind` and `.area`, combined with AND. It returns `{ cardIds, frameIds, unknown }`. An area with `w <= 0` or `h <= 0` throws an error in Italian.

  Tests: each filter alone, a combination, unknown ids, the zero area, and a grown frame showing up in `diffChanged`. Depends on T003. The two can run in parallel if T003's export signature is written down first.

**Checkpoint**: the types compile, and `slotOrder`, `elementStates`, `diffChanged` and `filterBoard` are tested.

## Phase 3: User Story 1 — Clicking a card in a frame selects the card, not its text (P1) 🎯 MVP

**Goal**: clicks, shift+clicks and drags on cards and frames never select page text. Editing fields keep their selection.

**Independent test**: quickstart, "In a real browser", steps 1–4.

- [X] T005 [P] [US1] Write failing specs in `master-screen/client/src/app/cockpit/canvas/canvas.selection.spec.ts`, following the setup of `canvas.frame.spec.ts`:
  - a `pointerdown` on a card and on a frame's empty area (with and without shift) has `defaultPrevented === true`, and `window.getSelection()` is empty afterwards;
  - a `pointerdown` on the frame title rename input and on the note editor is not default-prevented;
  - the computed `user-select` is `none` on the canvas root, a frame and a frame title, and `text` on the rename input.
- [X] T006 [US1] Implement contracts/client-contract.md "Selection":
  - in `master-screen/client/src/app/cockpit/canvas/canvas.css`, put `user-select: none` on the canvas surface root and `user-select: text` on `input`, `textarea` and `[contenteditable]` inside the canvas;
  - in `master-screen/client/src/app/cockpit/canvas/interactions.ts`, in the `item` and `background` cases of the press handler: when the event target is not inside an editing field, call `event.preventDefault()` and `getSelection()?.removeAllRanges()`.

  Do not change the selection logic. Make T005 pass, and confirm the existing canvas specs still pass.

**Checkpoint**: US1 works on its own. Check it in a real browser per the quickstart.

## Phase 4: User Story 2 — The assistant reads only the part of the board it needs (P1)

**Goal**: `get_board` filters with coordinates (contracts/agent-tools.md "get_board").

**Independent test**: on a board of 150 cards in 12 frames, a read of one frame returns only that frame and its cards, with x, y, w, h and slot.

- [X] T007 [US2] Write failing tests in `master-screen/server/src/cockpit/cockpit-tools.test.ts` for `get_board`. Build a board of 150 cards in 12 frames with the existing helpers in `test-helpers/`. Cover:
  - filters by `frames`, `ids`, `kind` and `area`, and a combination;
  - `unknown` ids;
  - an empty match returns `note`;
  - more than 120 matches returns no elements and a `note`;
  - without filters, the answer equals today's except that `cardIds` uses `slotOrder`;
  - `compact` is ignored when a filter is given.
- [X] T008 [US2] In `master-screen/server/src/cockpit/tools.ts`, extend the `get_board` schema with the optional `frames`, `ids`, `kind` and `area` fields (data-model.md `BoardFilter.*`). With a filter, return the answer of contracts/agent-tools.md "get_board", built with `filterBoard` and `elementStates` (T004). Replace both inline `cardIdsOf` sorts with `slotOrder` (T003). Update the Italian tool description to mention the filters. Make T007 pass.

## Phase 5: User Story 3 — Every board change tells where things ended up (P1)

**Goal**: every board write tool returns a `WriteResult` (data-model.md "WriteResult").

**Independent test**: for each write tool, `changed` equals a filtered `get_board` read made right after.

- [X] T009 [US3] Write failing tests in `master-screen/server/src/cockpit/cockpit-tools.test.ts`. For each of `board_place`, `board_stage`, `board_move`, `board_position`, `board_reorder`, `board_frame` and `board_arrange`, call it and then `get_board` with `ids` = the ids in `changed`, and compare: they must be identical. Also check that:
  - a card placed into a frame makes the grown frame appear in `changed`;
  - one failed item in a `board_position` call lands in `failed` with its reason, and the other items land in `changed`.
- [X] T010 [US3] In `master-screen/server/src/cockpit/tools.ts`, add a helper `withResult(deps, context, named, run)`. It reads the board, runs the existing apply calls, reads again, and returns `WriteResult` from `diffChanged` and `elementStates` (T004). Wrap the seven write tools of T009 with it. Keep their current per-item fields (`id`, `title`, `frameId`, `error`) inside `changed` and `failed` entries (contracts/agent-tools.md "Every board write tool"). Make T009 pass, and fix the existing tool tests only where they read the old top-level shape.

## Phase 6: User Story 4 — The board summary matches the real board (P1)

**Goal**: the digest lists each frame's cards in slot order and names the frames of dropped cards.

**Independent test**: after a hand reorder, the digest order of the frame equals `get_board`'s `cardIds`.

- [X] T011 [US4] Write failing tests in `master-screen/server/src/cockpit/cockpit-prompt.test.ts`:
  - a frame whose modules array order differs from its slot order is listed in slot order;
  - a shortened digest ends with a line naming how many cards were dropped and from which frame titles;
  - the system prompt says the digest is the start-of-message picture, and that write answers carry the current state.
- [X] T012 [US4] In `master-screen/server/src/cockpit/prompt.ts`, `boardDigest`: order each frame's cards with `slotOrder` (T003). When cards are dropped, write `- N more cards not shown (frames: «A», «B»; outside frames)`, naming only the places that had cards dropped. In the placement paragraph of `buildSystemPrompt`, add the sentence about the digest and write answers (contracts/agent-tools.md "Instructions"). Make T011 pass.

**Checkpoint**: the P1 stories are done. This is the MVP increment: bug fixed, precise reads, verifiable writes, a faithful digest.

## Phase 7: Foundation for P2 — the geometry action

- [X] T013 Write failing tests in `master-screen/server/src/cockpit/cockpit-actions.test.ts` for `board.geometry` (data-model.md "Group move actions"):
  - a card moves;
  - a frame moves together with its cards;
  - a card moved past its frame's edge keeps its `frameId`, and the frame grows to fit it;
  - frame `w`/`h` up to `MAX_FRAME_SIZE` is accepted, and above it is refused;
  - an unknown id throws `ActionError`.
- [X] T014 In `master-screen/server/src/cockpit/actions.ts`, add the `board.geometry` schema and handler. Use `moveFrame` for frames and `growToContain`/`fitFrame` for the frames of moved cards (export these from `layout.ts` if needed; this is the only `layout.ts` edit in this task). Change `dimensionSchema` so that frame inputs (`frame.add` w/h, and `board.position` w/h when the id is a frame) allow up to `MAX_FRAME_SIZE`, while card inputs keep 4000. Make T013 pass.

## Phase 8: User Story 5 — Lay out a frame, cards or frames in one call (P2)

**Goal**: `board_layout` (contracts/agent-tools.md, data-model.md `LayoutRequest.*`).

**Independent test**: each mode on a frame, on a set of cards and on a set of frames gives the expected positions.

- [X] T015 [P] [US5] Create `master-screen/server/src/cockpit/layout-modes.ts`, with tests in `layout-modes.test.ts`. Write pure functions that take ordered items `{ id, w, h }`, an origin, a gap and an align, and return positions:
  - `row`, `column`;
  - `grid(cols)`;
  - `flow(width)`, which wraps when the next item would pass `width`;
  - `tree(items, edges)`, which uses `runDagre` from `layout.ts`. Unlinked items go in a row below the tree, and it returns `noLinks: true` when there are no edges;
  - `sizeFor(cardSize, items, kinds)`, implementing `keep`, `uniform` (largest) and `fit` (`defaultSize` of the kind);
  - `extentOf(positions, items)`.

  Tests:
  - each mode with gap 0 and gap 24;
  - align start, center and end on mixed heights;
  - a tree with a loop terminates;
  - a tree with no edges returns `noLinks`.
- [X] T016 [US5] Create `master-screen/server/src/cockpit/board-tools.ts`, exporting `boardTools(deps, helpers)` that returns tool definitions in the same `tool(...)` form as `tools.ts`. Add `board_layout` there:
  - validate data-model.md `LayoutRequest.frame`, `.cards`, `.frames`, `.ids`, `.mode`, `.cols`, `.width`, `.gap`, `.align`, `.cardSize` and `.origin`;
  - refuse a target that mixes cards and frames, and an extent above `MAX_FRAME_SIZE`, with Italian errors naming the size needed, the limit and the alternatives;
  - skip pinned cards and list them in `skipped`;
  - for a set of cards from different frames: each card keeps its frame, positions are relative to each other, and every frame involved is fitted afterwards (research.md R9);
  - for a frame target, start positions at the frame's content origin (`x + FRAME_PAD`, `y + FRAME_HEADER`);
  - send one `board.geometry` (with sizes when `cardSize` is not `keep`), then fit every frame involved;
  - return `WriteResult` through `withResult` (T010; pass it in `helpers`);
  - set `note` for a tree with no links.

  Write tests in `master-screen/server/src/cockpit/board-tools.test.ts`.
- [X] T017 [US5] In `master-screen/server/src/cockpit/tools.ts`, register `boardTools(...)` and add `board_layout` to the tool allowlist (the name list around line 195). Check that `mcp.ts` exposes it, and extend `cockpit-mcp.test.ts` if it lists the tool names.

## Phase 9: User Story 6 — Placing next to an element aligns with it (P2, opt-in)

**Goal**: `exact`, `align` and `push` (data-model.md "Placement options"). The default is unchanged.

**Independent test**: each side and align value, with and without an obstacle, with and without push.

- [X] T018 [P] [US6] Write failing tests in `master-screen/server/src/cockpit/cockpit-layout.test.ts`:
  - `placeNearExact(board, target, size, side, align)` on each side with `start`, `center` and `end` touches the edge at `GAP`;
  - `pushAway(board, placedRect, side, excludeIds)` moves the overlapping elements along `side` just enough to clear them, cascades to elements it then hits, and moves a frame with its cards;
  - all existing `placeNear` tests stay unchanged.
- [X] T019 [US6] Implement `placeNearExact` and `pushAway` in `master-screen/server/src/cockpit/layout.ts` (research.md R8). Make T018 pass.
- [X] T020 [US6] Wire the options in two steps.
  - In `master-screen/server/src/cockpit/actions.ts`: in `module.show` and `frame.add`, when `exact` is set use `placeNearExact`, and when `push` is set run `pushAway` afterwards. Refuse `align` or `push` without `exact` (data-model.md "Placement options" `align`, `push`: both need `exact`) with the error "align e push richiedono exact". Refuse a `near` that is one of the elements being placed or moved in the same call (spec edge case).
  - Then, in `master-screen/server/src/cockpit/tools.ts`: add `exact`, `align` and `push` to the schemas of `board_place` items, `board_move` and `board_frame`, and mention them in the Italian descriptions as "solo quando il master chiede un lato preciso".

  Tests in `cockpit-actions.test.ts` and `cockpit-tools.test.ts` must cover:
  - an overlap is reported in `changed[].overlaps`;
  - pushed elements appear in `changed`.

## Phase 10: User Story 7 — Move, align and space groups (P2)

**Goal**: `board_offset`, `board_align`, `board_distribute`.

**Independent test**: mixed sets of cards and frames end where expected. Pinned cards are skipped.

- [X] T021 [P] [US7] In `master-screen/server/src/cockpit/layout-modes.ts`, add pure `offset(items, dx, dy)`, `alignTo(items, edge)` and `distribute(items, axis)`. `distribute` keeps the first and last item by position and equalizes the gaps. Add tests in `layout-modes.test.ts`, including `distribute` with fewer than 3 items throwing. Do not edit at the same time as T015: run it after T015, or have the same executor do both.
- [X] T022 [US7] In `master-screen/server/src/cockpit/board-tools.ts`, add `board_offset`, `board_align` and `board_distribute` with the inputs of contracts/agent-tools.md "New". Pinned cards go to `skipped`. Each tool sends one `board.geometry` and returns `WriteResult`. Add the three names to the allowlist in `tools.ts`. Write tests in `board-tools.test.ts`:
  - a card offset past its frame's edge stays in the frame, and the frame grows;
  - align left of three frames;
  - distribute vertically;
  - a master-only card keeps its master mark after offset (FR-027).

## Phase 11: User Story 8 — Big frames grow instead of failing (P2)

**Goal**: frames reach `MAX_FRAME_SIZE`, and larger requests are answered with alternatives.

**Independent test**: 60 cards in one frame with no failure; a request above the limit changes nothing.

- [X] T023 [US8] Write tests in `master-screen/server/src/cockpit/cockpit-tools.test.ts`:
  - reproduce the report: `board_position` resizing a frame to h 4500 (fails on 0.36.0, passes now);
  - `board_frame` creating a frame with w 6000;
  - `board_place` of 60 notes into one frame, with no failed item;
  - `board_layout` of a grid whose extent is above 20000, which is refused with a message naming the needed size, the limit and an alternative, and leaves the board unchanged (compare JSON before and after).
- [X] T024 [US8] In `master-screen/server/src/cockpit/tools.ts`, raise the `max(4000)` on frame `w`/`h` in the `board_frame` and `board_position` schemas to `MAX_FRAME_SIZE`, and keep 4000 for cards (lines around 485 and 1488). For `board_position`, refuse a card above 4000 or a frame above the limit with the Italian message of contracts/agent-tools.md "Size limits". Make T023 pass.

**Checkpoint**: the P2 stories are done.

## Phase 12: User Story 9 — Undo the last change and keep named layouts (P3)

**Goal**: undo that undoes geometry, hand moves as undo steps, `board_undo`, and named layouts (research.md R5 and R6).

**Independent test**: quickstart "Undo" and "Named layouts" rows.

- [X] T025 [US9] Write failing tests in `master-screen/server/src/cockpit/cockpit-store.test.ts`:
  - apply `board.position` to a card, then undo: the card is back at its old position;
  - an agent group moves card A, the master then drags card B (store `layout`), and undoing the agent group is refused because it is no longer the latest;
  - undoing the hand move puts B back and keeps A where it is; then undoing again undoes the agent group (A back): undo walks back step by step (author, 2026-12-16);
  - two `layout` calls on the same ids within 5 s make one group, and calls more than 5 s apart (inject `now`) make two;
  - a later hand move of an element the undone group did not move survives the undo;
  - ledger and combat are untouched.
- [X] T026 [US9] In `master-screen/server/src/cockpit/store.ts`:
  - in `persistGroup`, compute `moved` (ids whose x, y, w, h or frameId differ between `s.state.board` and `nextState.board`) and merge it into the group (data-model.md `ActionGroup.moved`);
  - in `undo`, replace the blanket `keepDmLayout` with a version that restores the snapshot geometry and frameId for ids in `g.moved` and keeps the current geometry for the others;
  - make `layout()` record a group (origin `dm`, summary `{ type: "layout", label: "Spostamento a mano" }`) through `persistGroup`, merging into the latest group when that group is a hand-move group on the same set of ids and younger than 5 s;
  - keep the `onChange` broadcast.

  Make T025 pass. Existing store tests that assert "layout adds no group" are changed to the new rule, with a comment citing the author decision of 2026-12-16.
- [X] T027 [P] [US9] Add the i18n label for hand-move groups to `master-screen/client/src/app/i18n/parts/live-agent.it.ts` ("Spostamento a mano") and `live-agent.en.ts` ("Moved by hand"), and use it where the changes panel renders group labels (`master-screen/client/src/app/changes/changes.ts`, or the board history view, whichever renders `ActionGroup.actions`). Add a spec showing a `layout` group with that label in each language. The brief loads `frontend-design` and `dashboard-design:dashboard-design`.
- [X] T028 [US9] In `master-screen/server/src/cockpit/board-tools.ts`, add `board_undo`:
  - if `context.groupId` is set (the turn already changed the board), throw "board_undo va chiamato prima di altre modifiche della scrivania in questo turno";
  - otherwise find the latest group that is not undone, call `deps.store.undo`, and return the result of contracts/agent-tools.md (`undone` with origin, time and labels, and `changed` via `elementStates` for the group's `moved` ids);
  - when nothing can be undone, throw "niente da annullare";
  - do not set the turn's group id.

  Add the name to the allowlist in `tools.ts`. Tests in `board-tools.test.ts`:
  - undo after an agent group;
  - undo after a hand move;
  - refusal after a change in the same turn;
  - nothing to undo;
  - a master-only card keeps its master mark after undo (FR-027).
- [X] T029 [P] [US9] Create `master-screen/server/src/cockpit/layouts-store.ts`, with tests in `layouts-store.test.ts`. Implement data-model.md `NamedLayout`: the file `layouts.json` next to the session folders, under the same safe-container checks as `store.ts`, written atomically through a temp file and rename. Cover:
  - `save(name, board, sessionId)`: validate data-model.md `NamedLayout.name` (1–80 chars after trim, else an Italian error); notes are skipped and counted, the name is unique case-insensitively and replaced on repeat, and when there are more than 50 the oldest is dropped and returned;
  - `list()`;
  - `match(layout, board, sessionId)`: frames match by id on the same session, then by title; cards by id on the same session, then by the source key (data-model.md `NamedLayout.cards.source`). It returns `{ items, frameMoves, missing }`.

  Tests: save and restore on the same board, restore on a different session's board matched by source and title, a missing frame, notes skipped, the 51st save dropping the oldest. The store must never write note or document text.
- [X] T030 [US9] In `master-screen/server/src/cockpit/board-tools.ts`, add `board_layout_save`, `board_layout_list` and `board_layout_restore`. Restore sends one `board.geometry`, plus `module.update` with `frameId` for frame membership, and returns `WriteResult` + `missing`. Pass the layouts store in through `helpers`, wired where `tools.ts` builds its deps. Add the three names to the allowlist in `tools.ts`. Tests in `board-tools.test.ts`:
  - restore is undoable with `board_undo` in a later turn;
  - master-only cards keep their mark after a restore (FR-027).

## Phase 13: Polish & cross-cutting

- [X] T031 In `master-screen/server/src/cockpit/prompt.ts`, write the placement guidance of contracts/agent-tools.md "Instructions":
  - filtered reads before precise layout;
  - prefer `board_layout`, `board_offset`, `board_align` and `board_distribute` over `board_position`;
  - `exact` only on request;
  - `board_undo` only when the master asks, and as the first board change of the turn;
  - layouts only on request.

  Update `cockpit-prompt.test.ts` to assert the key phrases.
- [X] T032 [P] Document the new and changed tools and options in `master-screen/API.md` (one section per tool, inputs and results as in contracts/agent-tools.md).
- [X] T033 Run every server test and client spec. Then run the quickstart on a copy of a testbench campaign (temp home, locally built master screen): the automated table, and the real-browser steps 1–5 through browser automation. Record the results in a comment on #157. The paid assistant run in the quickstart is done only after asking the author, with its cost.
- [X] T034 Versions and changelog, in one commit (CLAUDE.md "Versioning and commits"):
  - `master-screen/VERSION` 0.36.0 → 0.37.0;
  - the same version and release URL in `yllir/master-screen.json`;
  - patch bump of `yllir/.claude-plugin/plugin.json`, read from HEAD at commit time;
  - `yllir/news/<version>.md` in plain words (plan.md "Versions and changelog").

  The commit message names the versions, with `Refs #157`, or `Fixes #157` only if every acceptance check of the spec passed in T033.

## Dependencies

- T001 → T002 → (T003 ∥ T004). Phase 2 blocks everything.
- US1 (T005–T006) depends only on Phase 1. It is client-only and can run in parallel with all server work.
- US2 (T007–T008) → US3 (T009–T010): both write `tools.ts`, in sequence. US4 (T011–T012) writes only `prompt.ts` and needs only Phase 2, so it can run in parallel with US2/US3.
- T013–T014 (`actions.ts`) block US5, US7, US8 and US9's restore.
- US5: T015 ∥ T013; T016 needs T010, T014 and T015; then T017.
- US6: T018 ∥ T015; T019 → T020 (`actions.ts` after T014, `tools.ts` after T017).
- US7: T021 after T015 (same file); T022 after T016 (same file).
- US8: T023–T024 after T016 (uses `board_layout`) and T014.
- US9: T025 → T026 (`store.ts`); T027 ∥ server work; T028 needs T026 and T016's file; T029 ∥ anything; T030 needs T028 and T029.
- Polish after all the stories.

## Parallel examples

- After T002: T003 and T004 (signature agreed first) together with the client work T005 → T006.
- During US5: T015 (`layout-modes.ts`) ∥ T013 (`actions.test.ts`) ∥ T018 (`cockpit-layout.test.ts`) ∥ T029 (`layouts-store.ts`) ∥ T027 (client i18n).
- Never in parallel: any two tasks writing `tools.ts`, `actions.ts`, `store.ts`, `prompt.ts`, `board-tools.ts` or `layout-modes.ts`.

## Implementation strategy

- **MVP = Phases 1–6** (US1–US4, all P1): the bug the master hits is fixed, and the assistant gets precise reads, verifiable writes and a faithful digest. Commit and bump at that point if the author wants an early increment (minor screen bump).
- **Then P2** (Phases 7–11): the geometry action, layout, exact placement, group moves and size limits.
- **Then P3** (Phase 12): undo and named layouts. This changes the master's undo history (hand moves), so call it out in the changelog.
- #157 stays open until T033 shows every acceptance check of the spec passing.
