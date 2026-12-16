# Implementation Plan: Board layout tools for the assistant, and clicks that do not select text

**Branch**: `main` | **Date**: 2026-12-16 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/009-board-layout-tools/spec.md` (issue StefanoVe/yllir#157)

## Summary

Fix the text selection on board clicks, and give the assistant precise board tools: filtered reads with coordinates, write answers that carry the final state, a digest in real slot order, declarative layouts, exact relative placement (opt-in), group moves, larger frames, undo of the last change of anyone, and named layouts kept across sessions.

**Approach:**

- **One order, one state.** `slotOrder` (from the reading order arrange already uses) and `elementStates` are the only sources of slot and geometry for reads, write answers and the digest. Write answers diff the board before and after, so frames that grew are reported.
- **One geometry action.** `board_layout`, `board_offset`, `board_align`, `board_distribute` and layout restore compute positions with pure functions, then send one new `board.geometry` action.
- **Undo that undoes geometry.** Groups record the ids they moved; undo restores their geometry and keeps the master's later moves of other elements. Hand drags become undo steps (author, 2026-12-16), merged within 5 s. `board_undo` uses the same store undo.
- **Opt-in exact placement.** `exact`, `align`, `push` on `near` + `side`; default unchanged (author, Q2).
- **Named layouts at campaign level**, keyed by card source and frame title, so they restore on a later session's board.
- **Selection fix at the cause**: no native selection on the canvas surface, none started by a gesture press, editing fields excluded.

Details and the findings behind each decision: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript. Server: Node 24. Client: Angular standalone with signals. Shared types.

**Primary Dependencies**: none new (`@dagrejs/dagre` is already a server dependency).

**Storage**: cockpit session state (`session.json`, `undo.json`) gains `moved` on groups; new campaign-level `.campaign/state/live/cockpit/layouts.json` (git-ignored like all `.campaign/state/`).

**Testing**: server `node --import tsx --test` (`npm test` in `master-screen/server`), client headless specs; real-browser check for native selection; end-to-end on a copy of a testbench campaign. No release needed.

**Target Platform**: local master screen, desktop browser and tablets.

**Project Type**: local web app (server, client, shared types) with an MCP tool surface for the assistant.

**Performance Goals**: any board tool on a 300-card board answers in under 200 ms on the server; a filtered read of one frame is under 4 KB.

**Constraints**:

- Tool descriptions and errors in Italian like today's; contracts in English.
- Existing tool inputs and behavior stay valid (no `exact` → today's placement; no filter → today's reads).
- Master-only marks survive every new path; nothing new reaches the projector.
- Parallel executors never share a file; `tools.ts`, `actions.ts`, `store.ts`, `prompt.ts` are edited by one executor at a time.
- UI briefs load `frontend-design` and `dashboard-design:dashboard-design`.

**Scale/Scope**: about 5 new server files with tests, edits to `tools.ts`, `actions.ts`, `store.ts`, `layout.ts`, `prompt.ts`, `mcp.ts` allowlist, shared types, 2 client files + specs, 2 i18n parts, `API.md`.

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template, so it sets no gates. The rules of `CLAUDE.md` apply and pass:

- **Single source:** one slot order, one element state, one geometry action, one undo store.
- **Mechanics in code, the agent judges:** all geometry is computed by deterministic functions; the agent picks targets and modes.
- **Master-only notes:** layouts store geometry and sources only, never text; projector untouched.
- **Campaigns are git repos:** layouts live in `.campaign/state/` (ignored, local), like boards; no user documents touched; no migration.
- **Tests and versions:** tests next to the code; versions bumped (below).

Post-design re-check: unchanged, pass.

## Project Structure

### Documentation (this feature)

```text
specs/009-board-layout-tools/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── agent-tools.md
│   └── client-contract.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
master-screen/
├── shared/src/cockpit-types.ts                     # ElementState, board.geometry action, ActionGroup.moved, placement options
├── server/src/cockpit/layout.ts                    # slotOrder, MAX_FRAME_SIZE, exact/align/push placement, export runDagre
├── server/src/cockpit/layout-modes.ts              # new: row, column, grid, flow, tree, offset, align, distribute (pure)
├── server/src/cockpit/board-state.ts               # new: elementStates, filterBoard, diffChanged
├── server/src/cockpit/layouts-store.ts             # new: named layouts file, save/list/restore matching
├── server/src/cockpit/board-tools.ts               # new: board_layout, board_offset, board_align, board_distribute, board_undo, board_layout_*
├── server/src/cockpit/actions.ts                   # board.geometry, frame size cap 20000
├── server/src/cockpit/store.ts                     # moved ids per group, geometry-aware undo, layout() records merged groups
├── server/src/cockpit/tools.ts                     # get_board filters, WriteResult for every write tool, register board-tools, allowlist
├── server/src/cockpit/prompt.ts                    # digest in slot order, dropped-by-frame note, placement guidance
├── server/src/cockpit/*.test.ts                    # new and updated tests
├── client/src/app/cockpit/canvas/canvas.css        # user-select rules
├── client/src/app/cockpit/canvas/interactions.ts   # prevent native selection on gesture press
├── client/src/app/i18n/parts/live-agent.{it,en}.ts # "moved by hand" label
└── API.md                                          # new tools and options
```

**Structure Decision**: existing master screen layout. New logic goes into new files, so pure math, state helpers and the layouts store can be written by parallel executors; the shared big files are edited in sequence.

## Work order (for tasks)

1. Shared types (alone).
2. In parallel: `layout.ts` + `layout-modes.ts` (pure math and tests); `board-state.ts` (tests); `layouts-store.ts` (tests); client selection fix (specs).
3. `actions.ts` then `store.ts` (geometry action, size cap, undo, hand-move groups).
4. `tools.ts` + `board-tools.ts` (reads, write results, new tools), then `prompt.ts` (digest, guidance).
5. `API.md`, quickstart run, versions.

## Versions and changelog

- `master-screen/VERSION` 0.36.0 → 0.37.0 (new features); same version and release URL in `yllir/master-screen.json`.
- `yllir/.claude-plugin/plugin.json` patch bump (read it from HEAD at commit time).
- `yllir/news/<framework version>.md`: in plain words, the board no longer selects text when clicking cards; the assistant arranges the board more precisely; drags can be undone; the assistant can save and recall layouts. No decision needed; no documents touched.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Geometry-aware undo (`moved` per group) | Undo of any layout tool is otherwise a no-op (`keepDmLayout`) | Plain snapshot restore would wipe the master's later drags |
| Named layouts keyed by source | Card ids differ between sessions | Keying by id restores nothing in a later session |
