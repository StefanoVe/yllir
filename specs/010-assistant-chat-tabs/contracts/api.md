# Contract: REST, events and tools

Base: `/api/cockpit/sessions/:id`, where `:id` is a **table**. Errors keep today's shape `{ error, code? }`.

## New routes

| Method and path | Request | Response |
|---|---|---|
| POST `/chats` | | 201 `ChatView`: new empty conversation, last in the strip |
| POST `/chats/:chatId/clear` | `{ stop?: boolean }` | `{ tabs, chat }`: `chat` replaces the cleared one. Already empty: 200, same conversation, nothing archived |
| POST `/chats/:chatId/close` | `{ stop?: boolean }` | `{ tabs, chat? }`: `chat` only when a new one replaced the last tab |
| GET `/chats/past` | | `{ chats: PastChat[] }`, newest `archivedAt` first |
| GET `/chats/past/:chatId` | | `ChatView`, for reading |
| POST `/chats/past/:chatId/reopen` | | `{ tabs, chat }`; 409 for a combat conversation |
| DELETE `/chats/past/:chatId` | | `{ ok: true }`; 409 when the conversation is open |
| POST `/combat/thread/clear` | `{ stop?: boolean }` | `{ threadId }`; 409 when no fight is active |

Common refusals:

- 404: unknown conversation, or one of another table.
- 409 `code: "chat-busy"`: a message is running or waiting and `stop` is not `true`. Nothing changed.
- 409: message sent to an archived conversation.

## Changed routes

| Route | Change |
|---|---|
| GET `/` | The view carries `chats`; `messages` and `turns` are empty for a table |
| POST `/messages`, POST `/turns/:turnId/cancel` | Called with a conversation id, as for the combat chat. On a table id: 409 |
| PATCH `/` | On the table: the model of every tab. On a chat conversation: 409 |
| POST `/agent/reset` | Resets every open conversation and the combat chat, except those answering. Past ones are not touched |
| DELETE `/` | 409 while any of the table's conversations is answering. On a chat conversation: 409, use the routes above |
| `/actions`, `/files`, `/undo`, `/layout` | Refused on any conversation id, as for the combat chat |

## Events (table stream)

```ts
| { type: "message"; message: ChatMessage; chatId?: string }
| { type: "delta"; messageId: string; text: string; chatId?: string }
| { type: "turn"; turn: Turn; chatId?: string }
| { type: "chats"; tabs: string[]; opened?: ChatView; replaced?: { from: string; to: string } }
```

- `chatId` is always present on the table's stream, and absent on the combat chat's own stream.
- `chats` is sent after open, close, clear and reopen. `opened` carries the conversation the page does not have yet. `replaced` lets a page showing the cleared conversation move to the new one.
- Events for a conversation the page does not know are ignored.
- A chat child never publishes `state` or `deleted` on the table's stream.

## Tools of the assistant

- Names, inputs and answers do not change.
- Table-writing tools of one table run one at a time, in arrival order; reads never wait (research R4).
- A tool call of a stopped answer that had not started is refused.
- `board_undo` is refused when the latest step belongs to an answer still running in another conversation.
- A target removed by another tab gives today's "not found" error, which the assistant reports.
- The system prompt gains one sentence: other conversations may change the same table while this one answers, so positions come from tool answers, not from the start of the message.
