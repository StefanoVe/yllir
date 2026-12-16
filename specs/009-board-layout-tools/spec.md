# Feature Specification: Board layout tools for the assistant, and clicks that do not select text

**Feature Branch**: `009-board-layout-tools`

**Created**: 2026-12-16

**Status**: Draft

**Input**: User description: "https://github.com/StefanoVe/yllir/issues/157": Master screen board: missing generic tools to arrange cards and frames; text selection interferes with moving cards. A game master reported it through the assistant on framework 0.122.3. It has eight requests for the assistant's board tools and one bug in the master screen.

## Context (from the issue and the current code)

- The assistant (cockpit agent) changes the board only through its board tools. The master's manual actions use the same board actions (spec 007, FR-006). This feature keeps that rule.
- Every message the master sends carries a short summary of the board (the "digest"). It lists each frame's cards in the order they were stored, **not** in their slot order in the frame. `get_board` lists them in slot order. That mismatch is the "summary lags behind get_board" in the report. The digest is also built once per message, so it does not show changes the assistant makes later in the same turn.
- `get_board` returns either everything (coordinates, links, ledger, combat), which is long and gets cut on a large board, or a compact overview with no coordinates. Nothing in between.
- Write tools return a title or a bare label ("Posiziona"), not where the elements ended up.
- Width and height of cards and frames are capped at 4000 board units. A frame that would grow past that makes the call fail.
- Every applied change already forms an undo group, which the master can undo from the screen. The assistant has no tool to undo.
- Placing with `near` and `side` today moves the element away from collisions, so it may not end up aligned with its reference.

### Inventory: issue request → tool today → change

| # | Request in the issue | Today | Change in this feature |
|---|---|---|---|
| 1 | Targeted board reads | `get_board` (full or compact) | `get_board` gains filters (frame, ids, kind, area) and returns coordinates for the matching elements only |
| 2 | Verifiable write results | Write tools return id and title or a label | Every board write tool returns the final state of what it touched |
| 3 | Declarative layout | `board_arrange` (one fixed grid), `board_reorder` | New `board_layout` with modes; `board_arrange` stays and keeps its current behavior |
| 4 | Consistent relative placement | `near` + `side`, moves away from collisions | Edge alignment with `align`; collisions reported, or pushed with `push` |
| 5 | Relative and group moves | `board_move`, `board_position` (absolute) | New `board_offset`, `board_align`, `board_distribute` |
| 6 | Adaptive size limits | Hard cap 4000, call fails | Frames grow past the cap; an oversized result gives a usable answer instead of a failure |
| 7 | Undo and named layouts | Master-side undo only | New `board_undo`; save and restore named layouts |
| 8 | Digest matches reality | Digest in stored order, built once per message | Digest in slot order and consistent with `get_board` |
| bug | Click or shift+click on cards in a frame selects text | Text gets selected, dragging is hard | Clicks on cards and frames select and move them, never page text |

## Clarifications

### Session 2026-12-16

- Q: One spec for all eight requests plus the bug, with these priorities (P1: bug, targeted reads, verifiable results, digest; P2: layout, relative placement, group moves, size limits; P3: undo and named layouts)? → A: yes, all in one spec with these priorities (author, 2026-12-16).
- Q: On a collision, does `near` + `side` place exactly and report (new default), or keep today's avoidance? → A: today's collision avoidance stays the default. Exact edge placement, with `align` and `push`, happens only when the assistant asks for it (author, 2026-12-16).
- Q: What may `board_undo` undo, and how long do named layouts last? → A: the last board change of anyone, master or assistant; named layouts are kept with the campaign, across sessions (author, 2026-12-16).
- Q: A hand drag or resize creates no undo step today, so `board_undo` cannot undo it. How do hand moves become undoable? → A: each drop or resize becomes an undo step in the same history the screen's undo uses; consecutive hand moves of the same elements within a few seconds merge into one step (author, 2026-12-16, during planning).
- Q: With hand moves as undo steps, a drag after an assistant turn blocks undoing that turn until the drag is undone. Accept, or let undo skip later hand moves of other elements? → A: accept: only the latest step can be undone, and pressing undo again walks back through the older steps (author, 2026-12-16).
- Note (planning, 2026-12-16): the assistant's board changes in one turn already form one undo step. "One undo step" below means: part of the turn's single undo step for the assistant's tools, one step for a hand move or a toolbar action.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clicking a card in a frame selects the card, not its text (Priority: P1)

