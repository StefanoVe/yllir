# Feature Specification: Dedicated toolbar buttons to add each kind of card

**Feature Branch**: `008-toolbar-card-kinds`

**Created**: 2026-12-13

**Status**: Draft

**Issue**: #156

**Input**: User description: "servono, nella toolbar in basso a sinistra, pulsanti dedicati per aggiungere vari tipi di card" (the bottom-left toolbar of the board needs dedicated buttons to add the various kinds of card).

## Clarifications

### Session 2026-12-13

- Q: Which kinds get an always-visible button? → A: creature, character, place and music; every other kind goes into a "more kinds" menu. Spec 007's cap (SC-006) is raised for this: the add group grows by five controls (four kinds plus the menu).
- Q: What happens to the generic "add sheet" button? → A: it stays as it is, a search over every document.

## Context (from the current screen, master screen 0.35.1)

- The board toolbar (bottom left) has three groups: zoom (out, value, in, fit all, go to highlight) · add ("add sheet", "add note", "new frame") · arrange and minimap.
- "Add sheet" opens one search over **every** document of the campaign. Since 0.35.1 each result shows its kind icon, and the card it makes has the kind decided by the document's category (spec 007, FR-009b). There is no way to say up front "I want a creature" and see only creatures.
- Other kinds of card reach the board by other paths only: music from the music dock and search results, images by dropping or pasting a file or from the document window, passages from the document window (spec 007). None of them starts from the toolbar.
- The kinds of card the board knows today: character (non-player), player character, creature, place, item, lore, map, battle map, plot, music, image, note.
- Spec 007 set a limit: the toolbar shows no more than three always-visible controls above its 0.34 state (SC-006), and less frequent controls go into a menu (FR-011). "New frame" already used one of the three.
- Creating a new sheet (`sheet_create`) stays agent-only (spec 007 inventory): these buttons put **existing** content on the board, they never write canon.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Add a card of a chosen kind from the toolbar (Priority: P1)

During a session the players attack: the master wants the creature on the board now. They press the "creature" button in the toolbar, a search opens that lists only the campaign's creatures, they type two letters, press Enter, and the creature card (with its "fight" button) appears in the middle of the view. The same goes for a character, a place or an item.

**Why this priority**: It is the request. Picking from the whole campaign is slow during play; picking from one kind is one button and a few letters.

**Independent Test**: In a testbench campaign copy, press each document-kind button; the search lists only documents of that kind; choosing one puts on the board a card of that kind in the middle of the view, identical to the one "add sheet" or the agent would place.

**Acceptance Scenarios**:

1. **Given** the board, **When** the master presses a document-kind button (for example "creature"), **Then** a search opens, titled with that kind, listing only the campaign documents of that kind, with the input focused.
2. **Given** that search, **When** the master chooses a result (click or Enter), **Then** a card of that kind for that document appears in the middle of the current view and the search closes.
3. **Given** a campaign with no document of that kind, **When** the master presses its button, **Then** the search says, in the campaign language, that there is no such document yet, and nothing fails.
4. **Given** a document already on the board, **When** the master chooses it again, **Then** no duplicate is made: the existing card is brought into view and briefly highlighted, as in spec 007 (FR-007).
5. **Given** the kind of a document is decided by its category in the campaign, **When** folders are named in another language (for example Italian), **Then** the kind buttons still list the right documents.

---

### User Story 2 - Music and images from the toolbar too (Priority: P2)

The master wants a track or an archive picture on the board without leaving the board for the music dock or a document. They press the "music" button and get the music library search; the "image" button lets them choose a campaign image or upload one. The card is the same one the existing paths make.

**Why this priority**: These kinds already have a manual path (spec 007); the toolbar only makes them reachable from one place.

**Independent Test**: With the music library set up in a test campaign, press "music", search, choose a track: a music card appears in the middle of the view and plays from its button. Press "image", choose a campaign image: an image card appears.

**Acceptance Scenarios**:

1. **Given** the music library is available, **When** the master presses "music" and chooses a track, **Then** a music card for it appears in the middle of the view, the same card the music dock makes.
2. **Given** the music library is not available, **When** the master looks at the toolbar, **Then** the "music" button is not shown.
3. **Given** the master presses "image", **When** they choose a campaign image or a file from the computer, **Then** an image card appears in the middle of the view, the same card a dropped file or the agent makes.

---

### User Story 3 - The toolbar stays short (Priority: P1)

The kind buttons must not turn the toolbar into a long row. The most used kinds are one click away; the others are one click more, in a menu that opens from the same group.

**Why this priority**: Spec 007 set a cap on visible controls; the toolbar is used during play, at a glance.

**Independent Test**: Count the always-visible controls of the toolbar before and after; check every kind is reachable in at most two clicks and by keyboard alone.

**Acceptance Scenarios**:

