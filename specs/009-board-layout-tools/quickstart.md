# Quickstart: validate the board layout tools and the selection fix

## Prerequisites

- A copy of a testbench campaign in a temp folder (temp home, no installed version), with at least 12 frames and 150 cards on one board, including pinned cards, a master-only card, linked cards (arrows) and one frame of 40+ cards.
- Master screen built locally (`master-screen`) and started on that copy. No release needed.

## Automated

```sh
cd master-screen/server && npm test    # board-state, layout-modes, layouts-store, board-tools, store undo, prompt digest, tools
cd master-screen/client && npm test    # canvas selection specs
```

Expected tests (names indicative):

| Area | Checks | Spec |
|---|---|---|
| `slotOrder` | one order for get_board, digest, element state; slight y offsets in one row keep left-to-right | FR-008, FR-009, SC-004 |
| `get_board` filters | frames, ids, kind, area, combined; unknown ids; empty; >120 refused with note; no filter unchanged | FR-003–006, SC-002 |
| Write results | each write tool: `changed` equals a filtered read right after; grown frame included; failures listed | FR-007, FR-008, SC-003 |
| Digest | after reorder, frame order = `get_board` `cardIds`; shortened digest names frames of dropped cards | FR-009, FR-010 |
| Layout modes | row, column, grid(cols), flow(width), tree (+ loop, + no links), gap, align, cardSize, origin; frames move with cards; mixed target refused | FR-012–014, SC-005 |
| Placement | default unchanged (existing tests pass untouched); exact + align on each side; overlap reported; push clears and lists | FR-016, FR-017 |
| Group moves | offset, align, distribute; pinned skipped; card past frame edge stays and frame grows; distribute <3 refused | FR-018–020, SC-006 |
| Size | frame resize to 4500 fails on 0.36.0 (reproduction), passes after; 60 cards in one frame; above 20000 refused with alternatives, board unchanged | FR-021, FR-022, SC-007 |
| Undo | undo of `board_position`/`board_arrange` restores geometry; hand move after an agent group, then undo → hand move undone; consecutive drags within 5 s are one step; `board_undo` refused after a change in the same turn; nothing to undo | FR-023, SC-008 |
| Named layouts | save, list, replace same name, restore on the same board and on a new session's board (matched by source and frame title), notes skipped, missing listed, restore undoable; file at campaign level | FR-024, SC-008 |
| Master-only | layout, restore and undo keep the master mark; projector view unchanged | FR-027 |
| Selection CSS/handler | canvas has `user-select: none`, editing fields `text`; press on item/background prevents default; press on editing field does not | FR-001, FR-002 |

## In a real browser (native selection is not exercised headless)

1. Open the board. Click a card inside a frame, shift+click two cards in the same frame and one in another frame, drag: the four move together, no text highlighted (SC-001: repeat 20 presses/drags mixed).
2. Shift+click a frame's empty area and its title: the frame is selected, no text highlighted.
3. Double-click a frame title to rename: drag-select part of the title text, it selects. Edit a note: select text, it selects.
4. Open a card in the document window: text selects as today.
5. Drag a card, then press the screen's undo: the card goes back; "what changed" shows "Moved by hand" / "Spostamento a mano".

## With the assistant (one paid run, only after the automated checks pass)

On the copy, ask in Italian: "metti le carte della Taverna su due colonne", "sposta tutti i nemici un po' a destra", "allinea in alto questi tre riquadri", "salva questa disposizione come Combattimento", then move cards and "torna alla disposizione Combattimento", then "annulla". Check each answer's reported positions against the board and that each request took one board call. Ask before running (cost).
