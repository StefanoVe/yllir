# Data model: spec 007

## Document card reference (extended)

The `doc` reference is used by both board actions and agent tools. One new optional field:

| Field | Type | Rule |
|---|---|---|
| `type` | `"doc"` | unchanged |
| `path` | string | campaign-relative document path, unchanged |
| `anchor` | string? | id of the heading the card is linked to. Absent: the document itself, or a block before the first heading |
| `block` | `{ n: number; text: string }`? | **new**. Absent: the whole document, or the whole section of `anchor` (a heading card). `n` ≥ 0 is the position among the addressable blocks directly under `anchor`. `text` is the normalized fingerprint, at most 120 characters (for an image: its path) |

- Equality (duplicate check, `refsEqual`): same `path`, same `anchor`, and same `block.n` and `block.text` (or both without `block`).
- Validation: `block` without a matching document is rejected like today's `anchor`. `block.n` must be below 500.

## Card content of a block card (resolved on every show)

| Field | Meaning |
|---|---|
| `title` | document title, followed by the heading title when there is an anchor |
| `summary` | the block's current text (follows the source) |
| `master` | **new**, true when the block is in the master-only part. Shown as the master mark on the card |
| `fallback` | **new**, true when the block was not found under an existing heading. The card shows the heading's section |
| `missing` | existing: the anchor (heading) no longer exists |

## Block lifecycle

```text
added ──(source edited, heading kept, block similar)──▶ valid (shows new text)
added ──(heading kept, block gone or rewritten)────────▶ fallback (shows section)
added ──(heading deleted or renamed)───────────────────▶ missing (says so, opens document)
fallback/missing ──(text or heading restored)──────────▶ valid
```

## Addressable block (rendered HTML)

Which elements are blocks: see research R2, "Which elements are blocks" (`p` not inside `li` or `blockquote`, `li`, body `tr`, `blockquote`, image-only `p` as the image block, images inside text). Each one carries:

- `data-block-anchor`: the heading id, or empty;
- `data-block`: `n`.

They are written by the server renderer, kept by the sanitizer, and read by the cockpit document window. Headings carry their existing `id`, and their icon makes a section card.

## Card kinds added by hand

| From | Kind | Reference |
|---|---|---|
| document block | kind of the document's category (server rule) | `doc` with `anchor` and `block` |
| heading | kind of the document's category | `doc` with `anchor` |
| image in a document | `map` or `battlemap` (server rule, R7) | `asset` with the image path; card content `master` when no public text embeds the image |
| music track | `music` | `track` with `trackId` and `title` |
| "add sheet" | kind of the document's category (server rule, R7) | `doc` |

## Frame created by hand

`frame.add` with `title` (a default, editable at once), optional `color`, and the selected card ids. With no selection, an empty frame at the view centre.

## Board view centre (client only)

`BoardViewService.center: { x, y }` holds board coordinates of the visible centre. The canvas updates it on every pan and zoom. Before the first canvas render it is `{ x: 0, y: 0 }`.
