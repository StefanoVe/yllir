# Feature Specification: Combat Manager Access, Creature Cards and Projector Map

**Feature Branch**: `main` (no feature branch; spec directory `specs/002-combat-manager-access`)

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description (author, Italian, verbatim): "nel combat manager del master screen vanno previste le seguenti cose: 1. anche se non è il turno di una creatura devo poter vedere in modo accessibile le sue statistiche 2. nelle plancie del cockpit c'è una vecchia versione del combat manager se si refresha la pagina che non serve a nulla. invece se si refresha la pagina il tasto che apre quella vecchia versione deve semplicemnete ritornare al combattimento in corso 3. possibilità di \"ridurre a icona\" il combattimento corrente per poter interagire di nuovo col cockpit 4. migliorie ui delle schede delle creature"

Tracked as issue StefanoVe/yllir#149 (area:master-screen).

## Clarifications

### Session 2026-12-12

- Q1: Which creature cards does point 4 cover, and what is wrong with them? → A: the cards themselves do not change; the master screen layout changes so that the cards of the creatures are always at hand, also when it is not their turn. Point 4 is merged into Story 2 (no card redesign).
- Q2: Should close (X) become minimize, or both side by side? → A: B — two separate actions, "Minimize" and "Close".
- Scope extension (author, 2026-12-12, Italian verbatim): "nella vista combat manager del proiettore, le iniziative devono essere un piccolo riquadro \"fixed\" in modo che la battlemap occupi tutto lo spazio disponibile del proiettore" → User Story 4.
- Refinement (author, 2026-12-12, after the first preview, Italian verbatim): "l'iniziativa nel proiettore deve essere più minimale, in generale deve essere una serie di riquadri in basso, ancorati bottom-right con l'artwork in sottofondo (se disponibile) e il nome per esteso della creatura/player sopra (con un ellipsis se troppo lungo)" → the corner box becomes a row of tiles at the bottom right (FR-016 to FR-019 rewritten). Choices made in the plan, to confirm at the next preview: initiative numbers, health words and hit-point numbers leave the tiles; a thin health strip at the foot of each tile keeps the players' view of health; the round stays as a small label; the same tiles are used with and without a map.

## Current behaviour (observed, 2026-12-12)

- **Stats of a creature that is not on turn.** The turn card shows the full stat lines and actions only of the creature whose turn it is. The others appear in the "out of turn" block only with their reactions and out-of-turn actions, and a creature with none is left out. On the battle map, a token shows a short stat summary only while the pointer is over it or it has keyboard focus; the summary vanishes when the pointer moves away, has no touch path, and the initiative strip shows no stats at all.
- **Old combat view after a reload.** When the page is reloaded during a fight, the combat overlay does not reopen (the overlay opens by itself only when a fight starts while the page is open). The only visible way back is the "Combat" button in the session board header, which opens an older, table-only combat panel inside the board instead of the current combat overlay.
- **Projector fight view.** With a battle map, the projector splits the screen: the map on the left and the initiative order as a full-height column on the right (about 30% of the width, never under 260 px). Without a map, the order is shown alone, centred.
- **No minimize.** The combat overlay is modal: while it is open the cockpit behind it cannot be used. It can only be closed, and after closing there is no visible, dedicated way back other than the old panel above.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Return to the fight in progress after a reload (Priority: P1)

The master reloads the master screen (by mistake, or after a connection hiccup) during a fight. The "Combat" button in the session board must take them straight back to the fight in progress, in the current combat view, with the same round, turn order, hit points and conditions. The old table-only panel no longer exists.

**Why this priority**: Today a reload during a fight drops the master into a view they do not use and cannot run the fight from. It breaks play at the table and is the smallest, clearest fix.

**Independent Test**: Start a fight, advance two turns, apply damage and a condition, reload the page, press the "Combat" button: the current combat view opens on the same round and active creature, with the same hit points and conditions.

**Acceptance Scenarios**:

1. **Given** a fight is in progress and the page has just been reloaded, **When** the master presses the "Combat" button in the session board, **Then** the current combat view opens on the fight in progress (same round, active creature, hit points, conditions, map positions).
2. **Given** a fight is in progress, **When** the master presses the "Combat" button at any time (not only after a reload), **Then** the same current combat view opens; the old table-only panel is never shown.
3. **Given** no fight is in progress, **When** the master looks at the session board, **Then** the "Combat" button is not shown (unchanged behaviour).

