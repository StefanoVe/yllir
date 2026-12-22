# Data model: assistant chat tabs

Storage stays under `.campaign/state/live/cockpit/<uuid>/`. No campaign document changes.

## Table (`CockpitSession`, `kind` absent or `"table"`)

| Field | Change | Meaning |
|---|---|---|
| `tabs?` | new, `string[]` | Ids of the open conversations, in strip order. Absent = not converted yet |
| `messages`, `turns` | always `[]` after conversion | They live in the conversations |
| `providerSessionId` | absent after conversion | Moved to the conversation |
| `model` | unchanged | Used by every tab |
| `history`, `state`, undo | unchanged | One per table |

## Conversation (`CockpitSession`, `kind: "chat"`)

| Field | Meaning |
|---|---|
| `parentId` | The table. Required |
| `messages`, `turns`, `providerSessionId` | As for a combat chat today |
| `archivedAt?` | ISO date. Present = past conversation |
| `recall?` | `true` after a reopen, until the first completed answer |
| `migratedFrom?` | Table id, only on the conversation made by the conversion |
| `state`, `history`, `model` | Present by type, never used |

A combat chat (`kind: "combat"`) also gets `archivedAt` when it is cleared.

**Name**: derived from the first master message (whitespace collapsed, cut to 60 characters with "…"), the same rule as the home chat. Empty until then; the screen shows "New conversation". Not stored.

## Rules

1. Every converted table has at least one id in `tabs`.
2. A chat child is in `tabs` exactly when it has no `archivedAt`.
3. An archived conversation has at least one message. An empty one is deleted instead.
4. An archived conversation accepts no message.
5. Deleting a table deletes all its children, archived or not.
6. `store.list()` returns tables only.

**Repair on read** (after a crash between two files): an id in `tabs` whose child is missing or archived is dropped; a chat child neither archived nor in `tabs` is appended when it has messages and deleted when it is empty; an empty result creates a new conversation.

## Transitions

```text
          open tab                         clear / close (has messages)
(none) ───────────────▶ open ────────────────────────────────────▶ past
                         │ ▲                                         │ │
      clear/close, empty │ └──────────────── reopen ─────────────────┘ │
                         ▼                                             ▼
                      deleted ◀───────────── delete for good ───────────
```

| Action | Order of writes |
|---|---|
| Open | create the child, then add to `tabs` |
| Clear | stop if asked, create the new child, replace the id in `tabs`, archive or delete the old child |
| Close | stop if asked, create a new child if it was the last, update `tabs`, archive or delete the old child |
| Reopen | remove `archivedAt` and set `recall`, then add to `tabs` |
| Clear combat chat | stop if asked, create the new combat child, update `combat.threadId`, archive the old one |

All of them run one at a time per table. For Clear and Close, a crash after `tabs` changed but before the archive would make repair append the old conversation as a tab again: nothing is lost.

## Action group

`ActionGroup.chatId?: string`: the conversation whose answer made the change. Absent for the master's own changes and for old groups.

## View types (`shared/src/cockpit-types.ts`)

```ts
interface ChatView { id: string; title: string; createdAt: string; messages: ChatMessage[]; turns: Turn[] }
interface PastChat { id: string; kind: "chat" | "combat"; title: string; archivedAt: string; messageCount: number }
// CockpitSessionView gains: chats: ChatView[]  (open tabs, in order)
```

## Kept in the browser

| What | Where |
|---|---|
| Selected tab, per table | `localStorage`; falls back to the first tab |
| Last read message, per conversation | `localStorage`; ids no longer present are removed |
| Unsent text, per conversation | memory of the page |
