# Client contract

## Toolbar (canvas)

- Add group, in order: add sheet · creature · character · place · music (only when music is on and a session is known) · more kinds (menu) · add note · new frame.
- Each kind button: `msTooltip` and `aria-label` = its i18n label, icon = `MODULE_KINDS[kind].icon`, emits `addKind({ kind, x, y })` with the view centre.
- "More kinds": `aria-haspopup="menu"`, `aria-expanded`; menu items `role="menuitem"`, arrow keys move, Enter chooses, Esc closes and returns focus.

## Picker (board)

- `startAdd(mode, at)` opens the dialog; title = kind label (generic title for "add sheet"); input focused.
- Doc mode: only documents whose `kind` equals the mode kind; empty campaign of that kind → `boardManual.noneOfKind` text; choosing sends `module.show` `{ kind: "plot", ref: { type: "doc", path } }` (server sets the kind).
- Music mode: debounced search on `/api/music/tracks`; choosing calls `MusicBoardAdd.add`.
- Archive mode: debounced search on `/api/cockpit/images`; choosing sends `module.show` `{ kind: <mode kind>, ref: { type: "asset", path } }`. Image mode also shows a first row "Upload from the computer" that opens a file chooser and reuses `uploadImage`.
- Every mode: a card with `sameRef` already on the board → `boardView.focusLater` + toast `boardManual.already`, nothing sent; otherwise toast `boardManual.added` after success.

## i18n keys (board-manual parts, IT and EN)

`addCreature`, `addCharacter`, `addPlace`, `addMusic`, `addPc`, `addItem`, `addLore`, `addPlot`, `addMap`, `addBattlemap`, `addImage` (exists, reused if wording fits), `moreKinds`, `noneOfKind`, `uploadImage`.