During a session the master clicks a card inside a frame, then shift+clicks two more to move them together. Today the browser selects the text of the cards and the frame instead, and the drag fights with the text selection. After the fix, clicks and shift+clicks select cards and frames, and dragging moves them.

**Why this priority**: It is the bug in the report and it affects the master directly, at the table.

**Independent Test**: In a test campaign with a frame holding three cards, click one card, shift+click the other two, drag: the three cards move and no text on the page is highlighted.

**Acceptance Scenarios**:

1. **Given** a frame with cards, **When** the master clicks a card, **Then** the card is selected and no text is highlighted.
2. **Given** one selected card, **When** the master shift+clicks other cards in the same frame or in another frame, **Then** they are added to the selection and no text is highlighted.
3. **Given** several selected cards, **When** the master drags one of them, **Then** all of them move together and no text is highlighted during or after the drag.
4. **Given** a frame, **When** the master clicks or shift+clicks the frame's empty area or its border, **Then** the frame is selected and no text is highlighted.
5. **Given** a frame title being renamed in place, or a note being edited, **When** the master selects text inside that field, **Then** text selection works as in any text field.
6. **Given** a card opened in the document window, **When** the master selects text there, **Then** text selection works as today.

---

### User Story 2 - The assistant reads only the part of the board it needs, with coordinates (Priority: P1)

The master asks the assistant to tidy the "Tavern" frame. The assistant asks the board for that frame only and gets the frame and its cards with position, size and slot, in a short answer that is never cut.

**Why this priority**: Without precise coordinates of the right elements, every other layout request is guesswork.

**Independent Test**: On a test board with 150 cards in 12 frames, call `get_board` with a frame filter: the answer holds that frame and its cards only, each with x, y, w, h and slot, and is not cut.

**Acceptance Scenarios**:

1. **Given** a board, **When** the assistant reads it filtered by one or more frames, **Then** it gets those frames and the cards inside them, each with x, y, w, h, parent frame and slot, and nothing else.
2. **Given** a list of ids, **When** the assistant reads the board filtered by ids, **Then** it gets exactly those cards and frames, with their coordinates. Unknown ids are reported by name, not ignored.
3. **Given** a kind (creature, character, place, music, note, image…), **When** the assistant filters by kind, **Then** it gets the cards of that kind only.
4. **Given** a rectangular area of the board, **When** the assistant filters by area, **Then** it gets the cards and frames that intersect that area.
5. **Given** filters combined, **When** the assistant reads, **Then** only elements matching all of them are returned.
6. **Given** a filtered read, **When** the matching elements overlap other elements, **Then** the overlaps that involve them are listed.
7. **Given** no filter, **When** the assistant reads, **Then** the full and compact reads behave as today.

---

### User Story 3 - Every board change tells the assistant where things ended up (Priority: P1)

The assistant places a card next to another and gets back where the card is, which frame and slot it is in, how the frame changed, and whether it now overlaps something. It does not need a second read to check.

**Why this priority**: The assistant can check its work and correct it in the same turn, and spends fewer calls.

**Independent Test**: Call each board write tool on a test board; each answer lists the touched elements and their frames with final coordinates, frame, slot and overlaps, and these values equal what `get_board` returns right after.

**Acceptance Scenarios**:

