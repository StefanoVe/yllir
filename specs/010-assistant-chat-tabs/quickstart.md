# Quickstart: check the assistant chat tabs

Run before any release, on isolated folders. No published version is needed.

## Automatic checks

From `master-screen/server`:

```bash
npm run typecheck && npm test
```

From `master-screen/client`:

```bash
npm run test:unit
```

What the new tests must prove, without a real model (`test-helpers/fake-provider.ts`):

| # | Check | Covers |
|---|---|---|
| 1 | After a clear, the captured input of the next turn has no old text and no `resume` | FR-003, SC-002 |
| 2 | Board, scene, log, fight, undo and other tabs are equal before and after clear, close and delete | FR-004, SC-003 |
| 3 | A log entry citing a cleared, then deleted, conversation can be read, corrected and removed | FR-005 |
| 4 | 5 tabs with 5 slow answers overlap in time, and each text ends in its own tab | FR-014, SC-004 |
| 5 | 20 tries of two tabs changing the same board: every change present, each try undone back to its start; a chain within the 50 undo steps walks back to the first board | FR-014a, SC-009 |
| 6 | A slow `sheet_create` in one tab does not delay `board_place` in another | FR-014 |
| 7 | Clear while answering: 409 `chat-busy`, then `stop: true` works; a waiting tool call is refused; no late text | FR-018 |
| 8 | A table saved by 0.37.4 opens with its chat as the first tab; interrupting the conversion at each write and running again loses and duplicates nothing | FR-019, SC-007 |
| 9 | Close and reopen the store: same tabs, order, messages and past conversations | FR-012, SC-006, SC-008 |
| 10 | A reopened conversation without stored memory puts its earlier messages in the prompt, once | FR-023 |
| 11 | A restart during an answer marks it interrupted, in chats and combat chats | FR-012 |
| 12 | Every tool name has a lock class | R4 |
| 13 | With 5 tabs the page opens one table stream | R6 |

## End to end, in a real browser

**Setup**: copy `testbench/fixtures/morvalle` to a temporary folder outside the repository and make it a git repository. Mark the migrations of its update file as complete first, otherwise the screen starts a paid alignment. Build the master screen and start it on that copy. Use the fake provider; one short run with the real assistant is needed for step 3 and costs a few Haiku messages, so ask the author first.

1. Put a table folder saved by the current version in the copy. Open the live table: the old chat is the first tab, complete.
2. Open two more tabs, send in all three quickly, switch while they answer. Marks and texts are right.
3. Tell one tab a detail recorded nowhere, clear it, ask for the detail. The assistant does not know it. Reopen the past conversation and ask again: it does.
4. Clear while it answers: the question appears. Cancel, then accept.
5. Close the middle tab, then all of them: one empty conversation remains.
6. Start a fight, clear the combat chat: round, turn and hit points are unchanged; the old messages can be read in the list.
7. Reload, then restart the server: same tabs, order and messages.
8. Open the projector: no chat text at any step.
9. Repeat 2, 4 and 5 with the keyboard only, in both themes, at 384 px panel width and in the phone layout.
10. Put 200 messages in a tab and switch to it: shown within 1 second.
