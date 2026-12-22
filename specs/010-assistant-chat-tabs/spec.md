# Feature Specification: Clear the assistant's chat, and several assistant tabs

**Feature Branch**: `010-assistant-chat-tabs`

**Created**: 2026-12-22

**Status**: Draft

**Input**: User description: "https://github.com/StefanoVe/yllir/issues/158": Master screen: assistant management needs a chat clear action and multiple assistant tabs. A game master reported it through the assistant on framework 0.122.3: a "clear" action to reset an assistant's conversation, and several assistant tabs open at the same time, each with its own conversation, in a minimal version (open a new tab, switch, close, clear the current one).

## Context (from the issue and the current product)

The master screen has three assistant chats, and they do not offer the same things today:

| Chat | Several conversations | Start fresh | Remove |
|---|---|---|---|
| Home chat | Yes, chosen from a list, one shown at a time | "New conversation" | "Delete conversation" |
| Live table chat | No, one per table | No visible action | Only by deleting the whole table |
| Combat chat | No, one per fight | No visible action | Closes with its fight |

- The report says only one conversation is available and nothing can be cleared. That matches the **live table**, not the home chat.
- On the live table, reloading the page already makes the assistant start afresh, but the messages stay on screen and the latest ones are still given to it. The master is not told, and cannot ask for it.
- The live table's board, scene, session log and fight belong to the table, not to the chat.
- Entries in the session log cite the master's messages they come from. Removing messages must not damage those entries.
- In the home chat, answers run one at a time for the whole campaign, because all conversations write the same documents. On the live table, messages also run one at a time within a table.

## Clarifications

### Session 2026-12-22

- Q: Does the home chat also change to tabs and the clear action? → A: no, live table only; the home chat keeps its list of conversations (author, 2026-12-22).
- Q: Are the messages of a cleared or closed conversation deleted for good? → A: no, they are kept in a list of past conversations (author, 2026-12-22).
- Q: Do tabs of the same table answer at the same time or one after the other? → A: at the same time (author, 2026-12-22).
- Shown to the author before planning and not changed (2026-12-22): since nothing is lost, clear and close ask for confirmation only when an answer would be stopped; deleting a past conversation for good always asks. Cleared combat messages can be read or deleted from the list, not reopened as a tab.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Clear the current chat (Priority: P1)

During an evening the live table chat has grown long and the assistant keeps referring to an earlier scene. The master clears the chat. The chat is empty and the assistant answers the next message without recalling the old exchange. The board, the scene, the log and any fight are exactly as before, and the old exchange is in the list of past conversations.

**Why this priority**: It is the first request in the report, there is no equivalent on the live table today, and it is useful without tabs.

**Independent Test**: On a table with cards, log entries and a chat, tell the assistant a detail that is recorded nowhere else, clear the chat, then ask for that detail: the assistant does not know it, and the board and log are unchanged.

**Acceptance Scenarios**:

1. **Given** a chat with messages, **When** the master clears it, **Then** the chat shows no messages, is ready for a new one, and the old messages are in the list of past conversations.
2. **Given** a cleared chat, **When** the master sends a message, **Then** the assistant answers without using anything said only in the cleared messages.
3. **Given** a table with cards, a scene, log entries and a fight, **When** the chat is cleared, **Then** all of them are unchanged, and log entries that cite cleared messages can still be read, corrected and undone.
4. **Given** the assistant is working in the chat, **When** the master clears it, **Then** a confirmation says the answer will be stopped; cancelling it changes nothing.
5. **Given** a cleared chat, **When** the page is reloaded or the master screen restarts, **Then** the cleared messages do not come back in that chat.

---

### User Story 2 - Several assistant tabs side by side (Priority: P1)

While the table chat follows the game, the master opens a second tab to ask about a character's past, without mixing the two exchanges. They switch between the tabs with one click, and each shows only its own messages. Both assistants see the same table.

**Why this priority**: It is the second request in the report, and the only way to keep a side question out of the game's conversation.

**Independent Test**: Open a second tab, send a different message in each, switch back and forth: each tab holds only its own exchange, and both assistants describe the same board.

**Acceptance Scenarios**:

1. **Given** one open chat, **When** the master opens a new tab, **Then** an empty conversation appears and is selected, and the first one is unchanged.
2. **Given** two tabs with messages, **When** the master switches, **Then** the selected tab shows its own messages and any text typed but not sent there.
3. **Given** something said only in tab A, **When** the master asks about it in tab B, **Then** the assistant of tab B does not know it.
4. **Given** the assistant of tab A added a card or a log entry, **When** the master asks tab B about the table, **Then** the answer takes that change into account.
5. **Given** the assistant is working in tab A, **When** the master switches to tab B, **Then** the work continues, and a message sent in tab B is answered without waiting for tab A.
6. **Given** several open tabs, **When** the page is reloaded or the master screen restarts, **Then** the same tabs are there, in the same order, with their messages.

---

### User Story 3 - See what the other tabs are doing (Priority: P2)