1. **Given** any board write tool (place, stage, move, position, reorder, frame, arrange, layout, offset, align, distribute, undo, layout restore), **When** it succeeds, **Then** its answer lists each touched card and frame with x, y, w, h, parent frame, slot in that frame, and the overlaps it now has.
2. **Given** a change that resized or moved a frame (for example the frame grew), **When** the answer comes back, **Then** that frame's final state is in it even if the call did not name it.
3. **Given** a write that failed for some elements, **When** the answer comes back, **Then** each failed element has its reason and the others their final state.
4. **Given** the answer of a write, **When** the assistant reads the same elements with `get_board` right after, **Then** the values are identical.

---

### User Story 4 - The board summary in each message matches the real board (Priority: P1)

The master drags cards inside a frame and then asks the assistant to "move the second card of the Tavern". The summary the assistant receives lists the cards of each frame in their real slot order, the same order `get_board` gives.

**Why this priority**: A summary in a different order from the board makes the assistant act on the wrong card.

**Independent Test**: Reorder the cards of a frame by hand, send a message: the digest lists the cards in the new slot order, identical to `get_board`'s order for that frame.

**Acceptance Scenarios**:

1. **Given** a frame whose cards were reordered (by hand or by the assistant), **When** the next message is sent, **Then** the digest lists that frame's cards in slot order, the same as `get_board`.
2. **Given** a turn in which the assistant has already changed the board, **When** it needs the current state later in the same turn, **Then** the write answers (Story 3) give it, and the instructions tell it so instead of relying on the digest.
3. **Given** a large board whose digest must be shortened, **When** cards are dropped from it, **Then** the digest says how many were dropped and which frames they belong to.

---

### User Story 5 - The assistant lays out a frame, a set of cards or a set of frames in one call (Priority: P2)

The master asks "put the Tavern cards in two columns" or "stack these three frames one under the other". The assistant uses one layout call with a target, a mode and a few options, and the cards or frames are placed in the given order, with the container growing to fit.

**Why this priority**: The fixed grid of `board_arrange` covers only one layout. The rest today takes many calls with absolute coordinates.

**Independent Test**: On a test board, run `board_layout` with each mode on a frame, on a set of cards and on a set of frames; check the resulting positions against the expected ones.

**Acceptance Scenarios**:

1. **Given** a frame, **When** the assistant lays it out as a row, a column, a grid with N columns, or a flow that wraps at a given width, **Then** its cards are placed in that pattern in their slot order (or in the order of the given ids), with the given gap and alignment, and the frame grows or shrinks to fit them.
2. **Given** a set of cards or a set of frames, **When** the assistant lays them out, **Then** they are placed in the given order in that pattern, starting from where the first one is (origin "keep") or from given coordinates.
3. **Given** mode "tree", **When** the target's elements are joined by links (arrows), **Then** they are placed in levels that follow the arrows, from the ones with no incoming arrow. Elements with no arrow go after the tree. A loop does not hang or fail.
4. **Given** cardSize "keep", "uniform" or "fit", **When** the layout runs, **Then** cards keep their size, all take the size of the largest, or are sized to their content.
5. **Given** a layout of frames, **When** it runs, **Then** each frame moves with its cards inside it.
6. **Given** a layout, **When** it ends, **Then** the answer is the final state (Story 3) and the result is part of the turn's undo step.

---

### User Story 6 - Placing next to an element aligns with it (Priority: P2)

The master asks for the player version of a handout "right next to" the master version. The assistant places it with `near` and `side` and asks for exact placement, and it lands against that edge, aligned as asked (top, center or bottom for left and right; left, center or right for above and below). If that spot is taken, the assistant is told, or the other elements are pushed away if it asked for that.

**Why this priority**: Placement that shifts away silently looks random and costs correction calls.

**Independent Test**: On a test board, place cards with each side and each align value, with and without an obstacle, with and without push; check positions and the collision report.

**Acceptance Scenarios**:

1. **Given** a reference element and a side, **When** the assistant places or moves an element with `near` and `side` without asking for exact placement, **Then** it behaves as today (placed on that side, moved away from collisions), and the answer gives its final state (Story 3).
2. **Given** a reference element and a side, **When** the assistant places or moves an element with `near`, `side` and exact placement, **Then** the element touches that edge with the standard gap, aligned to the reference by the given `align` (default: start edge).
3. **Given** exact placement and the target spot overlaps other elements, **When** the assistant did not ask to push, **Then** the element goes exactly there and the overlap is listed in the answer.
4. **Given** exact placement, the target spot overlaps other elements and `push` is set, **When** the element is placed, **Then** the overlapping elements are moved away along the same side just enough to clear it, and each pushed element is in the answer.

---

### User Story 7 - The assistant moves, aligns and spaces groups of elements (Priority: P2)

The master asks "move all the enemy cards a bit to the right" or "line up these four frames and space them evenly". The assistant does it in one call, without computing each absolute position.

**Why this priority**: Group moves are common requests and today need one absolute position per element.

**Independent Test**: On a test board, call `board_offset`, `board_align` and `board_distribute` on mixed sets of cards and frames; check final positions.

**Acceptance Scenarios**:

1. **Given** a set of cards and frames, **When** the assistant offsets them by dx, dy, **Then** each moves by exactly that amount and a frame moves with its cards.
2. **Given** a set of elements, **When** the assistant aligns them (left, center, right, top, middle, bottom), **Then** they line up on that edge or center of the set's bounding box.
3. **Given** three or more elements, **When** the assistant distributes them on an axis, **Then** the first and last stay where they are and the space between neighbors is equal.
4. **Given** a card inside a frame moved by offset outside the frame's area, **When** the move ends, **Then** the card stays in its frame and the frame grows to hold it (the move never silently takes a card out of its frame).

---

### User Story 8 - Big frames grow instead of failing (Priority: P2)

The assistant puts 40 cards in one frame. The frame grows as needed. When a result would be too large to be useful on screen, the assistant gets a clear answer with a suggestion (smaller cards, more columns, split the frame), not a failure.

**Why this priority**: A failing call in the middle of a layout leaves the board half done.

**Independent Test**: On a test board, add cards to a frame until it would pass the old 4000 limit; the frame grows and no call fails. Then request a layout far beyond the new limit; the answer suggests an alternative and the board is unchanged.

**Acceptance Scenarios**:

1. **Given** a frame whose content needs more than 4000 units, **When** cards are added or laid out, **Then** the frame grows to fit and the call succeeds.
2. **Given** a request whose result would exceed the board's largest allowed frame size, **When** the assistant calls it, **Then** nothing changes, and the answer states the size needed, the limit, and at least one concrete alternative (card size, columns, or split).

---

### User Story 9 - The assistant can undo its last board change and keep named layouts (Priority: P3)

The master says "no, put it back as it was". The assistant undoes its last board change. The master says "save this layout as 'Combat'" and later "go back to the Combat layout"; the assistant saves and restores it.

**Why this priority**: Useful, but the master can already undo from the screen.

**Independent Test**: Make a board change through the assistant, call `board_undo`: the board equals the state before. Save a named layout, change the board, restore it: positions and frames equal the saved ones.

**Acceptance Scenarios**:

1. **Given** a board change, **When** the assistant calls `board_undo`, **Then** the board returns to the state before that change, through the same undo the master uses on the screen, whether the master or the assistant made that change.
2. **Given** a board, **When** the assistant saves a layout under a name, **Then** it is kept with the campaign, available in later sessions, and the positions, sizes and frame membership of all cards and frames are kept under that name, and saving again under the same name replaces it.
3. **Given** a saved layout, **When** the assistant restores it, **Then** each card and frame still on the board takes its saved place, cards added after the save keep theirs, and the answer lists cards of the layout that are no longer on the board. A restore is part of the turn's undo step.
4. **Given** the saved layouts, **When** the assistant lists them, **Then** it gets their names and when they were saved.

---