1. **Given** the toolbar, **When** the master looks at it, **Then** the add group shows "add sheet", the creature, character, place and music buttons, "more kinds", "add note" and "new frame", and nothing else is added to the other groups.
2. **Given** the "more kinds" menu, **When** the master opens it with the mouse or the keyboard, **Then** every other kind is listed with its icon and name, and choosing one behaves as its dedicated button.
3. **Given** any kind button, **When** the master hovers or focuses it, **Then** its tooltip and accessible name say what it adds, in Italian and English, with the same icon the card of that kind shows on the board.

---

### Edge Cases

- A kind with no documents in the campaign: the button is still shown (the master learns the kind exists) and the search says there is nothing yet; it does not offer to create one.
- A document whose category maps to no known kind: it appears only in the generic "add sheet" search, as today, and becomes the same card it does today.
- Master-only documents and images: they can be added (the board is the master's), and they keep the master-only mark of spec 007 (FR-008); they never reach the projector.
- Player characters and characters: listed under their own kind, each with the card the agent would place (the "fight" button where it exists today).
- Maps and battle maps: a map is an image card; a battle map card keeps the behaviour it has today.
- The search is open and the agent changes the board: the manual card and the agent's change are both applied.
- Small windows: when the toolbar does not fit, the less frequent kinds stay in the menu rather than wrapping or being cut.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The add group of the board toolbar MUST offer a dedicated button for each kind of card chosen as frequent, and a "more kinds" menu for every other kind the master can add by hand.
- **FR-002**: A document-kind button (character, player character, creature, place, item, lore, plot, map, battle map) MUST open the board's document search restricted to documents of that kind, with its title naming the kind and the input focused.
- **FR-003**: Which documents belong to a kind MUST be decided by the same rule that decides the card kind (the document's category in the campaign, spec 007 FR-009b), never by fixed folder names.
- **FR-004**: Choosing a result MUST put on the board, in the middle of the current view, the same card the generic "add sheet" and the agent would place for that document, through the same board action.
- **FR-005**: The "music" kind MUST open the music library search and put the chosen track on the board as a music card; it MUST be hidden when the music library is not available. The "image" kind MUST let the master choose a campaign image or upload a file, and put an image card on the board. The "note" button keeps its current behaviour.
- **FR-006**: The kinds shown as dedicated, always-visible buttons MUST be creature, character, place and music (music only when the music library is available). Every other kind the master can add by hand (player character, item, lore, plot, map, battle map, image) MUST be in the "more kinds" menu. This raises spec 007's cap (SC-006) by five controls (author, 2026-12-13).
- **FR-007**: The generic "add sheet" button MUST stay as it is: a search over every document of the campaign (author, 2026-12-13).
- **FR-008**: Adding content already on the board MUST NOT make a duplicate: the existing card is brought into view and briefly highlighted.
- **FR-009**: Every new button and menu entry MUST have a tooltip and an accessible name in Italian and English, MUST be reachable and usable with the keyboard alone, and MUST use the icon of that kind on the board (`module-kinds`), so the button and the card look the same.
- **FR-010**: No button MUST create a new sheet or write campaign canon: they only place existing content.
- **FR-011**: Master-only content added through these buttons MUST keep its master-only mark and MUST never be sent to the projector or any player-facing view.

### Key Entities

- **Card kind**: one of the kinds the board knows (character, player character, creature, place, item, lore, plot, map, battle map, music, image, note), with its icon and its name in each language. Already exists; this feature uses it to label buttons and filter the search.
- **Kind-filtered search**: the existing "add sheet" search, restricted to one kind. Not a new data store.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: From the board, the master puts a card of any document kind on the board in one button press, a few letters and Enter, without seeing documents of other kinds.
- **SC-002**: Every kind the master can add by hand is reachable from the toolbar in at most two clicks (or two key presses after focusing the toolbar).
- **SC-003**: For each kind, the card placed from its button and the card the agent places for the same content on a copy of the same campaign are identical, apart from ids and positions.
- **SC-004**: In a campaign whose folders are not named in English, 100% of the documents listed under each kind button are of that kind, and 0 are missing.
- **SC-005**: 100% of new buttons and menu entries have an Italian and English name and tooltip and work with the keyboard alone.
- **SC-006**: The toolbar shows at most five always-visible controls more than in master screen 0.35.1 (four kind buttons and the "more kinds" menu), and none outside the add group.
- **SC-007**: In a test campaign with seeded master-only documents and images, 0 of them reach the projector or a player view after being added from the toolbar.

## Assumptions

- "Various kinds of card" means the kinds the board already knows; no new kind of card is introduced.
- A kind button places existing content only. Making a new sheet from the board stays with the assistant (spec 007 inventory: `sheet_create` is agent-only).
- The kind search reuses the "add sheet" search (results with kind icon, keyboard navigation), restricted to one kind.
- "Note" and "new frame" keep their current buttons and behaviour.
- The music search reuses the music library search of the music dock; the image choice reuses the existing upload path plus a list of the campaign's images.
- Tests: client specs for each button (press → filtered list → expected board action) and a check that the manual and agent paths give the same board state, run on a copy of a testbench campaign before release. No published release is needed.
- The master-screen UI work follows the `frontend-design` and `dashboard-design` skills.
