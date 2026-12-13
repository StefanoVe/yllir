# Quickstart checks: spec 007

All checks run before release, on a local build and a copy of a testbench campaign whose folders are **not** the fixed English names (for example an Italian campaign). That copy needs:

- a creature sheet;
- a character sheet;
- a document with two identical list items;
- a master-only part;
- an embedded campaign image;
- a music library with at least one track.

Automated:

1. `cd master-screen && npm test`. The server tests and client specs pass, including:
   - block numbering and resolution: same text, reworded, gone with the heading kept, heading gone, identical passages;
   - kind normalization of `module.show` from the client;
   - `quote` in `board_place`;
   - manual and agent paths giving the same board (SC-003);
   - the projection never holding card text or master content (SC-004);
   - client specs: block icon to `module.show`, image icon, music add, new frame, scene edit, toast, card action layer per zoom level.

By hand, on the local screen with the campaign copy:

2. Open a document from the board. Hover a paragraph, a list item, a table row and a heading, and click each icon. Four cards appear in the middle of the view; the window stays open, with a toast each time. Click the same paragraph again: "already on the board".
3. Edit the paragraph's wording in the file. The card shows the new text. Delete the paragraph: the card shows the heading's section. Rename the heading: the card says the passage is no longer there, and "open" still opens the document.
4. Add a block from the master-only part. The card shows the master mark. Project an image and a fight: the projector shows neither the card nor its text.
5. With "add sheet", add the creature: a creature card with "fight". Press it: the fight setup opens with the creature.
6. In the music library, use "add to board" on a track. The music card plays from its button.
7. Select three cards and choose "new frame", type a title. With nothing selected, "new frame" makes an empty frame. Edit the scene from the scene strip.
8. Zoom from the farthest to the nearest level in steps. At each step, the "fight" and "play" buttons are fully visible and the same size on screen, and they work. The card content matches its level.
9. Use Tab to reach each new control. Each one has a name in Italian and in English (switch the campaign language).
10. On a touch device, or with touch emulation, the block icons are always visible and faint.