### Edge Cases

- A filter that matches nothing returns an empty result that says so, not the whole board.
- An area filter with zero or negative width or height is refused with a reason.
- A layout target with mixed cards and frames: refused with a reason (lay out cards, or frames, not both).
- A layout of cards that belong to different frames: each card stays in its own frame; the layout places them relative to each other, and every frame involved grows to hold its cards.
- A layout or group move on pinned cards: pinned cards are not moved and are listed as skipped.
- `board_distribute` with fewer than three elements: refused with a reason.
- `near` pointing to an element that is part of the same group being moved: refused with a reason.
- Tree mode on elements with no links at all: same result as a row, and the answer says no arrows were found.
- The master changes the board by hand while the assistant's call runs: both changes are applied and neither is lost (spec 007 rule); the answer reflects the final state.
- Undo right after the master moved something by hand: that hand move is what is undone, and the answer says so.
- Undo when there is nothing to undo: the answer says so and nothing changes.
- Restoring a layout saved before a frame was deleted: the frame is not recreated; its cards stay where they are now and are listed.
- Master-only cards keep their mark through every layout and restore, and never appear on the projector.

## Requirements *(mandatory)*

### Functional Requirements

**Bug: text selection**

- **FR-001**: Clicking, shift+clicking and dragging cards and frames on the board MUST select and move them and MUST NOT select text on the page.
- **FR-002**: Text fields on the board (frame title being renamed, note being edited) and the document window MUST keep normal text selection.

**Reads**

- **FR-003**: `get_board` MUST accept optional filters by frame ids, element ids, card kind and rectangular area, combinable, and return only the matching elements, each with x, y, w, h, parent frame, slot in the frame, and the overlaps that involve them.
- **FR-004**: A filtered read MUST NOT be cut: when the match is too large for one answer, it MUST say so and say how to narrow the filter.
- **FR-005**: Unknown ids in a filter MUST be reported by name.
- **FR-006**: The unfiltered full and compact reads MUST keep their current content.

**Write results**

- **FR-007**: Every board write tool MUST return, for each card and frame it touched (including frames that grew, shrank or moved as a result), the final x, y, w, h, parent frame, slot and overlaps, plus the reason for each element that failed.
- **FR-008**: The values in a write answer MUST equal those of a `get_board` read made right after.

**Digest**

- **FR-009**: The board digest MUST list each frame's cards in slot order, the same order `get_board` gives.
- **FR-010**: When the digest is shortened, it MUST say how many cards were dropped and from which frames.
- **FR-011**: The assistant's instructions MUST say that the digest reflects the board at the start of the message, and that within a turn the write answers carry the current state.

**Layout**

- **FR-012**: A new `board_layout` tool MUST lay out a target (one frame, a set of cards, or a set of frames) in a mode: row, column, grid (with a number of columns), flow (wrap at a given width) or tree (levels following links).
- **FR-013**: `board_layout` MUST accept gap, align (start, center, end: start is top for rows and left for columns), cardSize (keep, uniform, fit) and origin (keep, or given coordinates), and place the elements in their slot order or in the order of the given ids.
- **FR-014**: A container (frame) MUST grow or shrink to fit its laid-out content, and a frame laid out MUST move with its cards.
- **FR-015**: `board_arrange` MUST keep its current behavior.

**Relative placement**

- **FR-016**: Placing or moving with `near` and `side` MUST keep today's behavior (collision avoidance) by default. With a new exact-placement option, it MUST put the element against that edge of the reference, with the standard gap, aligned by a new `align` option (start, center, end; default start).
- **FR-017**: With exact placement, on a collision at the target spot, the tool MUST report it (element placed, overlap listed) or, when `push` is set, move the overlapping elements away along that side and list them.

**Group moves**

