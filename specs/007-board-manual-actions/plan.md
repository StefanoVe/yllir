# Implementation Plan: Put document blocks and music on the board by hand

**Branch**: `main` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/007-board-manual-actions/spec.md` (issue StefanoVe/yllir#152)

## Summary

The master gets, by hand, what today only the agent can do on the board:

- a card for any block of a document: heading, paragraph, list item, table row or image;
- music cards;
- new frames;
- editing the scene;
- creature cards that can start a fight.

The cards' actions stay usable at every zoom.

**Approach:**

- **Same path:** every control sends the existing board actions through the same endpoint and apply path as the agent tools.
- **Block reference:** the `doc` card reference gains an optional `block` (position under its heading plus a text fingerprint). The server resolves it on every show: it follows the source, falls back to the section, and reports "missing" only when the heading is gone.
- **One numbering rule:** the server renderer numbers blocks with the same function the resolver uses, so the document window reads the block addresses straight from the HTML.
- **Card kind:** the actions endpoint sets the kind of a client document card from the campaign's categories. This fixes creatures coming out as generic cards.
- **Card layout:** card actions move into a corner layer sized against the zoom (constant 28 px on screen), and card content is redone per zoom level.

## Technical Context

**Language/Version**: TypeScript. Master screen server: Express on Node 24. Client: Angular standalone with signals. Shared types.

**Primary Dependencies**: none new. markdown-it and sanitize-html are already used.

**Storage**: the board state in the existing session store. Block references are part of card references. Nothing is written to campaign documents.

**Testing**: master screen server tests (`node --test` via `npm test`) and client specs (headless). The end-to-end checks of [quickstart.md](quickstart.md) run on a copy of a testbench campaign.

**Target Platform**: the local master screen in a desktop browser, plus touch (tablets).

**Project Type**: local web app (server, client, shared types).

**Performance Goals**: a card appears within 1 s of the click (Story 1). Resolving a block costs one parse of a document that is already cached.

**Constraints**:

- Italian and English through i18n parts.
- Agent tool texts stay in Italian.
- Master-only content never reaches the projector or public views.
- No new always-visible toolbar control beyond +3 (SC-006).
- UI briefs load `frontend-design` and `dashboard-design:dashboard-design`.

**Scale/Scope**: about 6 server files, about 12 client files, 2 shared type files, new i18n parts, `API.md`.

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template, so it sets no gates. The rules of `CLAUDE.md` apply and pass:

- **Single source:** one block numbering function, one category-to-kind rule, one apply path.
- **Mechanics in code:** deterministic code does the mechanics.
- **Master-only notes:** the master-only rule is kept and tested.
- **Tests and versions:** tests go next to the touched code, and the versions are bumped (below).
- **Executors:** Haiku sub-agents do the writing; UI briefs load the two design skills.

Re-checked after design: no violation.

## Project Structure

### Documentation (this feature)

```text
specs/007-board-manual-actions/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── server-contract.md
│   └── client-contract.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
master-screen/shared/src/types.ts                         # SourceRef.block, card content master/fallback
master-screen/server/src/docs/markdown.ts (+ test)        # block numbering fn; data-block attrs; sanitizer allow
master-screen/server/src/cockpit/actions.ts (+ test)      # doc ref schema block; refsEqual with block
master-screen/server/src/cockpit/resolvers.ts (+ test)    # block resolution: found / fallback / missing; master flag
master-screen/server/src/cockpit/doc-kind.ts (new, + test) # category → module kind, shared by api.ts and tools.ts
master-screen/server/src/cockpit/api.ts (+ test)          # normalize kind of client doc module.show
master-screen/server/src/cockpit/tools.ts (+ test)        # board_place quote → block; get_board block line
master-screen/server/src/cockpit-host/refs.ts (+ test)    # inPublicText per image
master-screen/server/src/routes/projector.test.ts         # projection never holds card text or master content
master-screen/client/src/app/cockpit/board-view.service.ts (new, + spec) # view centre
master-screen/client/src/app/reader/doc-body.ts, doc-body.css (+ spec)    # boardIcons input, icons, touch
master-screen/client/src/app/cockpit/modals/document-modal.ts (+ spec)    # send module.show, toast, centre on close
master-screen/client/src/app/music/music-result.*, music-dock.* (+ specs) # add to board
master-screen/client/src/app/cockpit/canvas/canvas.{ts,html,css} (+ spec) # toolbar groups, new frame, card action layer, per-zoom content
master-screen/client/src/app/cockpit/canvas/geometry.ts (+ spec)          # inverse zoom, detail content per level
master-screen/client/src/app/cockpit/board/board.{ts,html} (+ spec)       # drop docKind; scene edit
master-screen/client/src/app/i18n/parts/board-manual.{it,en}.ts (new) + it.ts/en.ts registration
master-screen/API.md
master-screen/VERSION 0.35.0, yllir/master-screen.json, yllir/.claude-plugin/plugin.json (patch), yllir/news/<v>.md
```

**Structure Decision**:

- **Server:** owns block numbering, resolution, the kind rule and the agent tools.
- **Client:** owns the icons, the toasts, the view centre and the card layout.
- **Shared:** only the types.

## Delivery slices (for /speckit-tasks)

Parallel executors never share a file:

1. **Shared types + server blocks**: `types.ts`, `markdown.ts`, `actions.ts`, `resolvers.ts`, `cockpit-host/refs.ts`, `routes/projector.test.ts`. Covers R2, R3, the server part of R5 and FR-008. Goes first, because the other slices use its types.
2. **Server kind + agent tools**: `doc-kind.ts`, `api.ts`, `tools.ts`. Covers R7 and the agent part of R2. Starts after 1.
3. **Client i18n scaffold**: the new parts files with every key of slices 4–7, and their registration in `it.ts` and `en.ts`. Goes before 4–7, so those slices never touch the shared i18n files.
4. **Client document window**: `board-view.service.ts`, `doc-body.*`, `document-modal.ts`, and the fullscreen viewer in `cockpit/support/cockpit-viewer.ts` (no "project" for master cards). Covers R4 and R5. Starts after 1 and 3.
5. **Client music**: `music-result.*`, `music-dock.*`. Covers R6. Starts after 3 and 4 (it needs `BoardViewService`).
6. **Client board controls**: `board.{ts,html}` (drop `docKind`, scene edit). Covers R7 on the client, R8 and the "new frame" handler wiring. Starts after 3.
7. **Client canvas**: `canvas.*` and `geometry.ts` (toolbar groups, new frame, card action layer, per-zoom content, writing the view centre). Covers R9 and R10. Starts after 3 and 4. It edits files that slice 6 does not.
8. **Docs, versions, news**: `API.md`, the master screen minor bump with the pin, the framework patch bump, the news file. One commit `Refs #152`.

## Questions for the author (before /speckit-tasks)

- **Q-P1** (R9): at the farthest zooms a card is smaller on screen than a 28 px button. May the action buttons overhang the card edge there, staying fully visible and clickable? The alternative is to stop zooming out once a card gets that small. Proposed: overhang.
- **Q-P2** (R8): the manual reorder inside a frame is done by dragging. "Arrange" on that frame then keeps the cards in their visual order (top to bottom, left to right), with no new button. Proposed: yes.

## Phase 0 and 1

See [research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md).

## Complexity Tracking

No violations to justify.
