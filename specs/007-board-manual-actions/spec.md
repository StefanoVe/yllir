# Feature Specification: Put document blocks and music on the board by hand

**Feature Branch**: `007-board-manual-actions`

**Created**: 2026-12-13

**Status**: Draft

**Input**: User description: "https://github.com/StefanoVe/yllir/issues/152": Cockpit toolbar: expand the tools to match what the agent can do through MCP. Author priority (2026-12-12): the main need is to add **music cards** and **sections of a document** to the board by hand; the rest of the toolbar expansion is secondary and follows an inventory.

## Clarifications

### Session 2026-12-13

- Q: What does a card made from a heading hold? → A: the heading with its whole section, the same as today's section cards. Every other block gives just that block.
- Q: When the source document changes later, does the card follow it? → A: it follows the live document, like section cards today. If the passage is gone, the card says so (FR-013).
- Q: Which views offer the "add to board" icon? → A: only the document window opened from the board (cockpit). The standalone reader is out of scope.
- Q: When a passage on the board is reworded in its document, does its card still find it? → A: yes (B). The link is on the heading the passage sits under, not on the passage's text: the card stays valid as long as that heading exists. Under it, the passage is found by its place and mostly-same text.
- Q: Where on the board does a card added by hand appear? → A: always in the middle of the current view, like "add note" today.
- Q: After adding a passage, does the document window stay open? → A: yes; a short "added to the board" message confirms each click, so several passages can be added in a row.
- Q: Where do the remaining board controls (such as "new frame") take their cards from? → A: from the cards already selected on the board, like pin, link and delete today; with nothing selected they do the empty version (for example an empty frame in the middle of the view). No picker. (Answers issue open question 2.)
- Q: Do fight actions stay in the combat panel or also go on the board? → A: starting a fight stays where it is (the card's "fight" button and the combat panel), not in the toolbar. No "add to the fight" control is needed (author, 2026-12-13, correcting an earlier reading). What is needed: a creature or character added by hand must become a creature or character card, with its "fight" button, from which a fight can start. Today it comes out as a generic card. (Answers issue open question 3.)
- Q: Does this story stay separate from #54 (master screen parity with terminal operations)? → A: #54 is not needed and the author is closing it. This story stands alone. (Answers issue open question 4.)
- Q: On a touch screen (no hover), how does the "add to board" icon appear? → A: always visible, very faint, next to every block.
- Q: What happens with images and maps inside a document? → A: they get the icon too, and it puts on the board an image card, the same card the agent places for an archive image.
- Q: Is the inventory confirmed? → A: yes (A), with music cards (Story 2) and image cards (images inside documents, FR-001a) added by hand as part of it. Rows "to verify" become Story 3 controls if they turn out to be missing. `sheet_create` and `sheet_update` stay agent-only.
- Q: At the farthest zooms a card can be smaller on screen than its buttons: what then? → A: when the card itself is smaller on screen than the button, the button may be hidden (author, 2026-12-13, during planning).
- Q: How does the master reorder the cards inside a frame? → A: by dragging them; "arrange" then keeps the order the master gave, with no new button.
- Q: How big are a card's action buttons on screen? → A: always the same size on screen, at every zoom.
- Q: At the farthest zoom, are the action buttons shown on every card? → A: yes, always, on every card, at every zoom.
- Q: Does the review cover only where the buttons sit, or also what the card shows at each zoom? → A: both: what a card shows at each zoom (title, summary, portrait, stats) is redesigned together with the buttons.
- Q: What does a card show at each zoom level? → A: farthest = kind icon, title and the portrait if there is one; middle = also subtitle and a short summary; nearest = everything, stats included.

## Context (from the issue and the current screen)

- Author decision (2026-12-12): the goal is not full parity with the agent. Add a manual control only for an action that today only the assistant can do **and** that makes sense by hand. Read-only and research tools stay agent-only.
- The cockpit already sends the master's manual board actions through the same board actions the agent tools use (for example, "add note" and "arrange" send the same actions as `board_place` and `board_arrange`). New controls must keep doing that.
- Today a document card can show a whole document or one heading's section. No other block of a document (paragraph, list item, checkbox, table row) can be shown as a card, by the agent or by hand.
- A document card is read from the live document every time it is shown, so today a section card follows later edits of its source.
- The projector only shows images and the players' view of a fight. Text cards from the board never reach it.

### Inventory: agent tool → manual entry point (confirmed by the author, 2026-12-13)

| Agent tool | Manual entry point today | Decision |
|---|---|---|
| `search_docs`, `read_doc`, `plot_neighbors`, `list_maps`, `find_images`, `search_music`, `session_outline`, `get_board`, `find_battle_map` | n/a (read-only or research) | Agent-only (author decision) |
| `board_place` / `board_stage`, whole document | Toolbar "add sheet" | There, but **broken for creatures and characters**: the card kind is guessed from fixed English folder names, so in a campaign whose folders are named otherwise a creature comes out as a generic card without the "fight" button → fix (Story 3) |
| `board_place` / `board_stage`, document section | None | **Missing → reader block icon (Story 1)** |
| `board_place`, music card | None | **Missing → "add to board" on music (Story 2)** |
| `board_place`, note | Toolbar "add note" | Already there |
| `board_place`, image or map | Drop an image file on the board | Already there; images shown inside a document also get the icon (Story 1, FR-001a) |
| `board_remove` | Selection bar "delete", Delete key | Already there |
| `board_highlight` | Selection bar, H key | Already there |
| `board_pin` | Selection bar, P key | Already there |
| `board_link` | Selection bar "link" | Already there |
| `board_frame` (create a frame, put cards in it) | None (titles can be renamed in place; cards can be dropped into an existing frame) | **Missing → toolbar or selection bar (Story 3)** |
| `board_frame` (rename, recolor) | Rename in place; color from the selection bar (verified 2026-12-13) | Already there |
| `board_arrange` | Toolbar "arrange" | Already there |
| `board_move`, `board_position` | Drag, resize | Already there |
| `board_reorder` | Dragging moves a card, but the frame's order (used by "arrange") does not change (verified 2026-12-13) | Missing → Story 3: "arrange" keeps the order the master dragged (author, 2026-12-13); no new button |
| `sheet_create`, `sheet_update` | None | Agent-only: they write campaign canon, which goes through the assistant's write cycle |
| `scene_set` | None: the scene strip and the session window only show the scene (verified 2026-12-13) | **Missing → edit control on the scene strip (Story 3)** |
| `ledger_note`, `ledger_update`, `ledger_remove` | Ledger panel on the board | Already there |
| `combat_start`, other `combat_*`, `battle_map_set`, `battle_move`, `combat_card_set` | "Fight" button on a card, combat panel and battle screen | Stay where they are (author, 2026-12-13) |
| `music_play`, `music_stop` | Music player, play button on a music card | Already there |
| `open_source` | Selection bar "open" | Already there |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - A block of a document becomes a board card (Priority: P1)

During a session the master reads a document in the screen (a place, a character, a session scene) and wants one passage on the board: the description of a room, one line of dialogue, an item in a list, a row of a loot table. They hover the passage, see a small faint icon next to it, click it, and the passage appears on the board as a card that names its document and its position. Clicking "open" on the card brings back the document at that passage. They did not type a request.

**Why this priority**: It is the author's main need. Asking the agent for a passage costs time and words during play; doing it by hand is one click.

**Independent Test**: Open a test campaign document in the reader, click the icon of a paragraph, a heading, a list item and a table row; each time one card appears on the board with that passage and a link back to it.

**Acceptance Scenarios**:

1. **Given** a document open in the reader, **When** the master hovers or focuses a block (heading, paragraph, list item, checkbox, table row, quote), **Then** a small semi-transparent "add to board" icon appears next to that block only, and disappears when the pointer or focus leaves it.
2. **Given** that icon, **When** the master clicks it (or presses Enter on it), **Then** a card with that block appears on the board within one second, shows which document it comes from, the document window stays open, and a short "added to the board" message in the campaign language confirms it.
3. **Given** the icon of a heading, **When** the master clicks it, **Then** the card holds the heading with its whole section (up to the next heading of the same or a higher level), like today's section cards.
4. **Given** a card made from a block, **When** the master opens it, **Then** the document opens at that block.
5. **Given** a card made from a block, **When** the master or the agent later changes the source document, **Then** the card shows the current text of that block the next time the board shows it (it follows the source, it keeps no snapshot).
6. **Given** a card made from a block, **When** the agent reads the board, **Then** it sees that card as a card from that document and position, like one it placed itself, and can move, frame, link or remove it.

---

### User Story 2 - Music goes on the board by hand (Priority: P1)

While looking for a track for the next scene, the master finds the right one in the music library or in the player and puts it on the board with one click, as a music card they can start from the board later. The agent gets the same card as if it had placed it.

**Why this priority**: The second half of the author's main need: music cards are today made only by the agent.

**Independent Test**: With the music library available in a test campaign, use "add to board" on a search result and on the track that is playing; each time one music card appears on the board and plays from its button.

**Acceptance Scenarios**:

1. **Given** a track in the music library list or in search results, **When** the master uses its "add to board" control, **Then** a music card for that track appears on the board, with its title.
2. **Given** the track that is playing in the player, **When** the master uses "add to board" in the player, **Then** a music card for that track appears on the board.
3. **Given** a music card added by hand, **When** the master presses its play button, **Then** the track plays, exactly as with a music card placed by the agent.
4. **Given** the music library is not available (not installed or not set up), **When** the master looks at the player and the reader, **Then** no "add to board" control for music is shown, and nothing fails.

---

### User Story 3 - The few board actions still missing by hand (Priority: P3)

The master groups cards into a new frame by hand, and a creature they add by hand comes out as a creature card from which they can start a fight: they select cards and choose "new frame", or create an empty frame from the toolbar, and give it a title. Any other action that the inventory finds missing gets a control in the same place and style. The toolbar stays short: related controls are grouped, and the less frequent ones sit in a menu.

**Why this priority**: The author calls it secondary. The inventory shows that most of the agent's board actions are already reachable by hand.

**Independent Test**: Select three cards, choose "new frame", type a title: the three cards are in a new frame with that title; the agent's board read shows the same frame as if it had made it.

**Acceptance Scenarios**:

1. **Given** one or more selected cards, **When** the master chooses "new frame", **Then** a frame is created around those cards, its title is ready to type, and the cards are inside it.
2. **Given** no selection, **When** the master chooses "new frame" from the toolbar, **Then** an empty frame appears in the middle of the view with its title ready to type.
3. **Given** a campaign whose creature folder is not named "Enemies" (for example a campaign in Italian), **When** the master adds a creature sheet with "add sheet", **Then** the card is a creature card with its "fight" button, the same card the agent would place, and pressing "fight" starts a fight with that creature.
4. **Given** a character (non-player) sheet added by hand, **When** it appears on the board, **Then** it is a character card with its "fight" button, as when the agent places it.
5. **Given** every new control, **When** the master uses only the keyboard, **Then** they can reach it, read its name (aloud with a screen reader too) and use it, in Italian and in English.

---

### User Story 4 - Card actions stay usable at every zoom (Priority: P2)

Added by the author (2026-12-13): the card's look and its actions need a review. Today a card changes with the zoom: its text grows when zoomed out, the summary and stats come and go, and its buttons (the "fight" button, the music "play" button) sit in the flow of the text, at a fixed size. Zoomed out, they shrink or get pushed out of sight. The actions must belong to the card, not to its text, so that at every zoom level they stay fully visible and usable.

**Why this priority**: The cards made by hand in Stories 1–3 (creatures to fight, music to play) are only useful if their buttons can be pressed at the zoom the master is using during play.

**Independent Test**: Put a creature card and a music card on the board; zoom from the farthest to the nearest level in steps; at each step the "fight" and "play" buttons are fully visible, the same size on screen, and work.

**Acceptance Scenarios**:

1. **Given** a creature card and a music card, **When** the master zooms to any level at which the card is at least as large on screen as its buttons, **Then** each card's action buttons are fully visible, not cut, not covered by text and not pushed outside the card.
2. **Given** any zoom level, **When** the master looks at a card's action buttons, **Then** they keep the same position on the card and the same size on screen.
3. **Given** a long title or summary, **When** the text grows because the board is zoomed out, **Then** the text is cut or shortened, never the buttons.
6. **Given** each zoom level, **When** the master looks at a card, **Then** it shows the content decided for that level (FR-016), and moving between levels never hides the actions.
4. **Given** the farthest zoom, where a card shows only its icon and title, **When** the master looks at the card, **Then** its action buttons are shown without hovering or selecting it, as long as the card is at least as large on screen as a button. Below that, they are hidden.
5. **Given** any card action, **When** the master uses only the keyboard, **Then** it is reachable and has a name in Italian and English, as today.

---

### Edge Cases

- A block inside the master-only part of a document: the card is marked master-only and never leaves the master's board (FR-008).
- The same block is added twice: no duplicate; the confirmation says it is already on the board, and the existing card is brought into view and briefly highlighted on the board.
- The passage is reworded but its heading is still there: the card stays valid and shows the passage found under that heading, by its place and mostly-same text.
- The passage cannot be found under a heading that still exists (deleted, or rewritten beyond recognition): the card stays valid, shows that heading's section and opens the document at the heading.
- The heading the passage sat under no longer exists (deleted or renamed): the card says its source passage is no longer in the document and still opens the document. It does not fail or disappear without notice.
- A passage before the first heading, or in a document with no headings: the card is linked to the document itself, and the same rules apply with the document in place of the heading.
- A document with two identical passages (for example two "Treasure" list items): each card points to its own one.
- Very long blocks (a long table, a long paragraph): the card shows a summary and the whole block on open, like section cards today.
- Images and maps inside a document: they get the icon too, and it makes an image card (the same card the agent places for that image), not a block card. An image that is not a campaign image the board can show gets no icon. An image in the master-only part keeps the master-only mark (FR-008).
- Other blocks that are not text (horizontal rules, empty lines): no icon.
- The standalone reader (outside the cockpit) shows no icon: only the document window opened from the board offers it.
- Touch screens (no hover): the icons are always visible, very faint, next to every block. One tap on an icon adds its block.
- The agent is working on the board at the same moment: the manual card and the agent's actions are both applied, and neither is lost.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The document window opened from the board MUST show, for each addressable block of a document (heading, paragraph, list item, checkbox item, table row, quote), a small semi-transparent "add to board" control on hover and on keyboard focus, and only for that block. On a touch screen (no hover) the icons MUST instead be always visible, very faint, next to every block.
- **FR-001a**: Images and maps shown inside the document MUST also offer the control, and using it MUST put on the board the same image card the agent places for that image.
- **FR-002**: Using that control MUST put on the board one card made from that block, linked to its document and its position in the document, with the same kind of result as the agent placing a document section.
- **FR-002a**: A card made from a heading MUST hold the heading with its whole section. A card made from any other block MUST hold only that block.
- **FR-002b**: A card added by hand (block or music) MUST appear in the middle of the current board view, as "add note" does today.
- **FR-002c**: After adding a block, the document window MUST stay open and show a short confirmation in the campaign language, so the master can add several blocks in a row.
- **FR-003**: A block card MUST open its document at that block.
- **FR-004**: The board MUST be able to hold a card for any addressable block, not only for a heading's section, and the agent MUST be able to read, place, move, frame, link and remove such cards like any other card.
- **FR-005**: The music library list, search results and the player MUST offer "add to board" for a track, which puts a music card for that track on the board. It MUST be hidden when the music library is not available.
- **FR-006**: Every manual action MUST change the board through the same board action the matching agent tool uses, so a manual card and an agent card for the same content are the same card, and the board state is the same whichever path made it.
- **FR-007**: Adding a block or track that already has a card on the board MUST NOT make a duplicate: the confirmation says it is already on the board, and the existing card is brought into view on the board (once the document window is closed, for a block).
- **FR-008**: A card made from a block of the master-only part of a document MUST carry that mark, MUST stay on the master's board only, and MUST never be sent to the projector, a player view, the public encyclopedia, an image service, a web search or a reviewer of player-facing text.
- **FR-009**: The master MUST be able to create a frame by hand, around the selected cards or empty, and title it at once.
- **FR-009a**: New board controls MUST act on the cards currently selected. With nothing selected they MUST do their empty version, and MUST NOT open a picker.
- **FR-009b**: A document added by hand (from "add sheet" or from the document window) MUST become the same kind of card the agent would place for it, decided by the document's category in the campaign and not by fixed folder names. In particular a creature or character MUST become a creature or character card with its "fight" button, from which a fight can start.
- **FR-009c**: After the master drags cards inside a frame, "arrange" on that frame MUST keep the cards in the order they were dragged into (top to bottom, then left to right), with the same result as the agent reordering that frame.
- **FR-010a**: The master MUST be able to edit the scene (place, moment, summary) by hand from the scene strip of the board.
- **FR-010**: Any other agent board action that the confirmed inventory marks "missing and makes sense by hand" MUST get a manual control in the toolbar or the selection bar.
- **FR-011**: The toolbar MUST stay readable: related controls grouped with separators, and the less frequent ones moved into a menu, rather than one long row.
- **FR-012**: Every new control MUST have a tooltip and an accessible name in Italian and English, MUST be reachable and usable with the keyboard alone, and MUST follow the look of the master screen.
- **FR-013**: A block card MUST be linked to the heading its block sits under (or to the document, when there is no heading above it). It MUST stay valid as long as that heading exists, and find its block under it by place and mostly-same text, falling back to the heading's section when the block is not found. When the heading no longer exists, the card MUST say so in the campaign language and still open its document.
- **FR-014**: The actions of a card (today "fight" and "play", plus any added by this feature) MUST be placed relative to the card itself, not in the flow of its text. They MUST be shown on every card at every zoom level the board allows, fully visible and usable, at the same size on screen whatever the zoom. The one exception: when the card itself is smaller on screen than a button, its buttons MAY be hidden.
- **FR-015**: When zooming changes how much text a card shows, the text MUST give way (cut or shortened), never the card's actions.
- **FR-016**: What a card shows at each zoom level (kind icon, title, subtitle, summary, portrait, stats) MUST be redesigned together with its actions, and decided per level, so the card stays readable and its actions stay visible at every level. Decided (author, 2026-12-13): farthest zoom = kind icon, title and the portrait if there is one; middle = also subtitle and a short summary; nearest = everything, stats included.

### Key Entities *(include if feature involves data)*

- **Block card**: a board card made from one block of a document. It knows its document, the block's position, whether the block is master-only, and shows the current text of that block (it follows the source). A heading block covers its whole section.
- **Block address**: a way to name one block of a document (heading, paragraph, list item, table row…) made of the heading the block sits under (or the document itself) plus the block's place and text under that heading. The heading decides whether the card is valid. Place and text find the block, tolerating small rewordings.
- **Music card**: a board card for one track of the music library, with its title and a play control (it exists today. Only the manual way to make one is new).
- **Frame**: a titled, optionally colored group of cards on the board (exists today. Only manual creation is new).
- **Inventory**: the table agent tool → manual entry point → decision, recorded on issue #152.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: The master puts any passage of an open document on the board in one click (or one key press), with no request typed to the assistant.
- **SC-002**: The master puts a track from the music library or the player on the board in one click.
- **SC-003**: For each manual action in this feature, the board after the manual action and the board after the matching agent action on a copy of the same campaign are identical, apart from ids and positions.
- **SC-004**: In a test campaign with seeded master-only blocks, 0 master-only cards or texts reach the projector or any player-facing view.
- **SC-005**: 100% of new controls have an Italian and an English name and tooltip, and can be reached and used with the keyboard alone.
- **SC-006**: The toolbar shows no more always-visible controls than today plus three.
- **SC-006a**: At each of at least five zoom levels from the farthest to the nearest, 100% of the actions of a creature card and a music card are fully inside the visible card and can be clicked, whenever the card is at least as large on screen as its buttons. Smaller cards may show no buttons.
- **SC-007**: The inventory with a decision for every agent tool is recorded on issue #152 and confirmed by the author (done 2026-12-13), and every "to verify" row is checked during planning.

## Assumptions

- The inventory above was confirmed by the author on 2026-12-13 and answers open question 1 of the issue. Rows marked "to verify" are checked during planning; any that turn out missing become Story 3 controls.
- Decided (author, 2026-12-13, open question 2): new board controls act on the current selection, as the selection bar already does. With nothing selected they do the empty version (for example "new frame" makes an empty frame). There is no picker.
- Decided (author, 2026-12-13, open question 3): starting a fight and the other fight actions stay in the combat panel and on the card's "fight" button, not in the toolbar. There is no "add to the fight" control. A creature or character added by hand must be a creature or character card with its "fight" button (FR-009b).
- Decided (author, 2026-12-13, open question 4): #54 is not needed and is being closed by the author. This story covers only the board, the document window and music entry points in the cockpit.
- `sheet_create` and `sheet_update` stay agent-only: they write campaign canon, which goes through the assistant's write cycle with its checks. A block card is a view of a document, not a copy into the canon.
- A place's music entry (the verified links that the music search writes in the master-only part of a sheet) is a block like any other: its icon makes a master-only block card. Turning such a link into a playable music card is out of scope unless the link is a track of the music library.
- Images inside a document become image cards from the document window (author, 2026-12-13). Images that are not shown in a document keep their existing path onto the board (dropping a file).
- Tests: client specs for each new control (click or key → expected board action) and a server test that the manual path and the agent path give the same board state, both run before release on a copy of a testbench campaign. Neither needs a published release.
- The master-screen UI work follows the `frontend-design` and `dashboard-design` skills.
