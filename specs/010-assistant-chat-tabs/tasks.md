---

description: "Tasks for clearing the assistant's chat and several assistant tabs (issue #158)"
---

# Tasks: Clear the assistant's chat, and several assistant tabs

**Input**: `specs/010-assistant-chat-tabs/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included. The quickstart lists the checks, and CLAUDE.md requires green tests before the commit. Write each test task before the code it covers, and see it fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`.

- `[P]` means different files and no dependency on an open task of the same phase.
- Executors follow CLAUDE.md: Haiku sub-agents write, the main agent briefs and reviews. Two parallel agents never write the same file. `store.ts`, `turns.ts`, `chats.ts`, `chats-api.ts`, `cockpit.service.ts` and `chat-tabs.*` have one writer at a time.
- Other sessions may edit `turns.ts`: read it from HEAD before each brief.
- Every brief that writes UI loads `frontend-design` and `dashboard-design:dashboard-design`.
- Server errors and tool texts are in Italian, in the style of the existing ones. Screen texts are in both languages.

## Path conventions

- Server: `master-screen/server/src/cockpit/`. Shared types: `master-screen/shared/src/cockpit-types.ts`. Client: `master-screen/client/src/app/cockpit/`. Texts: `master-screen/client/src/app/i18n/parts/live-agent.{it,en}.ts`.
- Server checks: `cd master-screen/server && npm run typecheck && npm test`. Client checks: `cd master-screen/client && npm run test:unit`.

## Phase 1: Setup

