# Research: Put document blocks and music on the board by hand (spec 007, issue #152)

All findings come from reading the master screen code on 2026-12-13 (master screen 0.34.0, framework 0.122.0).

## R1. One action path for the master and the agent

- **Decision**: every manual control sends the existing board actions (`module.show`, `frame.add`, `frame.update`, `position.set`…) through the session's actions endpoint. The agent tools send the same actions through the same store apply path. No new action type, except the extensions of the `doc` reference below.
- **Rationale**: this already happens today. The canvas "add note" sends `module.show` and "arrange" sends `board.arrange`; the actions endpoint parses them with `parseAction` and applies them with `live.apply`, which reaches the same `applyAction` as the agent tools. FR-006 and SC-003 hold if new controls follow the same pattern.
- **Alternatives**: a separate "manual" endpoint was rejected, because it would make two implementations of the same board change.

## R2. Addressing a block (FR-004, FR-013, Key entity "Block address")

- **Decision**: extend the `doc` card reference with an optional `block`: `{ n, text }`.
  - The existing `anchor` stays the heading the block sits under. When the block sits before the first heading, there is no anchor and the block counts from the top of the document.
  - `n` is the block's position among the addressable blocks directly under that heading, from 0. Addressable blocks are paragraphs, list items, checkbox items, table rows, quotes and images. Blocks under a sub-heading belong to that sub-heading.
  - `text` is a fingerprint: the block's plain text, normalized (lower case, no accents, single spaces), cut to 120 characters. For an image, it is the image path.
- **Resolution** (server, when a card is shown):
  1. If the anchor no longer exists, the card is `missing`. This is the existing flag; the card says so and still opens the document.
  2. Under the anchor, take block `n` if its fingerprint is similar enough to `text` (word overlap ≥ 0.6). Otherwise take the block under the anchor with the best similarity ≥ 0.6.
  3. Otherwise show the heading's whole section, with `fallback: true` in the card content (no warning: the card is still valid, as the author decided).
- **Which elements are blocks** (one rule, for the renderer and the resolver):
  - `p`, `li`, `tr` and `blockquote` are blocks;
  - a `p` inside an `li` or a `blockquote` is not a block (its container is);
  - a `p` whose only content is one image is the image block (one icon, fingerprint = the image path);
  - an image inside text is also a block, after its paragraph;
  - header rows (`thead tr`) are not blocks; body rows are;
  - nested list items are blocks, each on its own;
  - headings are not numbered: they are addressed by `anchor` alone.
- **Numbering scope**: blocks are numbered over the document as the master view renders it, with the parts in order and the master markers removed. The count is continuous across the public and master parts under the same heading. The public view is never numbered for cards.
- **A heading block** is `anchor` with no `block`: the whole section. That is today's section card, so FR-002a needs no new data.
- **Rationale**: the author tied validity to the heading, not to the passage text. The position and the fingerprint together survive rewordings and edits elsewhere in the section.
- **Alternatives**:
  - Line numbers were rejected: they break on any edit above the block.
  - Pure text search was rejected: it fails on identical passages, such as two "Treasure" list items (edge case).
  - Ids stored in the markdown were rejected: they would write into the master's documents.

## R3. Which blocks carry the icon, and how the window knows their address

- **Decision**: the server renderer (`server/src/docs/markdown.ts`, which uses markdown-it) writes `data-block-anchor` and `data-block` (= `n`) on each addressable block element, and on each image it renders. The sanitizer allows these two attributes. The cockpit document window reads them to draw the icons and to build the reference.
- **Rationale**: the same code that numbers blocks for resolution (R2) numbers them for display. A single source avoids drift between client and server counting.
- **Alternatives**: numbering in the browser by walking the DOM was rejected, because it is a second implementation of the same rule.
- **Master-only**: the renderer already splits public and master parts (`RenderedBlock.kind`). A block from a master part produces a card with `master: true` in its content, marked on the card. The board never reaches the projector, which only shows images and the players' view of a fight. FR-008 is enforced by a test on that boundary, plus a test that the public renderers still emit no master part.

## R4. Icon placement and behavior in the document window (FR-001, FR-002b, FR-002c, FR-007)

