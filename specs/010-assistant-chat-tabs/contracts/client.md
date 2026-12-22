# Contract: assistant panel

UI work loads `frontend-design` and `dashboard-design:dashboard-design` first (CLAUDE.md).

## Tab strip (table chat only)

| Element | Behaviour |
|---|---|
| Tab | Name cut with "…", full name in the tooltip. Click selects |
| State mark, hidden tabs | working, new answer, error. Icon plus screen-reader text, never colour alone |
| Close, on each tab | Closes; asks only on `chat-busy` |
| New conversation | Opens, selects, focuses the message field |
| Clear | Acts on the selected tab; disabled when it is empty; asks only on `chat-busy`. The tooltip says the messages stay in the past conversations |
| Past conversations | Opens the list |

- One tab: the strip is still shown, so the actions stay in one place.
- Narrow panel: the strip scrolls sideways, the selected tab stays in view, the three actions never scroll away.
- Folded panel: the strip's existing mark shows when **any** tab is working, has a new answer or an error.
- Phone layout: same strip, targets of at least 44 px.

## Keyboard and screen readers

- `role="tablist"` / `tab` / `tabpanel`, one tab stop. Left, Right, Home and End move and select. Delete closes.
- After a close, focus goes to the tab that is now selected. After a clear, to the message field.
- New answers in hidden tabs are announced politely, once, with the tab's name.

## Conversation switch

- Messages, turn status, stop button, unsent text and scroll position belong to the selected tab.
- A tab opened with unread messages starts at the end, as today.
- An answer that arrives in the selected and visible tab is read at once. With the panel folded or the window hidden it stays unread.

## Past conversations

- List: name, date, message count, and a "Combat" label where it applies. Empty state in one sentence.
- Reopen selects the new tab. For combat, "Read" shows the messages without a message field.
- Delete asks in place, like the home chat, and says it cannot be recovered and that the table and the log stay.

## Combat chat

- Its header gets Clear, with the same rule. No strip.

## Code boundaries

- `ChatSource` stays the only thing `Chat` and `TurnStatus` know. The table provides a new `ChatTabsService`; `CockpitService` keeps the table, the stream and the requests.
- `Composer` keeps its unsent text by `ChatSource.session().id`.
- All texts in `client/src/app/i18n/parts/live-agent.{it,en}.ts`.
- Nothing is added to the projector.