The master asks for something in one tab and moves to another. The tab strip shows which tabs are working, have a new answer or hit a problem.

**Why this priority**: Without it, answers in hidden tabs are missed, but the tabs are already usable.

**Independent Test**: Send a message in tab A, switch to tab B, wait: tab A shows as working, then as having a new answer; opening it removes the mark.

**Acceptance Scenarios**:

1. **Given** the assistant is working in a hidden tab, **When** the master looks at the tab strip, **Then** that tab is marked as working.
2. **Given** a hidden tab received an answer or an error, **When** the master looks at the tab strip, **Then** that tab is marked, and the mark goes away when it is opened.
3. **Given** a second message was sent in a tab that is still answering, **When** the master looks at that tab, **Then** it says in plain words that the message is waiting.

---

### User Story 4 - Close a tab (Priority: P2)

The side question is answered and the master closes its tab. The other tabs and the table are untouched.

**Why this priority**: It keeps the strip tidy, but the master can work without it for an evening.

**Independent Test**: With three tabs open, close the middle one: the others keep their messages and the board is unchanged.

**Acceptance Scenarios**:

1. **Given** several tabs, **When** the master closes the selected one, **Then** a neighbouring tab is selected and the others are unchanged.
2. **Given** only one tab, **When** the master closes it, **Then** an empty conversation takes its place, so there is always a chat to write in.
3. **Given** a tab whose assistant made changes to the table, **When** it is closed, **Then** those changes stay and can still be undone in the usual order.

---

### User Story 5 - Find a past conversation (Priority: P2)

The master cleared the chat, then needs something said earlier. They open the list of past conversations of the table, find it by name and date, and reopen it as a tab. Those no longer needed can be deleted for good.

**Why this priority**: It makes clear and close safe, but both are already useful before the list can be opened, as long as the messages are kept.

**Independent Test**: Clear one conversation and close another; both are in the list; reopen one and continue it; delete the other for good and it is gone after a restart.

**Acceptance Scenarios**:

1. **Given** cleared and closed conversations, **When** the master opens the list, **Then** it shows those of this table, newest first, each with its name and date.
2. **Given** a past conversation, **When** the master reopens it, **Then** it becomes a selected tab with all its messages and leaves the list, and the other tabs are unchanged.
3. **Given** a reopened conversation, **When** the master writes in it, **Then** the assistant answers with that conversation in mind and the present state of the table.
4. **Given** a past conversation, **When** the master deletes it and confirms, **Then** it is gone for good, and the table and its log are unchanged.

### Edge Cases

- **Clear or close while the assistant is working or messages are waiting**: the confirmation says the answer will be stopped. On yes, the answer stops, waiting messages of that tab are dropped, and changes already made to the table stay. No late text appears in the cleared chat or in another tab.
- **Clear an empty chat**: the action is unavailable or has no effect, and nothing is added to the past conversations.
- **Close an empty tab**: it closes and is not kept in the past conversations.
- **Clear a reopened conversation**: it goes back to the list as one entry, not as a second copy.
- **Clear the combat chat**: the old messages are in the table's list, marked as combat. They can be read or deleted, not continued as a tab.
- **Undo after clearing or closing**: undo keeps one order for the whole table, whichever tab made the change.
- **Many or narrow tabs**: when the strip is too narrow, every tab can still be reached and the selected one stays visible.
- **Two tabs change the table at the same moment**: no change is lost or half applied. If one makes the other impossible (for example, the card was removed), the assistant that comes second is told and says so.
- **A fight starts from any tab**: there is still one fight and one combat chat per table.
- **The table is deleted**: all its tabs and past conversations go with it, as its single chat does today.
- **A table created before this feature**: its chat appears as the first tab, with all its messages.
- **Clear fails** (for example, the master screen stopped): the messages stay and a plain message says the chat was not cleared.
- **The projector**: tabs and their messages never appear on it.

## Requirements *(mandatory)*

### Functional Requirements

**Scope**

- **FR-001**: The tabs and the clear action MUST be available in the live table chat. The home chat MUST keep its current list of conversations unchanged.

**Clear**

- **FR-002**: The master MUST be able to clear the selected conversation with a visible action. A confirmation MUST be asked only when an answer is running or messages are waiting, and MUST say that they will be stopped.
- **FR-003**: After a clear, the conversation MUST show no messages, and the assistant MUST NOT receive or recall anything said only in the cleared messages.
- **FR-004**: Clearing MUST affect only the selected conversation. It MUST NOT change the other tabs, the board, the scene, the session log, the fight, the campaign documents or the undo history.
- **FR-005**: Session log entries that cite messages of a cleared, closed or deleted conversation MUST stay valid: readable, correctable and usable when the evening is recorded.
- **FR-006**: The messages of a cleared or closed conversation MUST be kept as a past conversation of the table (see FR-022 to FR-024). The clear and close controls MUST make clear that nothing is lost.
- **FR-007**: The combat chat MUST offer the same clear action, without touching the fight. Its cleared messages MUST be listed among the past conversations, marked as combat, readable but not reopenable as a tab.

**Tabs**

