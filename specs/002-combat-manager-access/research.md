# Research: Combat Manager Access and Creature Cards

All findings come from reading `master-screen/client/src/app/cockpit/` on 2026-12-12. Nothing external was needed.

## R1 — Why the old panel appears after a reload, and the fix

- **Finding**:
  - `CombatOverlayService.sync()` opens the overlay only when a combat goes from inactive to active within the same session.
  - After a reload, the first `sync()` sees `previous === null`, records `wasActive`, and does not open the overlay. This is intended, so that a reload does not force the view open.
  - The board header shows a "Combat" pill while `state.combat` exists. That pill toggles `panel = 'combat'`, which renders `CombatView` (`board/combat.*`), a table-only view from before the overlay.
  - `board.ts` (lines ~104–121) also auto-opens that panel when a combat starts.
  - `CombatView` and its helpers (`hpSegments`, `tempSegments`, `conditionTags`, `nextCombatTurn`) are imported only by `board.ts`.
- **Decision**:
  - The pill calls `CombatOverlayService.restore()`. The `'combat'` value of the board `Panel` type, the auto-open effect and the three `board/combat.*` files are deleted.
  - The pill keeps its icon and label. While the overlay is open it is hidden behind the modal, so it needs no pressed state.
- **Rationale**: this is the author's request (FR-001, FR-002), and it leaves one combat view.
- **Alternatives**:
  - Auto-reopen the overlay after a reload. Rejected: it was not asked for, and it forces the view open over whatever the master is doing (spec Assumptions).
  - Keep `CombatView` as a compact board view. Rejected: the author called it useless (single source of truth).

## R2 — Display state: open, minimized, closed

- **Decision**: `CombatOverlayService` holds `state = signal<'open' | 'minimized' | 'closed'>('closed')`, with `open = computed(() => state() === 'open')` kept for existing readers.
  - `restore()` sets the state to open and pushes `combat` on `OverlayService`. It is called by the board pill, the dock and the existing `openFor(card)`.
  - `minimize()` sets the state to minimized and removes `combat` from `OverlayService`.
  - `close()` sets the state to closed and removes `combat` from `OverlayService`.
  - `sync(sessionId, active)` follows these rules:
    - Switching session closes the view. This is unchanged.
    - A combat that starts in the same session while the view is closed opens it, as today.
    - **While minimized it stays minimized** (FR-012); the dock shows the new fight.
    - A combat that ends closes the view from any state, so the dock disappears.
- **Rationale**:
  - One signal answers both "is the modal up" and "is the dock up".
  - Removing the id from `OverlayService` is what frees Escape and the shortcuts for the cockpit (FR-009). The overlay already reacts to keys only while `open()`.
- **Alternatives**: a separate `minimized` boolean next to `open`. Rejected: it allows the invalid open-and-minimized state.

## R3 — Panels kept across minimize

- **Finding**:
  - `<cockpit-combat-overlay />` is rendered unconditionally in `cockpit.html`. Its template wraps everything in `@if (svc.open())`.
  - `CombatHud` is provided by the overlay component, so it lives as long as the cockpit, not as long as one opening.
  - The open effect only calls `hud.activity()`, and `clearPanelHolds()` when the view closes.
- **Decision**: no extra state is needed. The panel signals (`initiative`, `turn`, `chat`, `music`, `hidden`) and the new `inspectId` survive minimize and close. The map view and the chat thread reload through the existing open effects.
- **Consequence**: Close also keeps the panels. This is harmless; the spec asks only that minimize restores them (FR-011).

## R4 — Where the creature card shows

