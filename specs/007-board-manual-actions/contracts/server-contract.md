# Server contract: spec 007

## Board actions (shared by the master and the agent)

- `module.show` accepts `ref.block` on `doc` references (see data-model). It is rejected when the document does not exist, as today. It is accepted when the anchor or block cannot be found, because resolution is done at show time.
- `module.show` with a `doc` reference sent by the client: the actions endpoint (`POST /api/cockpit/sessions/:id/actions`) **replaces `kind`** with the kind of the document's category (one shared helper, the same rule that `board_place` validates). The response and the board state are the same as for the agent placing that document.
- Duplicate: `module.show` without `id`, whose kind and reference match an existing card, updates that card and does not add one (existing behavior).

## Card resolution (`cockpit/resolvers.ts`)

The order of checks for a `doc` reference with a `block`:

1. The document is missing: `missing` (today).
2. The anchor is set and missing: `missing`.
3. The block is found (R2): `summary` is the block text, and `master` is set from its part.
4. The block is not found: `summary` is the section, and `fallback: true` is set.

`master: true` for any block or section that comes from the master part.

## Markdown render (`docs/markdown.ts`)

- Addressable block elements and images carry `data-block-anchor` and `data-block` (see data-model).
- The numbering function is exported and is the only one: the resolver and the renderer both call it.
- The sanitizer allows these two attributes and nothing else new.

## Agent tools (`cockpit/tools.ts`)

- `board_place` and `board_stage`: a document item may carry `quote` (at most 200 characters) with `anchor`. The server finds the block under the anchor whose text contains the quote (normalized). If several match, the first one is used. If none match, the call fails with the anchor's block list. The card stored is the same `doc` + `block` as a manual block card.
- `get_board`: a block card shows `path#anchor ¶n "first 60 chars"`, so the agent can move, frame, link and remove it by id like any card.
- Tool descriptions and field descriptions stay in Italian, as today.

## Projector

Unchanged. A test asserts that the projection never contains a board card, a block card or `master` content.
