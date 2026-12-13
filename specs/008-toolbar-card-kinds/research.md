# Research: Dedicated toolbar buttons to add each kind of card

## R1. Where the kind of a document comes from

- **Decision**: filter on `DocSummary.kind` from `/api/docs`, which the server fills with `docCardKind(categories.kindOf(path))` (0.35.1).
- **Rationale**: same rule that decides the card kind on `module.show` (spec 007 FR-009b), so the list and the resulting card can never disagree, and folder names do not matter (SC-004).
- **Alternatives**: a server query `/api/docs?kind=`: an extra request for data the client already holds.

## R2. One picker or one dialog per kind

- **Decision**: extend the existing "add sheet" dialog with a mode (`doc` + optional kind, `music`, `archive` + kind). Title and placeholder name the kind.
- **Rationale**: keyboard handling, focus, position and look already exist and are tested; spec Assumptions say the kind search reuses it.
- **Alternatives**: separate dialogs per source: duplicated keyboard and focus code.

## R3. Which kinds are documents, music or archive

| Card kind | Button | Source | Notes |
|---|---|---|---|
| enemy (creature) | visible | doc | |
| npc (character) | visible | doc | |
| location (place) | visible | doc | |
| music | visible, only with music on | music | `status.modules().music === true` and a session (same as `MusicBoardAdd.canAdd`) |
| pc | menu | doc | |
| item | menu | doc | |
| lore | menu | doc | |
| plot | menu | doc | includes sessions and "other" (server maps them to plot) |
| map | menu | archive (`kind=map`) | |
| battlemap | menu | archive (`kind=battlemap`) | |
| image | menu | archive (`kind=image`, includes item cards) + upload row | upload reuses `uploadImage` |
| note | existing "add note" | n/a | unchanged |

## R4. Archive images for the client

- **Decision**: `GET /api/cockpit/images?q=&kind=` returning `{ images: [{ path, title, kind, area, audience }] }`, max 30, from `deps.images()` and `searchImages` (the `find_images` code); empty `q` = first 30 by title.
- **Rationale**: one index, one search; the master screen is master-only, so master images are listed (they keep the master flag on the card).
- **Alternatives**: reuse `/battle/maps`: covers maps only, not portraits and illustrations.

## R5. Duplicates

- **Decision**: before sending, look for a card with `sameRef` on the current board; if found, `boardView.focusLater(id)` and toast `boardManual.already`. Music uses `MusicBoardAdd`, which already does this.
- **Rationale**: spec FR-008; the server would otherwise update and move the existing card silently.

## R6. Toolbar layout

- **Decision**: add group order: "add sheet", creature, character, place, music, "more kinds" (menu button with `aria-haspopup="menu"`), "add note", "new frame". Menu: items with kind icon and name, arrow keys, Esc returns focus to the menu button. On narrow windows the group does not wrap; nothing else moves into the menu (spec edge case kept simple: visible set is fixed by the author).
- **Rationale**: author decision; one group keeps the toolbar scannable.