---

### User Story 2 - See any creature's stats at any time (Priority: P1)

During the fight the master needs the stats of a creature that is not on turn: to answer "what is the goblin's AC?", to apply a saving throw, or to plan its next move. The combat view keeps the creature cards always at hand: the master reaches the card of any creature with one deliberate action from where they see it (initiative order, battle map token, list row, out-of-turn block), reads it for as long as they want, and puts it away. The card stays visible until the master closes it or picks another creature. The cards themselves (their content and look, as on the turn card today) do not change: only the layout of the master screen changes so that they are always available (author decision, Q1).

**Why this priority**: Looking up a stat of another creature happens many times per fight; today it is hover-only and partial.

**Independent Test**: In a fight with three non-player creatures, while creature A is on turn, open creature C from the initiative order, from its map token and from the list, using mouse, touch and keyboard: each time C's full stats appear and stay visible until closed.

**Acceptance Scenarios**:

1. **Given** creature A is on turn, **When** the master selects creature C in the initiative order, **Then** C's stat view opens with its hit points, conditions, stat lines (armor, speed, defenses and the like), all its actions (including those it can take only on its own turn) and its traits.
2. **Given** the battle map is shown, **When** the master taps or clicks C's token (not only hovers), **Then** C's stat view opens and stays open when the pointer moves away.
3. **Given** the master uses only the keyboard, **When** they move to C in the initiative order or on the map and confirm, **Then** C's stat view opens, and closing it returns focus to where it was.
4. **Given** C's stat view is open, **When** the turn passes to another creature, or C takes damage or gains a condition, **Then** the view stays on C and shows the updated values.
5. **Given** C's stat view is open, **When** the master selects creature D, **Then** the view shows D instead; the active creature's turn card is never replaced.
6. **Given** creature A is on turn and creature C's card is open, **When** the master looks at the screen, **Then** A's turn card and C's card are both visible at the same time, neither hiding the controls needed to run the turn.
7. **Given** the selected combatant is a player character, **When** its view opens, **Then** it shows only what the screen already knows of it (name, initiative, hit points when tracked, conditions) and no sheet is loaded for it (unchanged rule: player characters are never loaded).

---

### User Story 3 - Minimize the fight to use the cockpit (Priority: P2)

Mid-fight the master needs the cockpit: a session note, a character sheet, a board card, the chat. They minimize the fight: the combat view gets out of the way, the cockpit is fully usable, and a small, always-visible combat indicator shows the fight is still running (round and who is on turn). One action on the indicator brings the combat view back exactly as it was. "Minimize" and "Close" are two separate actions (author decision, Q2): close puts the combat view away without leaving the indicator, and the way back is the board's "Combat" button.

**Why this priority**: It removes the need to close the fight and then hunt for a way back; it depends on the "way back" of Story 1 being reliable.

**Independent Test**: With a fight in progress, minimize it, open a document and type in the chat, then restore it from the indicator: the combat view returns with the same panels, round and active creature, and nothing in the fight changed.

**Acceptance Scenarios**:

1. **Given** the combat view is open, **When** the master chooses "minimize", **Then** the combat view is hidden, the cockpit behind it accepts pointer, touch and keyboard input (including Escape and shortcuts) as if no fight were open, and a combat indicator stays visible.
2. **Given** the fight is minimized, **When** the master looks at the indicator, **Then** it shows the current round and who is on turn, and updates when the turn changes (for example when the turn advances from the chat).
3. **Given** the fight is minimized, **When** the master activates the indicator (or the "Combat" button of the session board), **Then** the combat view is restored with the panels that were open before minimizing.
4. **Given** the fight is minimized, **When** the fight ends (from the chat or another device), **Then** the indicator disappears.
5. **Given** the fight is minimized, **When** a new fight starts, **Then** the indicator shows the new fight; the combat view does not force itself open over what the master is doing.
6. **Given** the combat view is open, **When** the master chooses "Close", **Then** the combat view is put away, no indicator is shown, the fight keeps running unchanged, and the board's "Combat" button brings the view back (Story 1).
7. **Given** the combat view is open, **When** the master looks at its header, **Then** "Minimize" and "Close" are two distinct controls with distinct labels, both separate from the confirmed "End fight".

---