- **Decision**: a new HUD slot, `inspect-card`, holds a second `cockpit-turn-panel` in inspect mode for `hud.inspectId()`.
  - **≥ 1200 px**: the inspect card floats beside the turn card, side by side, with the same width rules.
  - **900–1199 px**: same placement as ≥ 1200 px, to the left of the turn card. Turn and chat share one slot there, so the chat stays exclusive with the inspect card, which keeps the screen readable. Opening the inspect card closes the chat, and opening the chat closes the inspect card. The turn card stays, so acceptance scenario 2.6 holds. (Amended during implementation: the chat slot is the turn card's slot at this width, so using it made the two cards overlap.)
  - **< 900 px**: Turn and Inspect are stacked bottom sheets, each up to 45 vh, and Chat stays exclusive with both. The "next turn", damage and end-fight controls stay reachable: they sit in the header and in the rows, not in the sheets.
- **Rationale**: the existing HUD machinery (hover, focus holds, auto-hide, the narrow rules) applies as is. A floating card does not cover the map more than the turn card already does.
- **Alternatives**:
  - A modal sheet on top. Rejected: it hides the turn card (scenario 2.6).
  - Expanding the row in list mode. Rejected: it does not exist in map mode.
  - The map token tooltip made sticky. Rejected: it shows a short summary, not the card.

## R5 — Reusing the card unchanged (author decision Q1)

- **Finding**:
  - `TurnPanel.now` builds the card of the active combatant: the face (portrait, name, HP bar), the stat lines, the action card or the parser actions (`own_turn` scope), and the traits.
  - `others` builds the out-of-turn blocks.
  - The stats come from `BattleApi` (a shared cache), and player characters are never loaded.
- **Decision**: add an `inspect = input(false)` to `TurnPanel`. With `inspect` true:
  - The card is built for `activeId` (the parent passes `inspectId`).
  - It reads **all** scopes (`own_turn`, `any_turn`, `others_turns`), so all actions are shown, grouped by cost as today (FR-004).
  - The title is the plain name (new label `combat.inspect.title`) instead of "Turn of X".
  - The others block is not rendered.
  - A close button is shown (output `closed`).
  - A conditions line is shown under the HP, using the same condition pills style as the list rows. This is the only visible addition, because FR-004 asks for conditions and the turn card does not show them today. Turn mode is unchanged.
- **Player character**: the existing `pc` branch already shows only the face and HP. The conditions line applies to it too (FR-007).
- **Live update**: the card is computed from the `combatants` input, so damage and conditions update it (scenario 2.4). A combatant removed from the fight clears `inspectId` (overlay effect). A defeated one stays shown with the existing defeated look.

## R6 — Selecting a combatant (pointer, touch, keyboard)

- **Initiative strip** (`combat-overlay.html`): each tile's content becomes a `<button>`, so Enter and Space work natively, with `aria-pressed` when selected. A click calls `hud.inspect(id)`. Clicking the same tile again clears the selection.
- **Map token** (`battle-board`):
  - On `pointerUp`, if the drag ended on the start cell and moved less than 6 px, emit `select(id)` instead of placing.
  - On `keydown` Enter or Space on a token, emit `select(id)`; the arrow keys still move it.
  - The hover tooltip of `combatant-chip` stays as a quick glance.
- **Tray chips and list rows**: list rows get a name/portrait button that emits `select`. Tray chips (not yet on the map) use the same tap rule as map tokens.
- **Out-of-turn block** (turn panel, turn mode): each other's head becomes a button that emits `select(id)`.
- **Focus**:
  - When a selection opens the card, focus stays on the trigger.
  - The card's close button and Escape return focus to the last trigger (the overlay remembers the element).
- **Escape order** in the overlay: an open inspect card closes first, then the overlay closes, as today.

## R7 — Header controls and labels

- **Decision**: the header gets a "Minimize" icon button (`minimize` icon from lucide, added to `support/icon.ts` when missing) placed just before the existing close (X). The X keeps the label `combat.close`, and its behaviour is unchanged: it closes, and the dock does not appear.
- **Dock content**:
  - The swords icon, the round (`combat.round`), the name of the combatant on turn, and a restore label (`combat.dock.restore`).
  - It is one `<button>`, fixed at the bottom-left of the cockpit, above the board and below other overlays, so it does not cover the chat composer, which sits on the right.
  - It announces turn changes politely.
- **New i18n keys** (en, it):
  - `combat.minimize`
  - `combat.dock.restore`
  - `combat.dock.label` (with round and name)
  - `combat.inspect.title`
  - `combat.inspect.close`
  - `combat.inspect.open` (with name)
  - The `liveAgent.combat.*` keys used only by the deleted panel are removed.

## R8 — Projector: map on the whole screen, order as a corner box

- **Finding** (`projector/projector-page.*`):
  - `.fight` is a full-screen flex row. With a map, `.map-area` takes the rest of the width, and `.order` is a full-height column of `clamp(260px, 30vw, 560px)` with a left border.
  - `.map-frame` fits the area by `width: min(100%, 100vh * ratio)` with the map's aspect ratio.
  - Without a map, `.order` is centred and wider.
- **Decision**:
  - **With a map**:
    - `.order` leaves the flex flow and becomes `position: fixed` at the top right, with a margin of about 2vh/1.5vw.
    - Its size is `width: clamp(220px, 20vw, 420px)` and `max-height: 50vh`.
    - It has a translucent dark background (`rgb(0 0 0 / 0.6)`), a blur of the map behind it where the browser supports it, and rounded corners. It has no left border.
    - `.map-area` takes `100vw × 100vh`, so the frame fits the whole screen through its existing formula.
  - **Type**: the rows keep their structure (initiative, name, status). The type is scaled down from the column but stays large: name `clamp(16px, 1.5vw, 30px)`, round `clamp(18px, 1.8vw, 36px)`. The current-turn highlight is unchanged.
  - **Row window**:
    - A new computed `visibleOrder` holds the rows from the creature on turn onward, wrapping around to the start of the order.
    - It is capped at a row count derived from the box height (a constant, for example 8), so there is no scroll bar.
    - When the order is cut, a small "+N" line says how many are not shown.
    - The order stays in initiative order, and the current row is always the first shown. Players read "who is now, who is next".
  - **Empty band**: when the map frame leaves a band on the right at least as wide as the box (a tall map on a wide screen), the box sits in that band, because the fixed top-right position already falls there. No extra logic is needed beyond aligning the frame. The map frame is centred, so the band is split. Decision: with a map, `.map-area` aligns the frame to the left (`justify-content: flex-start`) only when the band would fit the box, computed from `ratio()` and the viewport in `projector-page.ts`. Otherwise it stays centred.
  - **Without a map**: unchanged (`.fight:not(.with-map)` rules stay).
- **Rationale**:
  - FR-015 to FR-019 and SC-006 (box ≤ 25% of the width and ≤ 50% of the height).
  - The top right is where the tokens are least often placed on a map drawn in reading order. It is a default without a setting (spec Assumptions).
- **Alternatives**:
  - A horizontal strip at the bottom. Rejected: on a 16:9 map it covers a whole row of cells.
  - Auto-hiding the box. Rejected: the players need the order at all times.
  - A master setting for the corner. YAGNI for now.

## R9 — Projector: order as a row of tiles at the bottom right (amends R8)

- **Trigger**: the author's refinement after the first preview (spec Clarifications, 2026-12-12). It replaces the corner box of R8; the rejected "strip at the bottom" alternative of R8 is now the author's choice, kept small and anchored right so it covers only a band of the map.
- **Decision**:
  - **Server**: `projectCombat` gets each row's artwork as `image`, the projectable source of the first public image of the combatant's sheet. The same `imageOf(sheet, publicPartOf(text))` as the stats endpoint, then the same `resolveSrc` gate as the map. No master-only text is read for it.
  - **Client**:
    - `.order` becomes a `position: fixed` row at the bottom right.
    - Each tile is about 3:4, with a width of `clamp(64px, 5vw, 110px) (author: the first size was too big)`. It has the artwork as background (cover) or a side-tinted plain background with initials.
    - The name sits on top over a dark gradient, on one line with an ellipsis.
    - A thin health strip sits at the foot.
    - The current tile has an accent outline and is slightly larger.
    - Defeated tiles are greyscale.
    - A small round label sits left of the row.
  - **Window**: the tile count is measured from the available width (at most 70vw). The row starts at the current creature and wraps, with a "+N" tile when cut. `ORDER_BOX_ROWS` and the height-based `rowsFit` give way to a width-based fit.
  - **Band**: `alignLeft` becomes `alignTop`. When the frame leaves a bottom band at least as tall as the tiles, the frame aligns to the top.
  - **Without a map**: the same row.
- **Rationale**: FR-015 to FR-019 as rewritten, and SC-006: the row covers at most 70% of the width and 25% of the height.