- [X] T001 Run the server and client checks in `master-screen/` and record any failure that already exists (for example the flaky ones of #150 and #159) in a comment on #158.
- [X] T002 Save a table folder made by the current version as test data in `master-screen/server/src/cockpit/test-helpers/table-0.37.4/`: `session.json`, `undo.json` and `live.json` with synthetic content only. It has a chat of at least 12 messages, two cards, one undo step, a log entry whose evidence is a chat message, and a `providerSessionId`. Make it with the current store, before any change to it.

## Phase 2: Foundational (blocks every story)

**Purpose**: a table whose chat lives in a conversation of its own, converted without loss, shown by the current screen as one chat.

- [X] T003 Add the types to `master-screen/shared/src/cockpit-types.ts`: kind `"chat"`, `tabs`, `archivedAt`, `recall`, `migratedFrom`, `ActionGroup.chatId`, `ChatView`, `PastChat`, `CockpitSessionView.chats` (data-model.md), and the event changes of contracts/api.md "Events". New fields are optional where old files lack them. Types only; server and client compile.
- [X] T004 Write failing tests in `master-screen/server/src/cockpit/cockpit-chats-store.test.ts`: a chat child needs a parent; `list()` returns tables only; children of both kinds are deleted with the table, archived ones included; an archived conversation refuses a message with 409.
- [X] T005 Extend `master-screen/server/src/cockpit/store.ts` to pass T004:
  - `create` accepts kind `"chat"` with the parent rule of data-model.md `Conversation.parentId`, and an empty title;
  - a method that lists the children of a table by kind (`threads()` keeps its meaning);
  - setters for data-model.md `Table.tabs`, `Conversation.archivedAt` and `Conversation.recall`;
  - `appendMessage` refuses when `archivedAt` is set;
  - `persistGroup` stores data-model.md `ActionGroup.chatId` from its `meta`.
- [X] T006 [P] Write failing tests in `master-screen/server/src/cockpit/chats-convert.test.ts`, using T002: messages, turns, model and `providerSessionId` move to one child and message ids do not change; `session.pre-tabs.json` equals the original; a second run changes nothing; stopping after each single write and running again loses and duplicates nothing; a table with an empty chat gets one empty conversation.
- [X] T007 [P] Write failing tests in `master-screen/server/src/cockpit/chats.test.ts` for `ensureTabs`: each case of data-model.md "Repair on read", and data-model.md "Rules" 1 and 2 after it.
- [X] T008 Create `master-screen/server/src/cockpit/chats-convert.ts` to pass T006, following research.md R3 and data-model.md `Conversation.migratedFrom`. Depends on T005.
- [X] T009 Create `master-screen/server/src/cockpit/chats.ts` to pass T007: a `CockpitChats` class with one queue per table, `ensureTabs(tableId)` (converts, then repairs), `views(tableId)` for `ChatView[]`, and the derived name (data-model.md "Name"). Export the home chat's `titleFromText` from `master-screen/server/src/chat/store.ts` and reuse it. Depends on T008.
- [X] T010 Write failing tests in `master-screen/server/src/cockpit/cockpit-chat-turns.test.ts`: a turn of a chat child uses the table's board, log and model with its own messages only; its tools change the table; its groups carry `chatId`; after a restart, an interrupted answer in a chat **and** in a combat chat is marked as interrupted (research.md R10).
- [X] T011 Change `master-screen/server/src/cockpit/turns.ts` to pass T010: the state session is the parent for both kinds of child; `recover()` covers children; add `stopConversation(id)`, which drops the queue, cancels the running turn and waits for it; add `isBusy(id)`. Depends on T005.
- [X] T012 [P] Change `knownEvidence` in `master-screen/server/src/cockpit/live.ts` to accept master messages of every conversation of the table, open or archived (research.md R7), with tests in `master-screen/server/src/cockpit/cockpit-live.test.ts`: a new entry citing an archived message is accepted, and an old entry citing a deleted conversation can still be corrected. Depends on T005.
- [X] T013 Publish chat children on the table's stream in `master-screen/server/src/cockpit/index.ts` (contracts/api.md "Events"), and add `chats` to the view and the snapshot in `master-screen/server/src/cockpit/view.ts`. Tests in `master-screen/server/src/cockpit/cockpit-chats-events.test.ts`: `chatId` is on `message`, `delta` and `turn`; a chat child never publishes `state` or `deleted`; the combat chat's stream is unchanged. `delta` is published in `turns.ts`, so this follows T011. Depends on T009.
- [X] T014 Apply contracts/api.md "Changed routes" in `master-screen/server/src/cockpit/api.ts`, with tests in `master-screen/server/src/cockpit/cockpit-chats-routes.test.ts`. The table is converted on the first read of any table route. Depends on T011 and T013.
- [X] T015 Move existing server tests that send messages to a table id onto its first conversation, through one helper in `master-screen/server/src/cockpit/test-helpers/cockpit-harness.ts`. Files: `cockpit-turns.test.ts`, `cockpit-tools.test.ts`, `cockpit-model.test.ts`, `cockpit-live.test.ts`, `cockpit-store.test.ts`. Change only how the message is sent, never what is asserted. Depends on T014.
- [X] T016 Handle the new events in `master-screen/client/src/app/cockpit/cockpit.service.ts` (`chats` in the session; `message`, `delta` and `turn` by `chatId`; unknown conversations ignored) and stop it being a `ChatSource`. Specs in `master-screen/client/src/app/cockpit/cockpit.service.chats.spec.ts`. Depends on T003.
- [X] T017 Create `master-screen/client/src/app/cockpit/chat/chat-tabs.service.ts`, the table's `ChatSource` (contracts/client.md "Code boundaries"): the selected conversation, `send` and `cancel` on it, selection kept per table in `localStorage` with fallback to the first tab. Provide it in `master-screen/client/src/app/cockpit/cockpit.ts`, where `active` now means any conversation. Specs in `chat-tabs.service.spec.ts` next to it. Depends on T016.

**Checkpoint**: server and client checks are green. The live table looks and works as before with one chat, and the T002 table opens complete.

## Phase 3: User Story 1 - Clear the current chat (P1) 🎯 MVP

**Goal**: one action empties the chat and the assistant's memory of it. The table does not change and the messages are kept.

**Independent test**: tell the assistant a detail recorded nowhere, clear, ask for it: it does not know it, and board and log are unchanged.

### Tests

- [X] T018 [P] [US1] Add failing tests to `master-screen/server/src/cockpit/chats.test.ts` for clear: same tab position; old conversation archived with its messages; empty conversation unchanged; busy without `stop` gives 409 `chat-busy` and changes nothing; with `stop` it ends the answer and drops waiting messages; two clears at once archive once; board, scene, log, fight, history and other tabs are equal before and after.
- [X] T019 [P] [US1] Add failing tests to `master-screen/server/src/cockpit/cockpit-chat-turns.test.ts`: after a clear, the captured input of the next turn has no text of the old messages and no `resume`; no late text reaches the new conversation.
- [X] T020 [P] [US1] Add failing tests to `master-screen/server/src/cockpit/cockpit-combat-thread.test.ts`: clearing the combat chat creates a new one for the same fight, archives the old one, and leaves round, turn and hit points equal; without an active fight it gives 409.

### Implementation

- [X] T021 [US1] Implement clear in `master-screen/server/src/cockpit/chats.ts` with the write order of data-model.md "Transitions" and the stop rule of research.md R9, to pass T018 and T019.
- [X] T022 [US1] Implement the combat chat clear in `master-screen/server/src/cockpit/live.ts`, keeping the thread's model and publishing the table's state afterwards, to pass T020.
- [X] T023 [US1] Create `master-screen/server/src/cockpit/chats-api.ts` with `/chats/:chatId/clear` and `/combat/thread/clear` (contracts/api.md), mount it in `api.ts`, publish the `chats` event with `replaced`, and add route tests to `cockpit-chats-routes.test.ts`. Depends on T021 and T022.
- [X] T024 [US1] Add `clear()` to `master-screen/client/src/app/cockpit/chat/chat-tabs.service.ts`: on `chat-busy` it reports that a confirmation is needed, then repeats with `stop: true`; it follows `replaced`; on failure the messages stay and `chatError` says the chat was not cleared. Specs next to it. Depends on T023.
- [X] T025 [US1] Add the Clear action and its in-place confirmation to the chat header in `master-screen/client/src/app/cockpit/chat/chat.{ts,html,css}` (contracts/client.md "Tab strip", row Clear), with texts in `live-agent.{it,en}.ts` and specs in `chat.spec.ts`. T032 later moves it into the strip. Depends on T024.
- [X] T026 [US1] Add Clear to the combat chat in `master-screen/client/src/app/cockpit/combat/combat-chat.service.ts` and `combat-overlay.{ts,html,css}`, with specs in `combat-chat.service.spec.ts` and `combat-overlay.spec.ts`. Depends on T025 for the shared texts.

**Checkpoint**: US1 works alone in a browser, with one conversation.

## Phase 4: User Story 2 - Several assistant tabs side by side (P1)

**Goal**: independent conversations on the same table, answering at the same time.

**Independent test**: two tabs, a different message in each: separate exchanges, same board.

### Tests

- [X] T027 [P] [US2] Write failing tests in `master-screen/server/src/cockpit/tool-locks.test.ts`: every name in `COCKPIT_TOOL_NAMES` has a class; the classes are those of research.md R4; writes of one table run in arrival order; two tables do not wait for each other; reads never wait; a failed call releases the lock; a call whose token was revoked while waiting is refused.
- [X] T028 [P] [US2] Write failing tests in `master-screen/server/src/cockpit/cockpit-parallel.test.ts` with the fake provider: quickstart checks 4 (5 slow answers overlap), 5 (20 rounds of two tabs on one board, then undo back to the start) and 6 (a slow `sheet_create` does not delay `board_place`); `board_undo` is refused when the latest step belongs to another running answer, and the master's undo is not.
- [X] T029 [P] [US2] Add failing tests to `master-screen/server/src/cockpit/chats.test.ts` for open: empty, last in the strip, other tabs unchanged; same tabs, order and messages after closing and reopening the store.

### Implementation

- [X] T030 [US2] Create `master-screen/server/src/cockpit/tool-locks.ts` and apply it to every tool call in `master-screen/server/src/cockpit/mcp.ts`, to pass T027. Then take the table lock for the board step of the sheet tools in `tools.ts`, and refuse `board_undo` as in research.md R5 in `board-tools.ts`, with the running check passed through `ToolContext` by `turns.ts`. Passes T028.
- [X] T031 [US2] Implement open in `master-screen/server/src/cockpit/chats.ts` and its route in `chats-api.ts`, with the `chats` event and `opened`. Add to the table's system prompt in `master-screen/server/src/cockpit/prompt.ts` the sentence of contracts/api.md "Tools of the assistant", with a test in `cockpit-prompt.test.ts`. Passes T029.

**Gate**: quickstart checks 4 to 7 pass before any task below starts.

- [X] T032 [US2] Create the tab strip in `master-screen/client/src/app/cockpit/chat/chat-tabs.{ts,html,css}` with New conversation and Clear, and place it in `chat.html` for the table only (contracts/client.md "Tab strip" and "Keyboard and screen readers"). Add `open()` and `select()` to `chat-tabs.service.ts`. A tab takes its name as soon as its first message is sent, without a reload. Texts in `live-agent.{it,en}.ts`. Specs in `chat-tabs.spec.ts`: roles, arrow keys, Home, End, focus after New and Clear, scroll of the selected tab into view.
- [X] T033 [US2] Keep unsent text per conversation in `master-screen/client/src/app/cockpit/chat/composer.ts`, and make `chat.ts` treat a switch as a first display, not as new messages (contracts/client.md "Conversation switch"). Specs in `composer.spec.ts` (new) and `chat.spec.ts`. Depends on T032. Clearing while writing keeps the unsent text in the emptied tab.
- [X] T034 [US2] Name the conversation in the undo label, from `ActionGroup.chatId`, in `undoLabel()` of `master-screen/client/src/app/cockpit/board/board.ts`, only when the table has more than one tab. Text in `live-agent.{it,en}.ts`, spec in `board.spec.ts`. Depends on T032.

**Checkpoint**: US1 and US2 work together. With US5 it is the smallest version worth releasing.

## Phase 5: User Story 3 - See what the other tabs are doing (P2)

**Goal**: hidden tabs show working, new answer and error.

**Independent test**: send in tab A, move to B: A shows working, then new answer; opening it removes the mark.

- [X] T035 [US3] Write failing specs in `master-screen/client/src/app/cockpit/chat/chat-tabs.service.spec.ts` for the state of each tab: working, new answer, error, none; read when selected and visible, unread with the panel folded or the window hidden; marks kept after a reload; entries of vanished conversations removed.
- [X] T036 [US3] Implement the states in `chat-tabs.service.ts` to pass T035, with the last read message per conversation in `localStorage` (data-model.md "Kept in the browser").
- [X] T037 [US3] Show the states in `chat-tabs.{html,css}` with an icon and screen-reader text, announce a new hidden answer once, and make the folded panel's mark in `chat.ts` count every tab. Check that a message waiting in its own tab says so (`turn-status.ts`). Specs in `chat-tabs.spec.ts` and `chat.spec.ts`. Depends on T036.

**Checkpoint**: no answer in a hidden tab is missed.

## Phase 6: User Story 4 - Close a tab (P2)

**Goal**: a tab goes away; its messages are kept and the table stays.

**Independent test**: three tabs, close the middle one: the others and the board are unchanged.

- [X] T038 [P] [US4] Add failing tests to `master-screen/server/src/cockpit/chats.test.ts` for close: archived when it has messages, deleted when empty; the last tab is replaced by an empty one; `chat-busy` and `stop` as for clear; its changes stay and can be undone.
- [X] T039 [US4] Implement close in `chats.ts` and its route in `chats-api.ts` to pass T038, with route tests in `cockpit-chats-routes.test.ts`.
- [X] T040 [US4] Add close to `chat-tabs.service.ts` and `chat-tabs.{ts,html,css}`: button on each tab, Delete key, confirmation only on `chat-busy`, neighbour selected and focused. Texts in `live-agent.{it,en}.ts`, specs in `chat-tabs.spec.ts`. Depends on T039.

**Checkpoint**: tabs can be opened and closed freely, and one always remains.

## Phase 7: User Story 5 - Find a past conversation (P2)

**Goal**: cleared and closed conversations can be listed, read, reopened and deleted for good.

**Independent test**: clear one, close another; both are listed; reopen and continue one; delete the other and it is gone after a restart.

- [X] T041 [P] [US5] Add failing tests to `master-screen/server/src/cockpit/chats.test.ts`: list newest first with name, date, count and kind, for this table only; reopen appends the tab, clears `archivedAt` and leaves the list; a combat one is refused with 409; delete refuses an open conversation; after a delete the log entry citing it is unchanged; a reopened then cleared conversation is one entry.
- [X] T042 [P] [US5] Add failing tests to `master-screen/server/src/cockpit/cockpit-prompt.test.ts` and `cockpit-chat-turns.test.ts` for research.md R8: without stored memory, the first turn after a reopen has up to 40 earlier messages within 16,000 characters, oldest dropped first; the next turn does not; a resume that fails falls back to it; `agent/reset` leaves past conversations alone.
- [X] T043 [US5] Implement list, read, reopen and delete in `chats.ts`, and their routes in `chats-api.ts` (contracts/api.md "New routes"), to pass T041, with route tests in `cockpit-chats-routes.test.ts`.
- [X] T044 [US5] Implement the earlier messages in `prompt.ts` and the use and clearing of data-model.md `Conversation.recall` in `turns.ts`, to pass T042. Depends on T043.
- [X] T045 [US5] Create `master-screen/client/src/app/cockpit/chat/past-chats.{ts,html,css}` (contracts/client.md "Past conversations") and open it from the strip in `chat-tabs.html`; add the requests to `chat-tabs.service.ts`. Texts in `live-agent.{it,en}.ts`, including the Clear tooltip that names this list. Specs in `past-chats.spec.ts`: empty state, combat label, read-only view, delete confirmation, focus. Depends on T043.

**Checkpoint**: every story works.

## Phase 8: Polish and release preparation

- [X] T046 [P] Update `master-screen/API.md`: process model, state files, REST, events, turn rules, undo, tool locks, and the older-screen limit of research.md R3.
- [X] T047 Run both full checks in `master-screen/`, then steps 1, 2 and 4 to 10 of `specs/010-assistant-chat-tabs/quickstart.md` in a real browser with the fake provider. Fix what fails through a new brief.
- [X] T048 Ask the author, with the expected cost, then run step 3 of `specs/010-assistant-chat-tabs/quickstart.md` once with the real assistant.
- [X] T049 Bump `master-screen/VERSION` (minor), `yllir/master-screen.json` (same version and URL) and `yllir/.claude-plugin/plugin.json` (patch), reading each from HEAD, and write `yllir/news/<framework version>.md` (plan.md "Versions and changelog").
- [X] T050 Commit only this feature's files, including `specs/010-assistant-chat-tabs/`, with `Refs #158`, or `Fixes #158` if T047 and T048 passed. Comment the result on #158. No push.

## Dependencies

```text
Setup ─▶ Foundational ─▶ US1 ─▶ US2 ─┬▶ US3
                                     ├▶ US4
                                     └▶ US5 ─▶ Polish (after US3, US4 and US5)
```

- **US1** needs only the foundation. Its button moves into the strip in US2.
- **US2** reuses US1's Clear in the strip. Its server part (T027 to T031) can start right after the foundation, once T021 to T023 have released `chats.ts` and `chats-api.ts`.
- **US3, US4, US5** are independent in behaviour, but their client tasks share `chat-tabs.*` and `live-agent.*`: run T037, T040 and T045 one after the other.
- **Foundation order**: T003 → T004 → T005 → (T008 → T009), T011, T012 → T013 → T014 → T015. Client: T003 → T016 → T017.

## Parallel examples

- **Foundation**: T006 and T007 together. After T005: T008, T010 with T011, and T012. T016 can run beside all server tasks.
- **US1**: T018, T019 and T020 together, then T021 and T022.
- **US2**: T027, T028 and T029 together.
- **US3 with US4 and US5**: T035 and T036 beside T038 and T039. T041 only after T038, because both write `chats.test.ts`; T042 beside either.
- **Polish**: T046 beside T047.

## Implementation strategy

1. **MVP**: phases 1 to 3. The chat can be cleared, on the live table and in combat. Old messages are kept but cannot be opened yet, so do not release here: the author asked for the list of past conversations.
2. **Core**: phase 4, with its gate before the interface.
3. **Complete**: phases 5 to 7 in any order, then phase 8 and one commit.

Stop and tell the author if the gate of phase 4 cannot be met: parallel answers are a decision, not a detail.
