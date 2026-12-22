# Implementation Plan: Clear the assistant's chat, and several assistant tabs

**Branch**: `main` | **Date**: 2026-12-22 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/010-assistant-chat-tabs/spec.md` (issue StefanoVe/yllir#158)

## Summary

The live table gets several conversations as tabs, a clear action, and a list of past conversations. Tabs answer at the same time on the same table.

**Approach:**

- **A tab is a child session of the table**, as the combat chat already is. Separate memory, separate queue and parallel answers come from existing code (R1).
- **Clear is "archive and replace"**: a new empty conversation takes the tab's place and the old one goes to the past conversations, so nothing old can leak or arrive late (R2).
- **One lock per table around each writing tool call**, in one place. Answers stay parallel, single writes take turns, slow sheet saves do not block the board (R4).
- **One live stream for all tabs**, so more tabs never mean more connections (R6).
- **Existing tables are converted once**, keeping the original file (R3).

Decisions and findings: [research.md](research.md).

## Technical Context

**Language/Version**: TypeScript. Server: Node (engines `>=20`, developed on 24). Client: Angular 21 standalone with signals. Shared types.

**Primary Dependencies**: none new.

**Storage**: JSON files under `.campaign/state/live/cockpit/<uuid>/` (not under git). New fields and one kept copy per converted table: [data-model.md](data-model.md).

**Testing**: server `npm test` (`node --test` through tsx) with the fake provider; client `npm run test:unit` (vitest); end-to-end in a real browser on a copy of `testbench/fixtures/morvalle`. No release needed.

**Target Platform**: local master screen, desktop browser and phone layout.

**Project Type**: local web app (server, client, shared types) with tools for the assistant.

**Performance Goals**: switching to a tab with 200 messages under 1 s; 5 answers in parallel; no added wait for a tool call when only one tab is working.

**Constraints**:

- The number of live connections does not grow with tabs.
- Tool names, inputs and answers do not change.
- The home chat, the projector and the combat rules are not touched.
- Tool texts and server errors in Italian, as today; screen texts in both languages; contracts in English.
- Parallel executors never share a file.

**Scale/Scope**: 4 new server files, 9 edited server files, shared types, 3 new client parts, about 8 edited client files, 2 text files, `API.md`.

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template, so it sets no gates. The rules of `CLAUDE.md` apply and pass:

- **Single source:** open or past is decided by the table's `tabs` and the child's `archivedAt`, with a repair rule when a crash splits them; the name is derived, not stored.
- **YAGNI:** no renaming, reordering, search or per-tab model.
- **Mechanics in code:** locking, order, archive and conversion are deterministic.
- **Master-only notes:** conversations stay in the local state folder; nothing new reaches the projector.
- **Reversible changes:** no user document changes; the converted file is kept.
- **Frontend:** UI briefs load `frontend-design` and `dashboard-design:dashboard-design`.
- **Executors:** Haiku sub-agents write, the main agent briefs and reviews.

Post-design re-check: unchanged, pass.

## Project Structure

### Documentation (this feature)

```text
specs/010-assistant-chat-tabs/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── api.md
│   └── client.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
master-screen/
├── shared/src/cockpit-types.ts                 # kind "chat", tabs, archivedAt, recall, ChatView, PastChat, events, ActionGroup.chatId
├── server/src/cockpit/chats.ts                 # new: open, clear, close, reopen, delete, repair, past list
├── server/src/cockpit/chats-convert.ts         # new: one-time conversion of existing tables
├── server/src/cockpit/chats-api.ts             # new: the routes of contracts/api.md
├── server/src/cockpit/tool-locks.ts            # new: lock classes and per-table lock
├── server/src/cockpit/store.ts                 # chat children, tabs, archive, tables-only list, chatId on groups
├── server/src/cockpit/turns.ts                 # chat turns on the table's state, stop a conversation, recover children
├── server/src/cockpit/prompt.ts                # earlier messages after a reopen, one sentence on shared table
├── server/src/cockpit/mcp.ts                   # tool calls through the locks, token re-check
├── server/src/cockpit/{tools,board-tools}.ts   # sheet tools' board step under the table lock, board_undo refusal
├── server/src/cockpit/live.ts                  # evidence from every conversation, clear of the combat chat
├── server/src/cockpit/{api,index,view}.ts      # mount routes, publish children on the table's stream, chats in the view
├── server/src/cockpit/*.test.ts                # new and updated tests
├── client/src/app/cockpit/chat/chat-tabs.service.ts   # new: ChatSource of the table, selection, read marks
├── client/src/app/cockpit/chat/chat-tabs.*            # new: the strip
├── client/src/app/cockpit/chat/past-chats.*           # new: the list
├── client/src/app/cockpit/chat/{chat,composer}.*      # strip slot, unsent text per conversation, switch behaviour
├── client/src/app/cockpit/{cockpit.service,cockpit}.* # events with chatId, provider wiring, any-tab activity
├── client/src/app/cockpit/combat/{combat-chat.service,combat-overlay}.*  # clear in the combat chat
├── client/src/app/i18n/parts/live-agent.{it,en}.ts
└── API.md
```

**Structure Decision**: existing master screen layout. New behaviour goes into new files; the shared big files are edited by one executor at a time.

## Work order (for tasks)

1. **Shared types** (alone).
2. **Foundations**: `store.ts`; then in parallel `chats.ts`, `chats-convert.ts`, `tool-locks.ts`, each with its tests.
3. **Parallel answers**: `turns.ts` with `prompt.ts`; `mcp.ts` with `tools.ts` and `board-tools.ts`; `live.ts`. Gate: quickstart checks 4 to 7 pass before any UI work.
4. **Routes and events**: `chats-api.ts`, then `api.ts`, `index.ts`, `view.ts`.
5. **Client service**: `cockpit.service.ts`, then `chat-tabs.service.ts`.
6. **Client UI**, by story: clear and tabs (US1, US2), marks (US3), close (US4), past conversations (US5), combat clear.
7. `API.md`, quickstart run, versions, news, commit.

US1 and US2 ship together: both rest on the same storage change.

## Risks

| Risk | Answer |
|---|---|
| Lost or mixed board changes with two tabs writing | Lock per table, 20-round test, and the gate in step 3 |
| A chat lost in the conversion | Kept original, interruption tested at each write, a real 0.37.4 table as test data |
| Parallel answers reach the plan's usage limit sooner | Accepted in the spec; an error shows in the tab it belongs to |
| Many existing tests send messages to the table id | They move to a conversation id through one helper in `test-helpers/cockpit-harness.ts` |
| Other sessions edit `turns.ts` meanwhile (two commits today) | Read it from HEAD before each brief |

## Versions and changelog

- `master-screen/VERSION` 0.37.4 → 0.38.0; same version and release URL in `yllir/master-screen.json`.
- `yllir/.claude-plugin/plugin.json`: patch bump, read from HEAD at commit time.
- `yllir/news/<framework version>.md`: several conversations at the live table, clearing one, finding past ones; existing chats stay; nothing to decide; no document touched.
- Commit message with `Refs #158`; `Fixes #158` only when the acceptance is met.

## Complexity Tracking

| Item | Why needed | Simpler alternative rejected because |
|---|---|---|
| Table lock around writing tools | Tools read, compute, then write in separate steps | One answer at a time was rejected by the author |
| Conversion of existing tables | The chat is stored inside the table today | A permanent first tab would be a special case in every action |
| Earlier messages in the prompt after a reopen | The assistant's stored memory may be gone | Relying on it would make a reopened conversation forget without notice |