- **FR-008**: The master MUST be able to open a new tab, switch to any open tab and close a tab, each with a visible control.
- **FR-009**: Each tab MUST have its own conversation: its messages, its unsent text and its assistant's memory are never shared with another tab.
- **FR-010**: All tabs of a table MUST work on the same table. A message sent in any tab MUST be answered from the state of the table at that moment, including changes made from other tabs.
- **FR-011**: Every table MUST always have at least one tab.
- **FR-012**: Open tabs, their order and their messages MUST survive a page reload and a restart of the master screen.
- **FR-013**: Each tab MUST have a short name that tells it apart: taken from its first message, and a default name until then, as in the home chat.
- **FR-014**: Tabs of the same table MUST answer at the same time: a message in one tab never waits for another tab. Within one tab, messages are answered in the order they were sent. Each answer MUST appear in its own tab and none may be lost.
- **FR-014a**: When several assistants change the table at the same time, every change MUST be applied whole, none may silently overwrite another, and the undo history MUST stay in one order in which each tab's changes can be told apart and undone.
- **FR-015**: Stopping an answer MUST affect only the tab it belongs to.
- **FR-016**: The tab strip MUST show, for each hidden tab, whether it is working, has a new answer or had an error.
- **FR-017**: Closing a tab MUST ask for confirmation only in the cases of FR-002. Changes its assistant made to the table MUST stay.

**Past conversations**

- **FR-022**: The master MUST be able to open a list of the table's past conversations, newest first, each with its name and date. Empty conversations are never listed.
- **FR-023**: The master MUST be able to reopen a past conversation as a tab, with its messages, and continue it: the assistant MUST take its earlier messages into account.
- **FR-024**: The master MUST be able to delete a past conversation for good, after a confirmation. Past conversations MUST otherwise be kept until the table is deleted, across reloads and restarts.

**General**

- **FR-018**: Clear or close during an answer MUST stop that answer and drop the waiting messages of that conversation. Nothing of them may appear afterwards.
- **FR-019**: Existing tables MUST open with their current chat as the first tab and no message lost, with nothing for the master to do.
- **FR-020**: Every label, confirmation and message MUST be in the campaign language and use the word "conversation" where the home chat does. "Session" MUST keep meaning a game evening.
- **FR-021**: All tab actions and the clear action MUST be usable from the keyboard and announced by screen readers, and a tab's state MUST NOT be shown by colour alone.

### Key Entities

- **Table**: one live game, with its board, scene, session log, fight and undo history. It owns one or more open conversations and any number of past ones.
- **Conversation (tab)**: one exchange between the master and an assistant with its own memory: name, position in the strip, messages, state (idle, working, new answer, error).
- **Past conversation**: a conversation that was cleared or closed, kept with its name, date and messages until it is reopened or deleted for good.
- **Combat chat**: the single conversation of a fight. It can be cleared, but has no tabs.
- **Session log entry**: a recorded fact, decision, intention or open thread. It belongs to the table and may cite messages of any conversation.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: With no answer running, the master clears a chat, opens a tab, switches tab or closes a tab in 1 action each, and reopens a past conversation in at most 2.
- **SC-002**: In 10 out of 10 tries, after a clear, neither the old messages nor the assistant's stored memory of them is part of what the assistant receives with the next message.
- **SC-003**: In 100% of clear and close tests, the board, scene, log, fight and other tabs are identical before and after.
- **SC-004**: With 5 tabs, each sent a different message in quick succession, 5 out of 5 answers appear in the right tab, with no text from another one, and every answer starts before the slowest one has finished.
- **SC-005**: Switching to a tab with 200 messages shows them within 1 second.
- **SC-006**: After a reload and after a restart, 100% of open tabs return with the same order and messages.
- **SC-008**: In 100% of clear and close tests, every message is found again in the past conversations, and is still there after a restart.
- **SC-009**: In 20 out of 20 tries with two tabs changing the same table at the same time, all changes are present and each can be undone.
- **SC-007**: 100% of tables created before the feature open with their full chat in the first tab.

## Assumptions

- "Tabs" means tabs inside the master screen's assistant panel, not browser tabs. The rule of one main master screen window per campaign (spec 005) does not change.
- The request asks for a minimal version. Renaming, reordering by hand, splitting the view to show two tabs together, searching across tabs or past conversations and moving messages between tabs are out of scope.
- All tabs of a table have the same assistant, with the same abilities and the same model settings as the table chat today. Specialised assistants per tab are out of scope.
- The combat chat stays one per fight, and closes with it.
- The assistant's current behaviour on page reload (it starts afresh while the messages stay visible) is kept, for every tab.
- Clearing a chat is not a step of the table's undo, which covers the table and not the chats. Reopening the past conversation is the way back.
- The assistant never uses past conversations unless the master reopens them.
- There is no fixed limit on open tabs. Several answers at once use the master's plan faster; this is accepted.
- Campaign documents are not touched, so existing campaigns need no guided update.
- Checks run before release, on a copy of a test campaign, including one table saved by the current version.
