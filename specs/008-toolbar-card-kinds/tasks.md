---

description: "Tasks for dedicated toolbar buttons to add each kind of card (issue #156)"
---

# Tasks: Dedicated toolbar buttons to add each kind of card

**Input**: `specs/008-toolbar-card-kinds/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included. The spec asks for client specs per button and a check that manual and agent paths give the same board; CLAUDE.md requires green tests before the commit. Each test task is written before the code it covers and must fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`.
- `[P]` = different file, no dependency on an open task.
- Executors per CLAUDE.md: Haiku sub-agents; two parallel agents never write the same file.
- Every brief that writes UI loads `frontend-design` and `dashboard-design:dashboard-design`.

## Path Conventions

- Server: `master-screen/server/src/`. Client: `master-screen/client/src/app/`. i18n parts: `master-screen/client/src/app/i18n/parts/`.
- Server tests: `cd master-screen/server && npm test`. Client specs: `cd master-screen/client && npm test`.

## Phase 1: Setup

- [X] T001 Confirm the baseline is green: run server tests and client specs in `master-screen/`. Record any failure that already exists (for example the flaky `live.service.dispatch.spec`, #150) in a comment on #156.

## Phase 2: Foundational (blocks every story)

- [X] T002 [P] Create `master-screen/client/src/app/cockpit/board/add-kinds.ts`: export `ADD_KINDS`, a readonly array of AddKind entries (data-model.md `AddKind.kind`, `AddKind.source`, `AddKind.visible`, `AddKind.label`) in the order of data-model.md "Order", and the types `AddSource` and `AddMode` (data-model.md `Picker state.addMode`). Icons are not stored: read them from `MODULE_KINDS` in `cockpit/board/module-kinds.ts`. Add a small spec `add-kinds.spec.ts` next to it: every kind of research.md R3 except `note` is present once; exactly enemy, npc, location, music are visible; every entry has an icon in `MODULE_KINDS`.
- [X] T003 [P] Add the i18n keys of contracts/client-contract.md "i18n keys" to `master-screen/client/src/app/i18n/parts/board-manual.en.ts` and `board-manual.it.ts` (same keys in both; Italian: "Aggiungi una creatura", "Aggiungi un personaggio", "Aggiungi un luogo", "Aggiungi una musica", "Aggiungi un personaggio giocante", "Aggiungi un oggetto", "Aggiungi una voce di lore", "Aggiungi una parte di trama", "Aggiungi una mappa", "Aggiungi una battlemap", "Altri tipi", "Ancora nessun documento di questo tipo", "Carica dal computer"; English the same meaning). Reuse the existing `addImage` key only if its wording fits "Add an image"; otherwise add `addArchiveImage`. Run the client i18n spec if one checks key parity.

## Phase 3: User Story 1 — Add a card of a chosen kind from the toolbar (P1) 🎯 MVP

**Goal**: creature, character and place buttons (and the document kinds in the menu) open the add search filtered to that kind and place the same card as "add sheet".

**Independent test**: in a testbench copy with Italian folder names, each document-kind button lists only documents of that kind; choosing one puts that card in the middle of the view; choosing it again focuses the existing card.

- [X] T004 [US1] Write failing specs in `master-screen/client/src/app/cockpit/board/board.add-kinds.spec.ts` for `Board` (follow the setup of `board.manual.spec.ts`):
  - `startAdd({ source: "doc", kind: "enemy" }, at)` lists only docs whose `kind` is `enemy`, max 8, filtered by the query (data-model.md `Picker state.addMode`, `Picker state.results`);
  - no doc of that kind → the `boardManual.noneOfKind` text is shown and no option;
  - choosing a doc sends one `module.show` with `{ kind: "plot", ref: { type: "doc", path } }` at `at`;
  - a doc already on the board (`sameRef`) → no action sent, `boardView.focusLater(cardId)` called, toast `boardManual.already`; same for the generic "add sheet" (`{ source: "doc" }` without kind);
  - success → toast `boardManual.added`.
- [X] T005 [US1] Make T004 pass in `master-screen/client/src/app/cockpit/board/board.ts`: replace `startAddDoc(at)` by `startAdd(mode, at)` keeping a `startAddDoc(at)` wrapper for the generic button; add the `addMode` signal; filter `addResults` by `doc.kind === mode.kind` when set; in `chooseDoc` check the board with `sameRef` (import it from where `cockpit/modals/document-modal.ts` imports it) before sending, then toast. Do not change the action shape.
- [X] T006 [US1] In `master-screen/client/src/app/cockpit/board/board.html` and `board.css`: the add dialog title/`aria-label` names the kind (`label` of the AddKind, or today's `liveAgent.addSheet` for the generic mode); the placeholder says what is searched; render the empty-state text from T004. Keep today's look and keyboard handling.
- [X] T007 [US1] Write failing specs in `master-screen/client/src/app/cockpit/canvas/canvas.add-kinds.spec.ts` for the canvas toolbar (contracts/client-contract.md "Toolbar"): the add group order; the creature, character and place buttons have the kind icon, tooltip and `aria-label`; clicking one emits `addKind` with `{ kind, x, y }` at the view centre; "more kinds" has `aria-haspopup="menu"` and `aria-expanded`, opens a `role="menu"` with one `menuitem` per non-visible kind, arrow keys move focus, Enter emits `addKind`, Esc closes and returns focus to the menu button.
- [X] T008 [US1] Make T007 pass in `master-screen/client/src/app/cockpit/canvas/canvas.ts`, `canvas.html` and `canvas.css`: add output `addKind`, a `kindsMenuOpen` signal, buttons from `ADD_KINDS` (visible ones; music shown only when an input `musicOn` is true), and the menu (the rest). Keep "add sheet", "add note", "new frame" and the other groups unchanged. Close the menu on outside click.
- [X] T009 [US1] Wire it in `master-screen/client/src/app/cockpit/board/board.html` and `board.ts`: `(addKind)` → `startAdd(modeFor(kind), $event)` where `modeFor` maps by `AddKind.source` (data-model.md `AddKind.source`); pass `[musicOn]` from `MusicBoardAdd.canAdd()`. Music and archive modes may open an empty picker until US2.

**Checkpoint**: document kinds work end to end; run quickstart steps 1–3.

## Phase 4: User Story 3 — The toolbar stays short (P1)

**Goal**: only the decided buttons are visible; every kind reachable in two clicks and by keyboard; IT/EN names.

**Independent test**: count controls vs 0.35.1 (+5 at most, all in the add group); keyboard-only reach of every kind.

- [X] T010 [US3] Extend `master-screen/client/src/app/cockpit/canvas/canvas.add-kinds.spec.ts`: the toolbar has exactly 5 always-visible controls more than the 0.35.1 list (with music on), 4 without music; none outside the add group; every new control has a non-empty IT and EN tooltip and `aria-label` (switch the `I18n` language in the spec).
- [X] T011 [US3] Fix whatever T010 shows in `canvas.html`/`canvas.css`; the add group must not wrap on a 1024 px wide window (CSS `flex-wrap: nowrap`, the menu opens upward from the bottom toolbar and stays inside the viewport).

## Phase 5: User Story 2 — Music and images from the toolbar too (P2)

**Goal**: music button, and map, battle map and image entries, place the same cards as the existing paths.

**Independent test**: with music on, "music" → search → choose → card plays; "image" → choose archive image or upload → image card.

- [X] T012 [P] [US2] Write a failing test in `master-screen/server/src/cockpit/cockpit-images-route.test.ts` for `GET /api/cockpit/images` (contracts/server-contract.md; data-model.md `ArchiveImage.path`, `ArchiveImage.kind`, `ArchiveImage.audience`): missing or wrong `kind` → 400 with `error`; `q` over 300 chars → 400; `kind=map` lists only maps; `kind=image` lists `image` and `card` images reported as `image`; empty `q` → sorted by title, at most 30; with `q`, the order of `searchImages`; no images dependency → `{ images: [] }`. Build the api with `cockpitApi` and stub deps as `cockpit-manual-cards.test.ts` does.
- [X] T013 [US2] Make T012 pass in `master-screen/server/src/cockpit/api.ts`: add `images?: () => ImageAsset[]` to `CockpitApiDeps`; handle `GET images` before the session routes; use `searchImages` from `./vendor/image-search.js`. In `master-screen/server/src/cockpit/index.ts` pass `images` (already built at line ~102) to `cockpitApi`. Document the route in `master-screen/API.md` under "REST endpoints (`/api/cockpit`)".
- [X] T014 [US2] Extend `master-screen/client/src/app/cockpit/board/board.add-kinds.spec.ts` (failing first): music mode searches `/api/music/tracks?q=` after typing (debounced ~200 ms) and choosing calls `MusicBoardAdd.add({ id, title })`; archive mode searches `/api/cockpit/images?q=&kind=` and choosing sends `module.show` `{ kind: <mode kind>, ref: { type: "asset", path } }` with the duplicate check; image mode shows a first row "upload from the computer" that opens a file chooser and calls `uploadImage` with the view centre.
- [X] T015 [US2] Make T014 pass in `master-screen/client/src/app/cockpit/board/board.ts`, `board.html`, `board.css`: fetched results for music and archive modes (use the existing music API service and the cockpit service's request helper), loading and empty states, result rows with title and area/mood, keyboard as in doc mode.
- [X] T016 [US2] Verify in `canvas.add-kinds.spec.ts` that the music button is absent when `musicOn` is false, and present otherwise.

## Phase 6: Polish & cross-cutting

- [X] T017 Run all server tests and client specs; fix failures in the files of this feature only.
- [X] T018 Run quickstart.md end to end on a copy of a testbench campaign (temp folder, locally built master screen), including the agent-vs-manual board comparison (SC-003) and the projector check (SC-007). Record the result in a comment on #156; if a check fails, keep the issue open.
- [X] T019 Versions in one commit: bump `master-screen/VERSION` to 0.36.0; set the same version and its release URL in `yllir/master-screen.json`; bump the framework patch in `yllir/.claude-plugin/plugin.json` (read the current value from HEAD); add `yllir/news/<framework version>.md` in the format of the existing files (what changes for the master: buttons to add creatures, characters, places, music and other kinds from the board; nothing to decide; documents untouched). Commit message `Board toolbar: buttons per card kind; master screen 0.36.0; version X.Y.Z` with `Refs #156` (or `Fixes #156` if T018 passed).

## Dependencies

- T001 → everything.
- T002, T003 in parallel → Phase 3.
- US1: T004 → T005 → T006; T007 → T008; T005 + T008 → T009.
- US3 needs T008 (same files as US1 canvas: run after it, not in parallel).
- US2: T012 → T013 can run in parallel with US1 (server only). T014–T016 need T009 and T013.
- Polish after all stories.

## Parallel examples

- Phase 2: T002 (add-kinds.ts) ∥ T003 (i18n parts).
- During US1: T012 → T013 (server) ∥ T004 → T006 (board) ∥ T007 → T008 (canvas). Board and canvas briefs touch disjoint files; T009 joins them.

## Implementation strategy

- **MVP**: Phases 1–3 (document-kind buttons and menu). Shippable alone: music and archive entries open an empty picker, so hide them until US2 if MVP is released separately (set `visible`/menu filter on `source === "doc"` and the music button off).
- Then US3 (checks on the toolbar size), then US2 (server route, music and archive modes), then polish and versions.
