# Quickstart: validating Combat Manager Access

## Unit tests

```bash
cd master-screen/client
npm run test:unit
```

Expected: all specs pass. The new or changed specs cover:

- `combat-overlay.service.spec.ts`:
  - the transitions table in [data-model.md](data-model.md);
  - a reload (first `sync` with a fight active), which stays closed;
  - a new fight while minimized, which stays minimized;
  - a fight that ends while minimized, which closes.
- `combat-dock.spec.ts`:
  - hidden unless minimized with a fight;
  - shows the round and the name of the creature on turn;
  - click restores the view.
- `combat-hud.service.spec.ts`: `inspect()` toggle, medium-screen exclusivity with the chat, and clearing.
- `turn-panel.spec.ts`:
  - inspect mode shows all scopes, the name title, the conditions, no others block, and a close output;
  - a player character shows no stat lines and never loads stats;
  - turn mode is unchanged.
- `battle-board.spec.ts`:
  - a tap without movement emits `select` and does not move the token;
  - a drag still moves it;
  - Enter emits `select`.
- `combatant-row.spec.ts`: the name button emits `select`.
- `combat-overlay.spec.ts`:
  - Minimize and Close buttons;
  - the Escape order;
  - the inspect card renders next to the turn card;
  - selection from the strip.
- Board: no `cockpit-combat` element. The "Combat" pill calls `restore()`.
- `projector-page.spec.ts`:
  - with a map, the order box is rendered with the `with-map` class and no column;
  - `visibleOrder` starts at the creature on turn, wraps, is capped, and gives the right "+N";
  - without a map, the order is unchanged;
  - the frame aligns left only when the right band fits the box.

## Manual checks (master screen preview)

Prerequisites: a test campaign with a session on screen. See the memory note on the master screen preview: mark the `update.yaml` migrations as complete in the test copy, or a paid alignment agent starts. Start a fight with two player characters and three creatures.

1. **Reload (SC-001)**:
   - Advance two turns, damage one creature and add a condition.
   - Reload the page and press "Combat" in the board header.
   - The overlay opens on the same round, turn, HP and conditions.
   - The old table is never shown.
2. **Creature card (SC-002, SC-003)**:
   - While creature A is on turn, open creature C from the initiative strip, from its map token (tap and keyboard), and from the list mode.
   - Each time, C's full card appears beside A's turn card and stays when the pointer leaves.
   - Damage C: the card updates. Press next turn: the card still shows C.
   - Escape closes the card, and focus is back on the trigger.
   - Open a player character: face, HP and conditions only.
3. **Minimize (SC-004)**:
   - Press Minimize.
   - Open a document, write in the chat, move a board card and use a shortcut: everything works.
   - The dock shows the round and the creature on turn. Advance the turn from the chat: the dock updates.
   - Press the dock: the overlay returns with the same panels and the same inspect card.
4. **Close**: press X. No dock appears. The board "Combat" pill brings the overlay back.
5. **End while minimized**: minimize, then end the fight from the chat. The dock disappears.
6. **Widths**: repeat step 2 at 1280, 1000 and 400 px. Turn and inspect cards are both visible, and next turn and end fight stay reachable.
7. **Projector**: with the fight projected, open a card and minimize. The projector does not change.
8. **Projector map (SC-006, SC-007)**:
   - Project a fight with a 16:9 map on a 16:9 window: the map fills the window, and the order is a row of tiles at the bottom right, with artwork and full names (ellipsis when long).
   - Use a wide map: the tiles sit in the empty band at the bottom and cover no map.
   - Add 15 combatants: the row shows the creature on turn first, the next ones, and a "+N" tile. Advance the turn: the window moves.
   - From about 4 m, read the round, the name on turn and the next two names.
   - Remove the map: the same row of tiles is shown.
