# Research: Board layout tools for the assistant, and clicks that do not select text

Findings come from the code at master screen 0.36.0 / framework 0.122.3. Paths are relative to `master-screen/`.

## R1. Text selection on click and shift+click (Story 1)

- **Finding**: `.card` has `user-select: none` (`client/src/app/cockpit/canvas/canvas.css:179`). Frames, frame titles and the canvas surface do not. A shift+press is the browser's "extend selection" gesture, so it extends a native text selection from the last anchor across frame titles and card text, even though the cards themselves are not selectable. The pointer handler in `canvas/interactions.ts` (`case "item"`, `case "background"`) never prevents the browser's default on press.
- **Decision**: (a) `user-select: none` on the whole canvas surface (cards, frames, titles, links), with `user-select: text` restored on editing fields (frame title rename input, note editor) and on the document window; (b) on a press that starts a gesture on an item or the background, prevent the default action of the press and clear any existing selection, unless the press target is an editing field.
- **Rationale**: Fixes the cause (the native gesture) without touching selection logic. The editing-field exception keeps rename and note editing (spec FR-002).
- **Alternatives**: Only `preventDefault` on shift (leaves drag-select through frame titles); only CSS (a selection begun elsewhere can still be extended).
- **Verification**: headless specs check the CSS rule and that the handler skips editing fields; native selection is checked in a real browser in the quickstart, since headless DOM does not run native selection.

## R2. Slot order: one definition (Stories 2–4)

- **Finding**: No slot is stored. `get_board` derives `cardIds` twice inline with a strict `y` then `x` sort (`server/src/cockpit/tools.ts` around 1881 and 1921). `layout.ts` has `sortByReadingOrder` with a 24-unit row tolerance (`ROW_TOLERANCE`), used by arrange. The digest (`cockpit/prompt.ts`, `boardDigest`) uses the array order of `board.modules`. Three orders exist; a card 10 units higher than its left neighbor is "first" for `get_board` and "second" for arrange.
- **Decision**: Export one `slotOrder(board, frameId)` from `layout.ts` built on `sortByReadingOrder`. `get_board` (both branches), the digest, the element state (R3) and `board_layout` use it.
- **Rationale**: FR-008 and FR-009 require identical orders; one function makes it true by construction.

## R3. Element state and write results (Stories 2–3)

- **Finding**: `apply` in `tools.ts` returns `{ id, title }` from the last action summary. The trailing `"Posiziona"` in the report is the tool's display label, not the result, but the result has no geometry either. Frames resized as a side effect are invisible to the agent.
- **Decision**: One pure helper `elementStates(board, ids)` returns, for each id, the element state of `data-model.md` (x, y, w, h, frameId, slot, pinned, overlaps). Write tools read the board before and after the change and report every card and frame whose geometry, frame or slot changed, plus the elements named in the call, and each failure with its reason. The filtered read uses the same helper.
- **Rationale**: FR-007/FR-008 hold by construction (same helper on the same stored state). Diffing catches frames that grew.
- **Alternatives**: Each action returning its own touched ids (misses cascades like `growToContain`, and duplicates logic per action).

## R4. Digest freshness (Story 4)

- **Finding**: `buildUserPrompt` runs once per master message (`cockpit/turns.ts`), so the digest is a start-of-message picture.
- **Decision**: Keep one digest per message (rebuilding it mid-turn is not possible: it is the user message). Fix the order (R2), name the frames of dropped cards when shortening, and tell the agent in the instructions that write answers carry the current state within a turn.

## R5. Undo: what exists and what changes (Story 9)

- **Findings**:
  1. Each applied action group gets a snapshot (`store.ts`, `persistGroup`). The agent's actions in one turn merge into one group (`run.groupId` lives for the turn, `turns.ts`): **the undo step is the turn, not the call**.
  2. Undo restores the snapshot but then `keepDmLayout` copies the **current** x, y, w, h of every element that still exists. Undoing a geometry change (`board.position`, `board.arrange`, a reorder) therefore puts nothing back.
  3. Hand drags and resizes go through `store.layout()`, which creates no group and no snapshot.
  4. Only the latest group can be undone (`store.undo`).
- **Decisions**:
  - **Geometry-aware undo.** Each group records the ids whose geometry or frame it changed (`moved` in the group, computed by diff in `persistGroup`). Undo restores snapshot geometry for those ids and keeps current geometry for the others, so later hand moves of other elements survive.
  - **Hand moves become undo steps** (author, 2026-12-16). `store.layout()` records a group with origin `dm` and a `layout` summary. Consecutive layout calls on the same set of ids within 5 seconds merge into the previous group if it is still the latest one, so one drag-and-nudge is one step and the history cap (200) does not fill.
  - **`board_undo`** undoes the latest not-undone group, whoever made it, through `store.undo`. If the current turn has already changed the board, it refuses with a reason ("call board_undo before other board changes in this turn"), so it never undoes part of its own open step. After an undo, the turn's group id is not reused.
  - **Wording**: "one undo step" in the spec means "part of the turn's single undo step" for agent tools, and "one undo step" for a hand move or toolbar action (spec updated).
