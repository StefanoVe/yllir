---

description: "Tasks for putting document blocks, images and music on the board by hand, the missing board actions, and card actions at every zoom (issue #152)"
---

# Tasks: Put document blocks and music on the board by hand

**Input**: `specs/007-board-manual-actions/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included. The spec asks for client specs for each control and a server test that the manual and agent paths give the same board, and CLAUDE.md requires green tests before the commit. Each test task is written before the code it covers and must fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`.
- `[P]` means a different file with no dependency on an open task.
- Executors per CLAUDE.md: briefs go to Haiku sub-agents, and two parallel agents never write the same file.
- Every brief that writes UI loads the `frontend-design` and `dashboard-design:dashboard-design` skills.

## Path Conventions

- Server: `master-screen/server/src/`. Shared types: `master-screen/shared/src/types.ts`.
- Client: `master-screen/client/src/app/`. i18n parts: `master-screen/client/src/app/i18n/parts/`.

## Phase 1: Setup

- [X] T001 Confirm the baseline is green before any change: run the master screen server tests and the client specs (`cd master-screen && npm test`). Record any failure that already exists (for example the flaky `live.service.dispatch.spec`, issue #150) in a comment on #152, so it is not blamed on this work.

## Phase 2: Foundational (blocks every story)

- [X] T002 In `master-screen/shared/src/types.ts`:
  - add the optional `block?: { n: number; text: string }` to the `doc` source and card reference types (data-model.md `Document card reference.block`);
  - add the optional `master?: boolean` and `fallback?: boolean` to the board card content type (data-model.md `Card content.master`, `Card content.fallback`).
  - Make the server and client compile.
- [X] T003 Write a failing test, then make it pass, in `master-screen/server/src/cockpit/cockpit-actions.test.ts` and `master-screen/server/src/cockpit/actions.ts`:
  - the `doc` reference schema in `moduleRefSchema` accepts `block` (`n` an integer from 0 to 499, `text` at most 120 characters, strict);
  - `refsEqual` compares `path`, `anchor`, `block.n` and `block.text`;
  - test: two `module.show` with the same block make one card, and different `n` make two (data-model.md `Document card reference` equality).
- [X] T004 [P] Write failing tests, then make them pass, in `master-screen/server/src/docs/markdown.test.ts` (create it if missing) and `master-screen/server/src/docs/markdown.ts`.
  - Export one function `addressableBlocks(raw, opts)`. It returns, in order, `{ anchor, n, text, kind, part, line }` for every block, using the rules of research.md R2 "Which elements are blocks" and "Numbering scope":
    - `p` not inside `li` or `blockquote`;
    - each `li`, nested ones included;
    - body `tr`;
    - `blockquote`;
    - an image-only `p` is an image block whose `text` is the image path;
    - an image inside text is a block after its paragraph;
    - no `thead` rows, no headings;
    - numbering is continuous across the public and master parts, markers removed.
  - `text` is the fingerprint: lower case, no accents, single spaces, at most 120 characters.
  - `renderParts` writes `data-block-anchor` and `data-block` on the same elements, using this function's numbering, and `sanitizeFragment` allows exactly these two attributes.
  - Tests cover: a loose list (`<p>` inside `<li>`), a quote, a table with a header, an image on its own line, two identical list items, a block before the first heading, and a block in the master part.
- [X] T005 [P] Write a failing test, then make it pass, in a new `master-screen/server/src/cockpit/doc-kind.ts` (+ `cockpit-doc-kind.test.ts`). Export `cardKindFor(ref, deps)`, following research.md R7:
  - `doc`: `categories.kindOf(path)`. `npc`, `enemy`, `item`, `location`, `lore`, `pc` and `plot` stay as they are. `session` and `other` become `plot`.
  - `asset`: `battlemap` when the image's category is Battlemap (the same lookup as in `tools.ts` around the `map`/`battlemap` check), otherwise `map`.
  - Other references: the kind is unchanged.
- [X] T006 [P] Create `master-screen/client/src/app/i18n/parts/board-manual.it.ts` and `board-manual.en.ts` (same shape as `live-board.*.ts`) and register them in `i18n/it.ts` and `i18n/en.ts`. Keys, Italian / English:

  | Key | Italian | English |
  |---|---|---|
  | `boardManual.addToBoard` | Aggiungi alla scrivania | Add to the board |
  | `boardManual.added` | Aggiunto alla scrivania | Added to the board |
  | `boardManual.already` | Già sulla scrivania | Already on the board |
  | `boardManual.addBlock` | Aggiungi questo passaggio alla scrivania | Add this passage to the board |
  | `boardManual.addSection` | Aggiungi questa sezione alla scrivania | Add this section to the board |
  | `boardManual.addImage` | Aggiungi questa immagine alla scrivania | Add this image to the board |
  | `boardManual.addTrack` | Aggiungi questa traccia alla scrivania | Add this track to the board |
  | `boardManual.newFrame` | Nuovo riquadro | New frame |
  | `boardManual.newFrameTitle` | Nuovo riquadro | New frame |
  | `boardManual.editScene` | Modifica la scena | Edit the scene |
  | `boardManual.scenePlace` | Luogo | Place |
  | `boardManual.sceneMoment` | Momento | Moment |
  | `boardManual.sceneSummary` | Riassunto | Summary |
  | `boardManual.save` | Salva | Save |
  | `boardManual.cancel` | Annulla | Cancel |
  | `boardManual.masterOnly` | Riservato al master | Master only |
  | `boardManual.sectionShown` | Passaggio non trovato: mostro la sezione | Passage not found: showing the section |

- [X] T007 [P] Write a failing spec, then make it pass, in a new `master-screen/client/src/app/cockpit/board-view.service.ts` (+ `.spec.ts`). It is a root service with a `center` signal `{ x, y }` in board coordinates, default `{ x: 0, y: 0 }`, a `setCenter(point)` method, and `pendingFocus` (a card id to centre the next time the board is shown, or null) (data-model.md `Board view centre`).

**Checkpoint**: types, block numbering, kind rule, texts and view centre exist; everything compiles and the tests pass.

## Phase 3: User Story 1 - A block of a document becomes a board card (P1) 🎯 MVP

**Goal**: any passage, heading or image of a document opened from the board goes on the board with one click.

**Independent Test**: quickstart steps 2, 3 and 4.

### Tests (write first, must fail)

- [X] T008 [P] [US1] In `master-screen/server/src/cockpit/cockpit-resolvers.test.ts`, add the cases of contracts/server-contract.md "Card resolution":
  - the block is found with the same text;
  - the block is found after a rewording (word overlap ≥ 0.6);
  - the block is found by text after a block is inserted above it under the same heading;
  - the block is gone and the heading kept, so the section shows with `fallback`;
  - the heading is renamed, so the card is `missing`;
  - two identical list items each resolve to their own;
  - a block in the master part gets `master: true`;
  - an asset card whose image only a master part embeds gets `master: true`.
- [X] T009 [P] [US1] In `master-screen/server/src/routes/projector.test.ts`, assert that no projection payload ever holds a board card, a block card's text or `master` content (SC-004).
- [X] T010 [P] [US1] In `master-screen/server/src/cockpit/cockpit-tools.test.ts`:
  - `board_place` with `anchor` and `quote` stores the same `doc` + `block` reference as a manual `module.show`;
  - a quote with no match fails and lists the anchor's blocks;
  - `get_board` shows a block card as `path#anchor ¶n "first 60 chars"`.
- [X] T011 [P] [US1] In `master-screen/server/src/cockpit/cockpit-mcp.test.ts` (or the store or live test that runs the actions endpoint), the same block card and the same image card are placed once through the actions endpoint and once through `board_place` on two copies of a session. The boards are equal apart from ids and positions (SC-003).
- [X] T012 [P] [US1] In `master-screen/client/src/app/reader/doc-body.spec.ts`:
  - with `boardIcons` false, no icon is rendered;
  - with `boardIcons` true, each `[data-block]` element, each heading and each image has one button with the right `aria-label` (`boardManual.addBlock`, `addSection` or `addImage`);
  - a click emits `{ anchor, block }`, `{ anchor }` or `{ image }`;
  - with `(hover: none)` the icons have the always-visible class.
- [X] T013 [P] [US1] In `master-screen/client/src/app/cockpit/modals/document-modal.spec.ts`:
  - a block click sends one `module.show` with `doc{path, anchor, block}` at `BoardViewService.center`, the window stays open, and the toast says `boardManual.added`;
  - when a card with the same reference is already on the board, nothing is sent, the toast says `boardManual.already`, and `pendingFocus` is set to that card's id;
  - an image click sends `asset{path}`.

### Implementation

- [X] T014 [US1] In `master-screen/server/src/cockpit/resolvers.ts`, resolve `doc` references with `block` using `addressableBlocks` (T004), following research.md R2 "Resolution". Set `summary`, `fallback`, `master` and `missing` (data-model.md `Card content.*`). Set `master` for asset cards from the new image flag (T015). Makes T008 pass.
- [X] T015 [P] [US1] In `master-screen/server/src/cockpit-host/refs.ts` (+ its test), add `inPublicText` to each image reference: true when a public part of a document that is not master-only embeds the image (research.md R5). Leave `shownToPlayers` unchanged. Pass it to the resolver through the existing image index port.
- [X] T016 [US1] In `master-screen/server/src/cockpit/api.ts`, before applying, replace the `kind` of every `module.show` with a `doc` or `asset` reference using `cardKindFor` (T005), per contracts/server-contract.md. In `master-screen/server/src/cockpit/tools.ts`, use the same helper wherever `board_place` checks or picks the kind. Then add `quote` to the document item (at most 200 characters, Italian description), resolved through `addressableBlocks`, and the `get_board` block line. Makes T010 and T011 pass.
- [X] T017 [US1] In `master-screen/client/src/app/reader/doc-body.ts` and `doc-body.css`, add the `boardIcons` input (default false) and the icons of contracts/client-contract.md "Document window":
  - 40% opacity on hover or focus-within, and 100% when the button itself is hovered or focused;
  - always visible at 25% opacity under `(hover: none)`;
  - Tab-reachable, with `aria-label` and tooltip from `boardManual.*`;
  - an `add` output carrying the address.
  - The standalone reader does not set the input and is unchanged. Makes T012 pass. Load the frontend skills.
- [X] T018 [US1] In `master-screen/client/src/app/cockpit/modals/document-modal.ts`, set `boardIcons` and handle `add`:
  - look for a card with the same reference on the board the cockpit service holds, comparing references only;
  - if there is none, send `cockpit.action(module.show)` at `BoardViewService.center` and toast `boardManual.added`;
  - if there is one, set `pendingFocus` and toast `boardManual.already`.
  - Send no kind guess, or any kind: the server corrects it. Makes T013 pass.
- [X] T019 [US1] In `master-screen/client/src/app/cockpit/canvas/canvas.ts`, write the view centre into `BoardViewService.setCenter` on every pan or zoom change. When the document window closes and `pendingFocus` is set, call `centerOn(id)` and clear it. Show `content.master` with the master mark (the same icon as the reader, label `boardManual.masterOnly`) and `content.fallback` with a quiet note (`boardManual.sectionShown`).
- [X] T020 [US1] In `master-screen/client/src/app/cockpit/support/cockpit-viewer.ts` (+ spec), hide the "project" button when the fullscreen card's content has `master` (research.md R5).

**Checkpoint**: Story 1 works on its own; quickstart steps 2–4 pass.

## Phase 4: User Story 2 - Music goes on the board by hand (P1)

**Goal**: a track from the library, the search results or the player goes on the board with one click.

**Independent Test**: quickstart step 6.

### Tests (write first, must fail)

- [X] T021 [P] [US2] In `master-screen/client/src/app/music/music-result.spec.ts`:
  - with music on and a cockpit session open, the "add to board" button (`aria-label` `boardManual.addTrack`) is shown in every variant;
  - a click sends `module.show` with `kind: "music"` and `track{trackId, title}` at the view centre, and toasts `boardManual.added`;
  - a duplicate sends nothing and toasts `boardManual.already`;
  - with music off or no session, there is no button.
- [X] T022 [P] [US2] In `master-screen/client/src/app/music/music-dock` spec: the same checks for the track that is playing.

### Implementation

- [X] T023 [US2] Add the button and handler to `master-screen/client/src/app/music/music-result.ts` and `music-result.html`, with one shared helper `addTrackToBoard(track)` in a new `master-screen/client/src/app/music/board-add.ts`. It uses `CockpitService`, `BoardViewService` and the toast, with the duplicate check by reference. Makes T021 pass. Load the frontend skills.
- [X] T024 [US2] Add the button to the now-playing part of `master-screen/client/src/app/music/music-dock.ts` (and its template), using `addTrackToBoard`. Makes T022 pass.

**Checkpoint**: Stories 1 and 2 both work.

## Phase 5: User Story 4 - Card actions stay usable at every zoom (P2)

**Goal**: "fight" and "play" are always visible and the same size on screen; each zoom level shows its own content.

**Independent Test**: quickstart step 8.

### Tests (write first, must fail)

- [X] T025 [P] [US4] In `master-screen/client/src/app/cockpit/canvas/geometry.spec.ts`:
  - `actionsVisible(cardSize, zoom)` is true when card width × zoom and card height × zoom both fit the 28 px action layer plus its 8 px padding, otherwise false;
  - `contentFor(level)` returns:
    - icon level: kind icon, title, portrait;
    - compact level: also subtitle and a summary of 3 lines;
    - full level: everything, stats included (spec FR-016).
- [X] T026 [P] [US4] In `master-screen/client/src/app/cockpit/canvas` spec, check at zoom 0.1, 0.3, 0.5, 1 and 2, with a creature card and a music card:
  - the actions sit in `.card-actions`, outside `.card-body`;
  - `--inv-zoom` is 1/zoom;
  - the layer is hidden exactly when `actionsVisible` is false;
  - the rendered content matches `contentFor`.

### Implementation

- [X] T027 [US4] In `master-screen/client/src/app/cockpit/canvas/geometry.ts`, add `actionsVisible` and `contentFor`. Makes T025 pass.
- [X] T028 [US4] In `master-screen/client/src/app/cockpit/canvas/canvas.html`, `canvas.css` and `canvas.ts`, apply research.md R9 and contracts/client-contract.md "Card layout at every zoom":
  - move "play" and "fight" into one `.card-actions` layer, absolutely placed on the card's bottom-right corner;
  - size it with `calc(28px * var(--inv-zoom))`;
  - make the text area reserve the layer's space and clamp its text;
  - hide the layer when `actionsVisible` is false;
  - render the content per `contentFor`.
  - Keep the existing labels and tooltips. Makes T026 pass. Load the frontend skills.

**Checkpoint**: Story 4 works at every zoom.

## Phase 6: User Story 3 - The few board actions still missing by hand (P3)

**Goal**: new frame, creature cards that can fight, scene editing, and "arrange" that keeps the dragged order.

**Independent Test**: quickstart steps 5 and 7.

### Tests (write first, must fail)

- [X] T029 [P] [US3] In `master-screen/server/src/cockpit/cockpit-api.test.ts` (or the test that runs the actions endpoint):
  - `module.show` from the client for a creature in a campaign whose creature folder is not named `Enemies` (for example `Creature`) is stored with `kind: "enemy"`;
  - a character gets `npc`;
  - a battlemap image gets `battlemap` (FR-009b, SC-003).
- [X] T030 [P] [US3] In `master-screen/server/src/cockpit/cockpit-layout.test.ts`, "arrange" on a frame orders its cards by position (top to bottom, then left to right) before re-flowing them. After cards are moved, it keeps that order (FR-009c).
- [X] T031 [P] [US3] In `master-screen/client/src/app/cockpit/canvas` spec:
  - the selection bar's "new frame" (`boardManual.newFrame`) sends `frame.add` with the selected card ids, and the frame title opens for editing;
  - the toolbar's "new frame" with nothing selected sends an empty `frame.add` at the view centre;
  - the toolbar has three groups separated by separators: view, add (sheet, note, new frame) and layout (arrange, minimap).
- [X] T032 [P] [US3] In `master-screen/client/src/app/cockpit/board/board` spec:
  - the scene strip's edit control (`boardManual.editScene`) opens the place, moment and summary fields;
  - saving sends `position.set`;
  - cancelling sends nothing;
  - "add sheet" no longer depends on folder names (no `docKind`).

### Implementation

- [X] T033 [US3] In `master-screen/server/src/cockpit/layout.ts`, sort a frame's cards by position before re-flowing them in the frame arrange path. Makes T030 pass. T016 already covers the kind normalization; make T029 pass, fixing T016's code if needed.
- [X] T034 [US3] In `master-screen/client/src/app/cockpit/canvas/canvas.html` and `canvas.ts`, add "new frame" to the selection bar and to the toolbar's add group, and group the toolbar as in research.md R10. Use `frame.add` with a default title (`boardManual.newFrameTitle`) and start editing the title at once (data-model.md `Frame created by hand`). Makes T031 pass. Load the frontend skills. Run this after T028, which edits the same files.
- [X] T035 [US3] In `master-screen/client/src/app/cockpit/board/board.ts` and `board.html`, delete `DOC_KINDS` and `docKind()` (send `plot`, which the server replaces), and add the scene edit control with inline fields that send `position.set`. Makes T032 pass. Load the frontend skills.

**Checkpoint**: all four stories work.

## Phase 7: Polish & cross-cutting

- [X] T036 Update `master-screen/API.md`:
  - `ref.block` on `doc`;
  - the kind normalization of client `module.show`;
  - the content fields `master` and `fallback`;
  - `inPublicText`;
  - `quote` in `board_place`;
  - the arrange order.
- [X] T037 Run the full checks of [quickstart.md](quickstart.md) on a local build with a copy of a testbench campaign (step 1 automated, steps 2–10 by hand). Record the results in a comment on #152 and update the spec checklist if anything changed.
- [X] T038 Bump the versions in one commit:
  - `master-screen/VERSION` to 0.35.0;
  - the pin and its release URL in `yllir/master-screen.json`;
  - a framework patch bump in `yllir/.claude-plugin/plugin.json` (read from HEAD at commit time);
  - write `yllir/news/<framework version>.md` (English, no technical terms; what changes for the master; nothing to decide; documents not touched).
  - Commit with `Refs #152` (not `Fixes`, until the author accepts).

## Dependencies

- **T001** comes first.
- **Phase 2:** T002 goes before T003, T004 and T014. T004, T005, T006 and T007 run in parallel after T002.
- **US1:**
  - tests T008–T013 after Phase 2;
  - T014 after T004 and T015;
  - T016 after T005;
  - T017 then T018;
  - T019 after T007;
  - T020 is independent.
- **US2:** after T006 and T007. Independent of US1 except for the shared toast pattern; T023 goes before T024.
- **US4:** after Phase 2. T028 edits `canvas.*`, so it runs after T019.
- **US3:** T033 after T016. T034 after T028 (same files). T035 is independent of the canvas.
- **Polish:** after every story.

## Parallel examples

- **Phase 2:** T004 (`markdown.ts`), T005 (`doc-kind.ts`), T006 (i18n parts) and T007 (`board-view.service.ts`), as four executors.
- **US1 tests:** T008, T009, T010, T011, T012 and T013 touch six different files.
- **Across stories:**
  - T015 (`refs.ts`), T023 (`music-result`) and T027 (`geometry.ts`) touch different files;
  - T035 (`board.*`) can run next to T028 (`canvas.*`).

## Implementation strategy

- **MVP:** Phase 2, then US1 (blocks and images on the board), which is the author's main need.
- **Next:** US2 (music), then US4 (zoom), then US3.
- **Commits:** CLAUDE.md wants the master screen bump in the same commit as any `master-screen/` change. So either one commit at the end (T038), or one commit per checkpoint, each with its own patch bump, pin and news file. The default is one commit at the end.
