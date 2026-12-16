# Contract: assistant board tools

Tool descriptions stay in Italian like the existing ones (`server/src/cockpit/tools.ts`); this contract is in English. Every new tool name is added to the cockpit tool allowlist (`tools.ts`, list around line 195) and exposed through `mcp.ts` like the others. Types: see `../data-model.md`.

## Changed

### `get_board`

- Input: `{ compact?: boolean; frames?: string[]; ids?: string[]; kind?: ModuleKind[]; area?: {x,y,w,h} }`.
- With any filter: `{ cards: ElementState[]; frames: ElementState[] (with cardIds); overlaps: [id,id][] (involving matches); unknown?: string[]; note? }`. Empty match → empty lists and `note: "nessun elemento corrisponde al filtro"`. `compact` is ignored with a filter.
- Above 120 matching elements: no elements, `note` with the count and how to narrow (FR-004).
- Without filters: unchanged, except `cardIds` uses `slotOrder`.

### Every board write tool

`board_place`, `board_stage`, `board_move`, `board_position`, `board_reorder`, `board_frame`, `board_arrange`, and the new ones below return `WriteResult`. Existing per-item shapes (`id`, `title`, `frameId`, `error`) stay inside `changed`/`failed` so current prompt guidance remains true.

### `near` + `side` options

`board_place` items, `board_move`, `board_frame` (creation) accept `exact?: boolean`, `align?: "start"|"center"|"end"`, `push?: boolean`. `align` or `push` without `exact` → error "align e push richiedono exact". Without `exact`, behavior is unchanged.

### Size limits

Frame `w`/`h` accepted up to 20000 in `board_frame` and `board_position`; cards stay ≤ 4000. Above: error naming the size needed, the limit, and alternatives.

## New

| Tool | Input | Result |
|---|---|---|
| `board_layout` | `LayoutRequest` | `WriteResult` (+ `note` for tree without links) |
| `board_offset` | `{ ids: string[] 1–60; dx: number; dy: number }` | `WriteResult` |
| `board_align` | `{ ids: string[] 2–60; edge: "left"\|"center"\|"right"\|"top"\|"middle"\|"bottom" }` | `WriteResult` |
| `board_distribute` | `{ ids: string[] 3–60; axis: "horizontal"\|"vertical" }` | `WriteResult` |
| `board_undo` | `{}` | `{ undone: { groupId, origin: "agent"\|"dm", at, labels: string[] }; changed: ElementState[] }` or error "niente da annullare" / "board_undo va chiamato prima di altre modifiche della scrivania in questo turno" |
| `board_layout_save` | `{ name: string }` | `{ name, savedAt, cards: n, frames: n, notesSkipped: n, dropped?: name }` |
| `board_layout_restore` | `{ name: string }` | `WriteResult` + `missing: { frames: string[]; cards: string[] }` |
| `board_layout_list` | `{}` | `{ layouts: { name, savedAt, cards, frames }[] }` |

Errors use the existing Italian error style. Pinned cards in `board_layout`/`board_offset`/`board_align`/`board_distribute` go to `skipped` with reason `pinned`.

## Instructions (`server/src/cockpit/prompt.ts`)

The placement paragraph gains: read a frame with `get_board` filters before precise layout; prefer `board_layout`, `board_offset`, `board_align`, `board_distribute` over `board_position`; use `exact` only when the master asks for a precise side; trust write answers within a turn (the digest is the start-of-message picture); `board_undo` only when the master asks to undo, as the first board change of the turn; save/restore layouts only on request.
