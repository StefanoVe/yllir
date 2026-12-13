# Data model: Dedicated toolbar buttons to add each kind of card

No stored data changes. Client-side structures only, plus one read-only response.

## AddKind (client, `cockpit/board/add-kinds.ts`)

| Field | Type | Rule |
|---|---|---|
| `kind` | `ModuleKind` except `note` | one entry per kind of R3 |
| `source` | `"doc" \| "music" \| "archive"` | from R3 |
| `visible` | boolean | true only for enemy, npc, location, music |
| `label` | `TranslationKey` | "Add a creature", … (IT/EN) |
| icon | from `MODULE_KINDS[kind].icon` | not duplicated |

Order: visible ones first (enemy, npc, location, music), then menu (pc, item, lore, plot, map, battlemap, image).

## Picker state (client, `board.ts`)

| Field | Type | Rule |
|---|---|---|
| `addAt` | point \| null | existing: where the card goes (view centre) |
| `addMode` | `{ source: "doc"; kind?: ModuleKind } \| { source: "music" } \| { source: "archive"; kind: "map" \| "battlemap" \| "image" }` | `doc` without kind = today's "add sheet" |
| `addQuery`, `addIndex` | existing | |
| results | computed / fetched | doc: index filtered by kind and query (max 8); music: `/api/music/tracks?q=`; archive: `/api/cockpit/images?q=&kind=` |

Transitions: closed → open(mode) on a button or menu item → closed on choose, Esc or close. Choosing: duplicate → focus + toast; else action → toast "added".

## ArchiveImage (response of `GET /api/cockpit/images`)

`{ path: string; title: string; kind: "map" | "battlemap" | "image"; area: string; audience: "master" | "players" }`. `card` images are reported as `image`.
