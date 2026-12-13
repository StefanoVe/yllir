# Implementation Plan: Dedicated toolbar buttons to add each kind of card

**Branch**: `main` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/008-toolbar-card-kinds/spec.md` (issue StefanoVe/yllir#156)

## Summary

The board toolbar's add group gains four always-visible kind buttons (creature, character, place, music) and a "more kinds" menu (player character, item, lore, plot, map, battle map, image). "Add sheet", "add note" and "new frame" stay as they are.

**Approach:**

- **One picker, three sources.** The existing "add sheet" dialog becomes a picker with a mode: `doc` (optionally filtered to one card kind), `music` (music library search) or `archive` (campaign images of one kind, plus "upload from the computer" for images). No second dialog.
- **Kind filter from the server's rule.** `/api/docs` already returns each document's card kind (0.35.1, `docCardKind`), so filtering by kind on the client reuses the one category-to-kind rule (FR-003).
- **Same actions as today.** Documents go through `module.show` with a `doc` ref (the server sets the kind); music through `MusicBoardAdd`; archive images through `module.show` with an `asset` ref, as the document window does. Uploads use the existing upload path.
- **One duplicate rule.** Before sending, the picker checks the board with the existing `sameRef` and focuses the card already there (the generic "add sheet" gains this too).
- **One new endpoint.** `GET /api/cockpit/images?q=&kind=` lists archive images for the picker, from the same image index and search the agent's `find_images` uses.

## Technical Context

**Language/Version**: TypeScript. Server: Node 24. Client: Angular standalone with signals. Shared types.

**Primary Dependencies**: none new.

**Storage**: none new; cards go into the existing board state.

**Testing**: server `node --test` (`npm test`), client headless specs; quickstart end-to-end on a copy of a testbench campaign.

**Target Platform**: local master screen, desktop browser and tablets.

**Project Type**: local web app (server, client, shared types).

**Performance Goals**: the filtered list shows on open with no extra request for documents (index already loaded); archive and music searches answer within 300 ms of the last key on a testbench campaign.

**Constraints**:

- Italian and English through i18n parts; button icons from `MODULE_KINDS`.
- Toolbar: at most +5 always-visible controls over 0.35.1 (spec SC-006, author decision), all in the add group.
- Master-only content keeps its mark; nothing new reaches the projector.
- No canon writes (`sheet_create` stays agent-only).
- UI briefs load `frontend-design` and `dashboard-design:dashboard-design`.

**Scale/Scope**: 1 server route + test, about 6 client files + specs, 2 i18n parts, `API.md`.

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template, so it sets no gates. The rules of `CLAUDE.md` apply and pass:

- **Single source:** one category-to-kind rule (server), one picker, one duplicate check (`sameRef`), one image index and search.
- **Mechanics in code:** filtering and duplicate checks are deterministic.
- **Master-only notes:** archive list is master-screen only; cards keep the existing master flag; projector untouched.
- **Tests and versions:** specs next to touched code; versions bumped (below).

Post-design re-check: unchanged, pass.

## Project Structure

### Documentation (this feature)

```text
specs/008-toolbar-card-kinds/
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
master-screen/
├── server/src/cockpit/api.ts                 # GET /api/cockpit/images
├── server/src/cockpit/images-route.test.ts   # new
├── client/src/app/cockpit/canvas/canvas.html # add group: kind buttons + "more kinds" menu
├── client/src/app/cockpit/canvas/canvas.ts   # addKind output, menu state
├── client/src/app/cockpit/board/add-kinds.ts # new: the kind table (kind, source, visible)
├── client/src/app/cockpit/board/board.ts     # picker modes, filter, duplicate check, choose
├── client/src/app/cockpit/board/board.html   # picker title, empty text, music/archive rows, upload row
├── client/src/app/cockpit/board/board.css
├── client/src/app/cockpit/board/board.add-kinds.spec.ts   # new
├── client/src/app/cockpit/canvas/canvas.add-kinds.spec.ts # new
├── client/src/app/i18n/parts/board-manual.{it,en}.ts
└── API.md
yllir/.claude-plugin/plugin.json, yllir/master-screen.json, yllir/news/<version>.md
master-screen/VERSION
```

## Delivery slices (for /speckit-tasks)

1. **Server**: images endpoint + test + `API.md` (independent).
2. **Kind table and toolbar**: `add-kinds.ts`, canvas buttons and menu, i18n, canvas spec.
3. **Picker**: doc mode with kind filter and empty state, duplicate check for every mode, board spec (Story 1, needs 2).
4. **Music and archive modes**: music search, archive list and upload row (Story 2, needs 1–3).
5. **Versions and news**: master screen 0.36.0, framework patch, news file; quickstart run.

Slices 1 and 2 can run in parallel (no shared file).

## Phase 0 and 1

[research.md](research.md), [data-model.md](data-model.md), [contracts/](contracts/), [quickstart.md](quickstart.md).

## Complexity Tracking

| Item | Why | Simpler alternative rejected |
|---|---|---|
| New `GET /api/cockpit/images` | The client has no list of archive images; map/battle map/image buttons need one | Hiding map/battle map/image buttons: spec lists them as kinds the master adds by hand |
| Toolbar +5 controls over the spec 007 cap | Author decision 2026-12-13 (spec Clarifications) | Single "add" menu (option B), declined |
