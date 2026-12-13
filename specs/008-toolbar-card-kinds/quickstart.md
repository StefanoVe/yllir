# Quickstart: validate the kind buttons

## Prerequisites

- A copy of a testbench campaign in a temp folder, with documents of several categories, folders named in Italian, at least one master-only creature and one master-only image, and the music module on with at least one track.
- Master screen built locally (`master-screen`), started on that copy. No release needed.

## Automated

```sh
cd master-screen && npm test   # server: images route test
cd master-screen/client && npm test   # client specs: canvas.add-kinds, board.add-kinds
```

## By hand (or browser automation)

1. Open the board. Count toolbar controls: 0.35.1 + 5 at most, all new ones in the add group (SC-006).
2. Press "creature": only creatures are listed (check against the campaign's creature category, Italian folder names). Choose one: a creature card with "fight" appears in the middle of the view. Choose it again: no duplicate, card focused, "already on the board" (SC-001, SC-004, FR-008).
3. Repeat for character and place; open "more kinds", use only the keyboard to add an item and a lore document (SC-002, SC-005).
4. Press "music", search, choose: music card plays from its button. Turn the music module off: the button is gone.
5. "More kinds" → map, battle map, image: choose from the archive; for image also upload a file. Cards match what the agent places for the same path (`board_place` on a second copy, compare board JSON apart from ids/positions: SC-003).
6. Add the master-only creature and image; open the projector: neither appears (SC-007).
7. Switch the screen language IT ↔ EN: every new tooltip and name is translated (SC-005).