- **Decision**: only the cockpit document window (`cockpit/modals/document-modal.ts`, which renders through `ms-doc-body`) shows icons. `ms-doc-body` gets an input that is off by default, so the standalone reader is unchanged.
  - With a mouse, the icon shows on hover and on keyboard focus of the block.
  - With touch (`(hover: none)`), every icon is always visible, very faint.
  - Clicking the icon sends `module.show` with the card at the board's current view centre, read from a small root service that the canvas updates (`BoardViewService`).
  - The window stays open. A toast says "added to the board", or "already on the board" when the board already has a card with the same reference.
  - **Duplicates**: `module.show` on an existing card applies the incoming x and y (`actions.ts`), so a second click would move the card. The client therefore compares **by reference only** (the kind is the server's) against the board it holds. When the card is already there, it sends nothing, shows "already on the board", and centres the existing card when the window closes. The same applies to music (R6).
- **Rationale**: the window already sits over the live board, and the cockpit service already sends actions. A server-side duplicate check already exists (`findExistingCard`: same kind and reference); the client only needs the board state it already holds to choose the message.

## R5. Images inside a document (FR-001a, FR-008)

- **Decision**: an image whose source is a campaign image file gets the icon. It sends `module.show` with `ref: { type: "asset", path }`; the server sets the kind (`map` or `battlemap`, R7), so the card is the one `board_place` makes for that image. Images whose source is not a campaign image get no icon.
- **Master-only images**: today a board image card can be opened fullscreen, and the fullscreen viewer can send it to the projector. Any campaign image is allowed: "the master's click is the check".
  - Decision: the image index gains `inPublicText`, true when a public part of a document that is not master-only embeds the image. This is a new flag; `shownToPlayers` stays as it is, so image search does not change.
  - The resolver sets `master: true` on an asset card whose image has `inPublicText` false.
  - The fullscreen viewer opened from a card with `master` hides "project". The projector server cannot know where a request comes from, so this is a client rule, covered by a client spec.
  - Projecting the same image from elsewhere (reader, image search) is unchanged and outside this story.

## R6. Music on the board by hand (Story 2, FR-005)

- **Decision**: `ms-music-result` (library list, search results and cards) and the music dock (now playing) get an "add to board" button. It sends `module.show` with `kind: "music"` and `ref: { type: "track", trackId, title }` at the board view centre.
  - The button is hidden when music is off or no cockpit session is open.
  - When the board is not on screen (for example on the `/music` page), the card goes to the last known view centre and the toast says "added to the board".

## R7. Card kinds of cards added by hand (FR-009b, SC-003)

- **Cause**: `board.ts` `docKind()` maps only the fixed folder names `NPCs`, `Players`, `Enemies`, `Items`, `World`, `Lore` and `Plot`. Any other folder falls back to `plot`, so the card has no "fight" button. The agent instead checks `categories.kindOf(path)`.
- **Decision**: the actions endpoint normalizes the kind of every `module.show` that comes from the client, in one shared helper (`doc-kind.ts`) used by the endpoint and by `board_place`:
  - `doc` reference: by `categories.kindOf(path)`. `npc`, `enemy`, `item`, `location`, `lore`, `pc` and `plot` map to the same kind. `session` maps to `plot` (`ACCEPTED_KINDS` lets a session be both `pc` and `plot`; `plot` is the tie-break). `other` maps to `plot`, as the client does today.
  - `asset` reference: `battlemap` when the image's category is Battlemap (the rule `board_place` applies), otherwise `map`.
  - The client may keep sending its guess, because the server corrects it. `docKind()` is deleted from the client.
- **Rationale**: the campaign's categories live on the server; one rule, one place.

## R8. Rows of the inventory marked "to verify"

- **Frame color**: already there. The selection bar's color sends `frame.update` for frames.
- **Scene (`scene_set`)**: missing. The scene strip on the board and the session window only show the place, moment and summary. Following the author's rule (missing becomes a Story 3 control), the scene strip gets an edit control that sends `position.set`.
- **Reorder inside a frame (`board_reorder`)**: missing as an explicit action. Dragging moves a card, but the frame's slot order, which "arrange" uses, does not change. Decided (author, 2026-12-13): when "arrange" runs on a frame, the order follows the cards' current reading order (top to bottom, then left to right). Dragging is the manual reorder, with no new button. Implementation: before re-flowing a frame, "arrange" sorts its cards by position (the same `frame.reorder` order the agent can set). The agent's explicit `board_reorder` still repositions the cards, so its order is also the reading order.

## R9. Card actions and content at every zoom (Story 4, FR-014–016)

- **Today**:
  - `detailLevel(zoom)` gives icon below 0.45, compact below 0.55, otherwise full.
  - Text grows with `textScale = min(2.6, max(1, 1/zoom))`.
  - "Play" sits in the header and "fight" in a footer row, both in the flow, at a fixed board size (24 and 32 px). Zoomed out, they shrink on screen and the growing text pushes them out.
- **Decision**:
  - The actions move out of the text flow into an action layer positioned on the card's bottom-right corner.
  - The layer is sized by `--inv-zoom` (1 / zoom), so buttons are a constant 28 px on screen at every zoom, on every card.
  - The text area reserves the layer's space and is cut with an ellipsis or line clamp. It never covers or pushes the layer.
  - Content per level, as decided by the author:
    - icon level: kind icon, title, portrait;
    - compact level: also subtitle and a short summary (3 lines);
    - full level: everything, stats included.
- **Physical limit**: zoom goes down to 0.1. There, a minimum-size card (120×72 board px) is 12×7 px on screen and cannot hold a 28 px button.
  - Decided (author, 2026-12-13): when the card on screen is smaller than the action layer (card width × zoom < 28 px plus padding, or height likewise), the layer is hidden. Buttons never overhang the card.
- **Alternatives**:
  - Raising the minimum zoom was rejected without asking: it changes how far the master can see.
  - Giving cards a minimum on-screen size was rejected: cards would overlap when zoomed out.

## R10. Toolbar grouping (FR-011, SC-006)

- **Decision**:
  - Toolbar groups: view (zoom out, zoom %, zoom in, fit, go to highlight) | add (sheet, note, **new frame**) | layout (arrange, minimap).
  - The selection bar gains **new frame** for selected cards. The scene edit lives on the scene strip, not the toolbar.
  - New always-visible toolbar controls: 1 (new frame). The SC-006 limit of +3 holds.
