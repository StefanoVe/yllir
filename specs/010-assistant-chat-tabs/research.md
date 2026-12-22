# Research: assistant chat tabs

Findings come from the code at `8023ede` and later (`master-screen/`). Paths are relative to `master-screen/`.

## R1. Where a conversation lives

**Finding**: a combat chat is already a child session of the table (`kind: "combat"`, `parentId`), in its own folder, with its own messages, turns and `providerSessionId`. `TurnManager` queues per session id, so two session ids already run in parallel. The table's own chat is stored in the table's `session.json`.

**Decision**: every tab is a child session of a new kind, `"chat"`. The table keeps the board, scene, history and undo, and no longer holds messages. The table's `session.json` gets `tabs: string[]`, the ordered ids of the open chats.

**Rationale**: separate memory, separate queue and parallel answers come from code that exists. All tabs are equal, so the first one can be cleared or closed like any other.

**Alternatives considered**: a list of conversations inside the table's `session.json` (every streamed answer would rewrite the board file, and share its 8 MB limit); the table's chat as a permanent first tab (a special case in clear, close and reopen).

## R2. Clear is "archive and replace"

**Decision**: clearing archives the current child (`archivedAt`) and puts a new empty child in the same tab position. Closing archives without replacing, unless it was the last tab. A conversation without messages is deleted, not archived. Reopening removes `archivedAt` and appends the id to `tabs`.

**Rationale**: the new conversation has a new id, so late text of the stopped answer can only reach the archived one (FR-018). Nothing said before can leak into the new prompt (FR-003). A reopened and re-cleared conversation is still one entry.

**Alternatives considered**: emptying messages in place and copying them elsewhere (two copies during the operation, and late events reach the live tab).

## R3. Existing tables

**Decision**: on first access a table with no `tabs` is converted, empty or not (nothing runs at server start): its messages, turns, model and `providerSessionId` move to one chat child, which becomes the only tab. The original file is kept once as `session.pre-tabs.json`. The child records `migratedFrom: <table id>`; if the step was interrupted, the next run finds that child and only finishes the table side. Conversion runs inside the table's conversations queue.

**Rationale**: `.campaign/state/` is not under git, so the kept file is the only backup. Message ids do not change, so log entries that cite them stay valid.

**Known limit**: an older master screen would list the chat children as separate tables, because it hides only `combat` children. It can only happen when the launcher falls back to an older saved screen (spec 005, FR-008). No data is lost. Accepted.

## R4. Two assistants writing the same table

**Finding**: each store write is atomic per session, but many tools do more than one step: `board_layout`, `board_offset`, `board_align`, `board_remove`, `board_arrange` and `withResult` read the board, compute, then write. Two of them interleaved can write positions computed from an old board, or report the other's changes as their own. This risk exists today between the table and the combat chat, but their tools barely overlap.

**Decision**: a lock per table around each **tool call**, applied in one place (`mcp.ts`), by class of tool:

| Class | Tools | Lock |
|---|---|---|
| Read | `search_docs`, `read_doc`, `plot_neighbors`, `list_maps`, `find_images`, `search_music`, `session_outline`, `board_layout_list`, `get_board`, `find_battle_map`, `open_source` | none |
| Sheet | `sheet_create`, `sheet_update` | one per campaign, for the whole call; the closing board step also takes the table lock |
| Music | `music_play`, `music_stop` | none (one player, last call wins, as today) |
| Card interpreter | `combat_card_set` | none (runs outside tabs, as today) |
| Table write | every other tool | the table lock |

A test fails when a tool has no class. After getting the lock, the call checks that its turn token is still valid: a call left waiting by a stopped answer is refused.

**Rationale**: a sheet save runs checks and a review and can take minutes, so it must not block the board. The answers themselves stay parallel; only single writes take turns.

**Alternatives considered**: revision checks with retry (every tool would need a retry path); one lock per turn (that is the "one after the other" option the author rejected).

**Not covered**: the master's own drags do not take the lock, as today. Each is a single atomic write.

## R5. Undo with interleaved tabs

**Finding**: `persistGroup` lets a turn extend its group only while it is the latest. If another tab wrote in between, the turn gets a new group. The history therefore stays one ordered list, and undo already works one step at a time. A turn interleaved with another becomes several steps.

**Decision**: keep this. Add `chatId` to `ActionGroup`, so the undo label can name the tab. `board_undo` is refused, with a plain reason, when the latest group belongs to an answer still running in another conversation. The master's own undo button is never refused for that.

**Alternatives considered**: undo per tab (undoing an older step under a newer one can corrupt frames and links).

**Limit**: 50 undo steps per table stay. Interleaved answers use them faster.

## R6. Live updates

**Finding**: the page opens one event stream per session, plus one for the campaign, one for the projector and one for the combat chat. Browsers allow about six connections to one local address; spec 005 was written after that limit froze the screen.

**Decision**: tabs open no stream of their own. Events of chat children are published on the table's stream, with `chatId` on `message`, `delta` and `turn`, plus a new `chats` event for open, close, clear and reopen. The snapshot carries every open conversation, so switching needs no request. The combat chat keeps its own stream.

**Rationale**: the number of connections does not depend on the number of tabs, and switching is instant (SC-005).

**Watch**: the replay buffer (500 events) is now shared by all tabs. When it is exceeded the server already sends a snapshot.

## R7. What the assistant receives

**Decision**: a chat turn uses the table's state (as a combat turn does) and only its own messages for "recent messages". The model is the table's, so the selector stays one for all tabs. Valid evidence for the log is any master message of any conversation of the table, open or past.

**Evidence after deletion**: log entries keep their stored evidence ids. Only newly added ids are checked, so an old entry stays correctable (FR-005).

## R8. A reopened conversation

**Finding**: the assistant's stored memory can be missing: page load resets it, and the provider may have dropped it. Without it the prompt holds only the last 8 messages.

**Decision**: reopening sets `recall: true`. While it is set, and no stored memory can be resumed, the prompt includes up to the last 40 messages within a 16,000-character budget, separate from the digest's 12,000. The first completed answer clears it. Page load resets the memory of open tabs only, never of past conversations, and skips tabs that are answering.

**Rationale**: FR-023 holds whether or not the provider still has the conversation.

## R9. Stopping before clear or close

**Decision**: clear and close answer 409 with code `chat-busy` when the conversation has a running or waiting message, unless the request says `stop: true`. With it, the server cancels the queue and the running turn, waits for them to end, then archives. Submitting to an archived conversation is refused with 409. The screen asks for confirmation only on `chat-busy`, so it can never be wrong about what is running.

## R10. Restart

**Finding**: `TurnManager.recover()` reads `store.list()`, which hides children, so an answer cut by a restart in a combat chat stays "running" forever today.

**Decision**: recovery covers tables and all their children. This also fixes the combat chat.

## R11. Interface

**Decision**: a tab strip in the assistant panel, under its header: a `tablist` with one tab per conversation, each with a close button, then "New conversation", "Clear" and "Past conversations". It scrolls sideways when narrow and keeps the selected tab in view. State is an icon plus text for screen readers. The past conversations open as a list in the panel. Read marks and the selected tab are kept in the browser; unsent text is kept per conversation in memory.

The word is "conversation" (author decision, 2026-11-13; spec FR-020).

**Alternatives considered**: reusing the home chat's drop-down (the request asks for tabs, and hidden activity would not be visible).