### User Story 4 - Battle map on the whole projector (Priority: P2)

The players look at the projector during the fight. The battle map uses all the space of the projector screen, and the initiative order is a minimal row of tiles anchored at the bottom right, over the map: one tile per combatant, with its artwork in the background when the sheet has one and its full name on top, so it is still readable from across the room without taking a column of the screen.

**Why this priority**: The map is what the players use to move and plan; today a third of the projector is taken by the order column.

**Independent Test**: Project a fight with a battle map: the map fills the projector screen as far as its proportions allow, and the initiative order is a row of tiles at the bottom right, over the map, readable from a few metres away.

**Acceptance Scenarios**:

1. **Given** a fight with a battle map is projected, **When** the players look at the projector, **Then** the map is as large as the screen allows for its proportions (no column reserved for the order), and the initiative order is a row of tiles fixed at the bottom right over it.
2. **Given** the box is shown, **When** the turn passes, **Then** the row starts from the creature on turn, its tile is highlighted, and the round label shows the new round. Each tile shows the artwork of the combatant's sheet (when it has a public image), the full name on top (cut with an ellipsis when too long) and a thin health strip.
3. **Given** many combatants (more than fit in the box), **When** the box is shown, **Then** the creature on turn and the next ones are always visible, followed by a "+N" tile; the row never grows beyond its size limit.
4. **Given** a fight without a battle map is projected, **When** the players look at the projector, **Then** the same row of tiles is shown at the bottom right of the rest screen.
5. **Given** a token lies under the tiles, **When** the players look at the map, **Then** the tiles cover only a band at the bottom right and never the map's centre.

---

### Edge Cases

- The page is reloaded while the fight is minimized: the "Combat" button still leads back to the fight (Story 1); whether the indicator itself survives a reload follows the same rule as the open view (see Assumptions).
- The creature whose stats are open is removed from the fight or defeated: the view shows it as defeated (or closes if removed) and never shows another creature without the master asking.
- A creature's sheet cannot be read (missing file, error): its stat view says so in plain words and still shows the hit points and conditions the fight already tracks.
- The stats of a creature are still being prepared: the view shows a short "reading" state and fills in when ready, without the master reopening it.
- The fight is shown on the projector: opening a creature's stats or minimizing on the master screen never changes what the players see.
- Narrow screens (tablet held upright): the stat view, the indicator and the turn card must not cover the controls needed to run the turn (next turn, damage, end fight).
- The projector screen and the battle map have different proportions (a wide map on a wider screen): the tiles stay at the bottom right of the screen; when the map leaves an empty band at the bottom tall enough for the tiles, the map sits at the top so that the tiles fall in that band and cover no map.
- Many combatants on the projector: the row shows the creature on turn and as many of the next ones as fit, then a "+N" tile, never a scroll bar.
- A combatant's sheet has no public image, or the image may not be projected: its tile shows a plain background tinted by side, with the initials.
- A creature's stats contain master-only notes: they are shown only on the master screen, never on the projector (unchanged rule).

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: While a fight is in progress, the session board's "Combat" button MUST open the current combat view on the fight in progress, including right after a page reload.
- **FR-002**: The old table-only combat panel inside the session board MUST be removed; no control leads to it.
- **FR-003**: The master MUST be able to open the stat view of any combatant, on turn or not, with one deliberate action from the initiative order, from its battle map token and from its list row; the action MUST work with mouse, touch and keyboard.
- **FR-004**: The stat view of a non-player combatant MUST show its current hit points (and temporary hit points), conditions with their duration, its stat lines, all its actions grouped as on the turn card, and its traits.
- **FR-005**: The stat view MUST stay open until the master closes it or selects another combatant, and MUST update live when the fight state of that combatant changes.
- **FR-006**: Opening a stat view MUST NOT change whose turn it is, MUST NOT replace the turn card of the creature on turn, and MUST NOT change what the projector shows.
- **FR-007**: For player characters, the stat view MUST show only the fight data already tracked (name, initiative, hit points when tracked, conditions) and MUST NOT load their sheet.
- **FR-008**: The combat view MUST offer "Minimize" and "Close" as two separate actions, both distinct from the confirmed "End fight"; neither changes the fight.
- **FR-009**: While the fight is minimized or closed, the cockpit MUST be fully usable (pointer, touch, keyboard, Escape and shortcuts behave as with no combat view open).
- **FR-010**: While the fight is minimized, a combat indicator MUST be visible on the cockpit, showing the current round and the combatant on turn, kept up to date. After "Close" no indicator is shown; the way back is the board's "Combat" button.
- **FR-011**: Activating the indicator, or the "Combat" button, MUST restore the combat view with the panels that were open before it was minimized.
- **FR-012**: The indicator MUST disappear when the fight ends, and MUST NOT force the combat view open when a new fight starts while minimized.
- **FR-013**: All new labels MUST be in the campaign language, like the rest of the master screen.
- **FR-014**: The creature cards MUST keep their current content and look; the change is in the layout of the combat view, which MUST keep the card of a selected creature visible alongside the turn card of the creature on turn.
- **FR-015**: When a projected fight has a battle map, the map MUST use the whole projector screen, limited only by its own proportions; no part of the screen is reserved for the initiative order.
- **FR-016**: The initiative order MUST be a row of tiles anchored at the bottom right of the projector, over the map, starting from the creature on turn (highlighted) and continuing in turn order. Each tile MUST show the artwork of the combatant's sheet in the background when the sheet has a public image that may be projected, and the full name on top, cut with an ellipsis when too long. A small label MUST show the round.
- **FR-017**: The row MUST have a size limit; when the tiles do not fit, it MUST show the creature on turn and the following ones, then a "+N" tile, without scrolling.
- **FR-018**: The names MUST stay readable from across a room (large type, high contrast over the artwork). Players MUST still read health from a thin strip on each tile (health band for enemies, hit-point share for the others), never from enemy numbers.
- **FR-019**: A projected fight without a battle map MUST show the same row of tiles.
- **FR-020**: The projected battle map MUST show its cells: when the grid size is known, the projector draws the grid over the gridless map, as the master screen does; when it is not known, the projector shows the stored map with its own baked-in grid (author, 2026-12-12).