- **Alternatives**: a hidden snapshot for hand moves only (rejected by the author); per-call groups for agent tools (changes the "what changed" history the master knows).

## R6. Named layouts across sessions (Story 9)

- **Finding**: The board lives in each cockpit session (`.campaign/state/live/cockpit/<id>/session.json`); card ids are local to it. `.campaign/state/` is git-ignored by the framework (`yllir/scripts/lib/versions.mjs`), so it is local and not in the campaign history.
- **Decision**: Store layouts at campaign level in `.campaign/state/live/cockpit/layouts.json` (next to the session folders, same safety checks as the container). Cards are keyed by **source** (document path + anchor + block, asset path, track id, image path); frames by **title**. Note cards have no stable source and are not restored (listed). Restore matches by card id first when the layout was saved on the same board, then by source. Save stores positions, sizes and frame membership only, never document text or note text, so no master-only text is copied (spec assumption).
- **Rationale**: Works on the board of a later session, which is what "across sessions" means for a game master.
- **Consequence**: layouts are local like the boards themselves; not backed up by git. Recorded as a known limit.

## R7. The 4000 limit (Story 8)

- **Finding**: `dimensionSchema` (`actions.ts:63`) caps the **inputs** w and h of `module.show`, `frame.add` and `board.position` at 4000. `growToContain` and `fitFrame` have no cap, so frames already grow past 4000 when cards are added; the failure happens when the agent passes a frame size above 4000 (for example `board_position` on a big frame, or `board_frame` with w/h), or the tool schemas in `tools.ts` (`max(4000)` at 485, 1488) refuse it.
- **Decision**: Reproduce it first with a failing test (resize a frame to 4500). Raise the cap to `MAX_FRAME_SIZE = 20000` for frames and keep 4000 for single cards. Above 20000, refuse before changing anything with a message giving the size needed, the limit, and alternatives (smaller cards via `cardSize`, more columns, split the frame). `board_layout` checks the computed extent before applying.
- **Rationale**: 60 standard cards in 3 columns are about 5000 tall; 20000 leaves room for uniform large cards and stays usable on screen.

## R8. Relative placement (Story 6)

- **Finding**: `placeNear` tries side candidates stepping away from the reference, then any free spot, then right of the board (`layout.ts`).
- **Decision**: Default unchanged (author, Q2). New options on `board_place`, `board_move`, `board_frame` (creation): `exact: true` places at the first side candidate with `align` (`start` | `center` | `end`) applied on the cross axis, overlap reported; `push: true` (requires `exact`) shifts each overlapping element (and its frame's cards, for a frame) along the side direction by the smallest amount that clears it, repeating for elements it then hits, bounded by the board's element count.

## R9. Layout modes (Story 5)

- **Decision**: Pure functions in a new `server/src/cockpit/layout-modes.ts`: `row`, `column`, `grid(cols)`, `flow(width)`, `tree` (reuses the dagre helper `runDagre` in `layout.ts`, exported). Inputs: ordered items with sizes, gap, align, origin. Output: positions. `cardSize`: `keep`, `uniform` (largest), `fit` (the kind's `defaultSize`). For a frame target, positions start at the frame's content origin and `fitFrame` resizes it afterwards. For a set of frames, each frame is moved with `moveFrame` (its cards follow). Cards of a set that belong to different frames are placed relative to each other; each frame involved is fitted after. Mixed cards and frames are refused.
- **Tree**: elements with links among them are ranked by dagre from the sources; loops are handled by dagre's acyclic pass; unlinked elements go after the tree in a row; when no link exists the answer says so.

## R10. Group moves (Story 7)

- **Decision**: `board_offset` shifts each element by dx, dy (frames with `moveFrame`); a card moved past its frame's edge stays in the frame and the frame is fitted (`growToContain`). `board_align` aligns to the bounding box of the set; `board_distribute` keeps the first and last (by position on the axis) and equalizes gaps. Pinned cards are skipped and listed (FR-020). All three go through one new action `board.geometry` (list of id + x/y/w/h), so the manual and agent paths share one action and one undo diff.

## R11. Where the code goes (parallel executors)

- `tools.ts` is 2357 lines and parallel executors must not share a file. New agent tools go in a new module `server/src/cockpit/board-tools.ts`, registered from `tools.ts`; the shared result helpers in `server/src/cockpit/board-state.ts`; pure math in `layout-modes.ts`; layouts storage in `server/src/cockpit/layouts-store.ts`. Edits to `tools.ts`, `prompt.ts`, `actions.ts`, `store.ts` are sequential.
