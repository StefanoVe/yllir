# Data model: Board layout tools

All types live in `shared/src/cockpit-types.ts` unless noted. Units are board units (the same as x, y, w, h today).

## ElementState (read and write answers)

| Field | Type | Notes |
|---|---|---|
| `id` | string | card or frame id |
| `type` | `"card" \| "frame"` | |
| `kind` | ModuleKind | cards only |
| `title` | string | resolved title (card) or frame title |
| `x`, `y`, `w`, `h` | number | final, rounded |
| `frameId` | string? | cards inside a frame |
| `slot` | number? | 0-based position in `slotOrder(board, frameId)` |
| `pinned` | boolean? | only when true |
| `overlaps` | string[] | ids it intersects, excluding its own frame or its own cards |

Rule: `elementStates(board, ids)` is the only producer (R3). For a frame, `cardIds` (slot order) is added.

## BoardFilter (`get_board`)

| Field | Type | Validation |
|---|---|---|
| `frames` | string[] ≤ 60 | frame ids; includes their cards |
| `ids` | string[] ≤ 300 | card or frame ids |
| `kind` | ModuleKind[] | |
| `area` | `{x, y, w, h}` | `w > 0`, `h > 0`; intersects |

Combined with AND. Unknown ids are returned in `unknown`. No filter → today's answers (FR-006).

## WriteResult (every board write tool)

```ts
{ changed: ElementState[]; failed: { id: string; error: string }[]; skipped?: { id: string; reason: "pinned" | string }[]; note?: string }
```

`changed` = elements named in the call ∪ elements whose geometry, frame or slot differs between the board before and after.

## LayoutRequest (`board_layout`)

| Field | Type | Default | Rule |
|---|---|---|---|
| `frame` | string | – | exactly one of `frame`, `cards`, `frames` |
| `cards` | string[] 2–60 | – | ordered |
| `frames` | string[] 2–60 | – | ordered |
| `ids` | string[] | – | with `frame`: order of its cards; others follow in slot order |
| `mode` | `row \| column \| grid \| flow \| tree` | – | |
| `cols` | int 1–20 | 3 | `grid` only |
| `width` | number | – | `flow` only, required |
| `gap` | number 0–400 | `GAP` (24) | |
| `align` | `start \| center \| end` | `start` | cross axis: top/left in the issue's words |
| `cardSize` | `keep \| uniform \| fit` | `keep` | cards only |
| `origin` | `"keep" \| {x, y}` | `keep` | first element's current place |

Refused: mixed cards and frames; computed extent above `MAX_FRAME_SIZE` (answer gives needed size, limit, alternatives).

## Placement options (added to `board_place`, `board_move`, `board_frame`)

| Field | Type | Default |
|---|---|---|
| `exact` | boolean | false (today's avoidance) |
| `align` | `start \| center \| end` | `start` (needs `exact`) |
| `push` | boolean | false (needs `exact`) |

## Group move actions

New action in `CockpitAction`:

```ts
{ type: "board.geometry"; items: { id: string; x?: number; y?: number; w?: number; h?: number }[] }
```

Frames move with their cards; cards stay in their frame and the frame is fitted; pinned cards are refused by the tools before the action (listed as skipped). `board_offset`, `board_align`, `board_distribute` and `board_layout` each compute positions, then send one `board.geometry`.

## ActionGroup (changed)

| Field | Change |
|---|---|
| `moved` | new, `string[]`: ids whose geometry or frame the group changed (diff in `persistGroup`) |
| `actions` | hand moves add a summary `{ type: "layout", label }` |

Undo: restore snapshot state; for ids in `moved`, restore snapshot geometry and frame; for others keep current geometry (today's `keepDmLayout`). Hand-move groups (origin `dm`) merge with the latest group when it is a hand-move group on the same ids, younger than 5 s.

## NamedLayout (`.campaign/state/live/cockpit/layouts.json`)

```ts
{ version: 1; layouts: { name: string; savedAt: string; sessionId: string;
  frames: { title: string; id: string; x; y; w; h; color? }[];
  cards: { id: string; source: string; x; y; w; h; frameTitle?: string }[] }[] }
```

- `name`: 1–80 chars, unique (case-insensitive); saving the same name replaces.
- `source`: canonical key of the card ref (`doc:path#anchor@block`, `asset:path`, `track:id`, `image:path`); notes are not saved.
- Restore: match frame by id (same session) or title; card by id (same session) or source; elements not on the board are listed in `missing`; cards on the board but not in the layout stay. One `board.geometry` (+ frame membership) action.
- Limit: 50 layouts; the oldest is dropped with a note in the answer.

## Constants (`server/src/cockpit/layout.ts`)

- `MAX_FRAME_SIZE = 20000` (frames), card cap stays 4000.
- `slotOrder(board, frameId)` exported, built on `sortByReadingOrder`.