### Key Entities

- **Fight in progress**: the existing combat state of the session (round, order, combatant on turn, combatants with hit points and conditions). Unchanged by this feature.
- **Combatant stat view**: what the master sees for one selected combatant; derived from the fight state and from the combatant's sheet (non-player only). No new stored data.
- **Combat view state**: open, minimized or closed, plus which panels are open; a per-screen display state, not part of the campaign.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a page reload during a fight, the master is back in the current combat view with one action, in 100% of trials, with no change to the fight.
- **SC-002**: The stats of any non-player combatant can be opened in at most one action from the initiative order and from the map, with mouse, touch and keyboard alike (verified on each of the three).
- **SC-003**: Looking up one stat (for example armor) of a creature not on turn takes the master under 3 seconds once the combat view is open.
- **SC-004**: With the fight minimized, every cockpit action tested (open a document, write in the chat, move a board card, use a shortcut) works as with no fight open, and restoring brings back the same round, turn and open panels in 100% of trials.
- **SC-005**: The old table-only combat panel is unreachable from any control of the master screen.
- **SC-006**: With a battle map projected, the map takes the whole screen within its proportions (for a map with the screen's proportions, 100% of the screen) and the row of tiles covers at most 70% of the screen width and 25% of its height.
- **SC-007**: From 4 metres, a viewer reads the round, the name on turn and the next two names in the tiles on a typical projector image.

## Assumptions

- "Accessible" (point 1) is read as "reachable at any time with a deliberate action, not only by hover", including touch and keyboard. Screen-reader support follows the level the combat view already has.
- The stat view of Story 2 reuses the stats already prepared for the turn card (action card when written, basic parser actions as fallback); no new sheet reading is introduced.
- After a reload, the combat view is not reopened automatically; the author asked only that the button lead back to the fight. Remembering "open or minimized" across reloads is out of scope.
- Whether the stats of a selected creature open in a side panel, a docked card or another placement is a design choice for the plan, within FR-014 and acceptance scenario 2.6.
- On the projector the fight layout and the order tiles change (Story 4). The artwork shown is the same public image of the sheet that the master screen shows; it passes the same gate as any projected image. Nothing of Stories 1–3 reaches the projector.
- The tiles sit at the bottom right; there is no setting to move them in this feature.
- No change to the Yllir framework skills or to the campaign files: master screen only.

## Open Questions

None: Q1 and Q2 answered on 2026-12-12 (Clarifications).