- **FR-018**: A new `board_offset` tool MUST move a set of cards and frames by dx, dy together. A frame moves with its cards. A card moved past its frame's edge stays in its frame and the frame grows.
- **FR-019**: New `board_align` (left, center, right, top, middle, bottom) and `board_distribute` (horizontal, vertical; equal spacing between first and last) tools MUST act on a set of cards and frames, as in graphic editors.
- **FR-020**: Pinned cards MUST NOT be moved by layout, offset, align or distribute, and MUST be listed as skipped.

**Size limits**

- **FR-021**: Frames MUST grow past 4000 units to fit their cards, up to a new upper limit large enough for at least 60 standard cards in one frame.
- **FR-022**: A request whose result would pass the upper limit MUST change nothing and answer with the size needed, the limit, and at least one concrete alternative (smaller cards, more columns, or split the frame).

**Undo and named layouts**

- **FR-023**: A new `board_undo` tool MUST undo a board change through the same undo groups the master uses on the screen. It MUST undo the last board change, whoever made it (master or assistant), and say in its answer what it undid and who had made it.
- **FR-024**: The assistant MUST be able to save the current board layout under a name, kept with the campaign across sessions, list the saved layouts, and restore one. A restore moves only cards and frames still on the board, leaves cards added later where they are, lists what is missing, and is part of the turn's undo step.

**Cross-cutting**

- **FR-025**: Every new or changed tool MUST change the board through the same board actions the manual controls use, so a result is the same whichever path made it, and each call MUST be part of the turn's single undo step. Hand moves (drag, resize) MUST become undo steps too.
- **FR-026**: The assistant's instructions MUST describe the new tools and when to prefer each one over `board_position` with absolute coordinates.
- **FR-027**: Master-only cards MUST keep their mark through every new tool and MUST never reach the projector or a player view.
- **FR-028**: New tools are for the assistant. Manual controls for them on the screen are out of scope (the master already drags, resizes, arranges and undoes by hand).

### Key Entities *(include if feature involves data)*

- **Element state**: what read and write answers give for one card or frame: id, kind, x, y, w, h, parent frame, slot, pinned, overlaps.
- **Board filter**: frame ids, element ids, kind, area; combined with "and".
- **Layout request**: target (frame, cards or frames), mode, order, gap, align, cardSize, origin, columns or wrap width.
- **Named layout**: a name, when it was saved, and for each card and frame its position, size and parent frame.
- **Undo group**: the existing unit of undo; each assistant call is one.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a check with 20 clicks, shift+clicks and drags on cards and frames, no text on the page is selected, and renaming a frame title still allows selecting its text.
- **SC-002**: On a board with 150 cards and 12 frames, a read of one frame returns only that frame and its cards with coordinates, and is never cut.
- **SC-003**: For every board write tool, the values in its answer equal a read made right after, in 100% of the test cases.
- **SC-004**: After any hand reorder of a frame, the digest's card order for that frame equals `get_board`'s in 100% of the test cases.
- **SC-005**: Each of the layouts the issue names (row, column, grid, flow, tree; stacking and tiling frames) takes one call, against several calls with absolute coordinates today.
- **SC-006**: Moving, aligning or spacing a set of up to 20 elements takes one call.
- **SC-007**: A frame of 60 standard cards is created and laid out with no failed call.
- **SC-008**: After undo or a layout restore, every element that still exists is back at its recorded position, in 100% of the test cases.

## Assumptions

- The new tools are for the assistant only; the master's manual controls stay as they are, except for the selection bug (FR-028).
- Layout, offset, align and distribute keep cards in their frames; taking a card out of a frame stays a `board_move` job.
- "Standard gap" and "standard card" mean the values the board uses today.
- Area filters use board units, the same as x, y, w, h.
- Acceptance runs before any release: server tests on the tools and digest, and a locally built master screen on a copy of a testbench campaign for the selection bug (author decision, 2026-12-13).
- Existing campaigns need no migration: saved boards keep working, and named layouts start empty.
- Named layouts are board data of the campaign, kept with the board; they hold positions only, never document text, so no master-only content is copied into them.
