# Master screen: contract between server and client

Single source of truth for the HTTP API and the shared types. Server and client both follow this file; `shared/src/types.ts` is its TypeScript form. Everything here is in English; UI strings shown to the master are in the campaign language (see "UI language").

## Process model

- One Node.js process per campaign: `node server.mjs --campaign <abs path> --framework <abs path to the yllir plugin root> [--port N] [--open]`.
- Binds `127.0.0.1` only. Port: `--port`, else first free port from 4317 up. Once listening it prints exactly one line to stdout: `{"ready":true,"url":"http://127.0.0.1:4317","pid":123}`.
- Rejects any request whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>`, and any state-changing request whose `Origin` is present and different. Sends a strict CSP (`default-src 'self'`, no inline scripts).
- Serves the built client from `<server.mjs dir>/public` for every non-`/api` path (SPA fallback to `index.html`), except a missing client file: a root path with a file extension (such as `/chunk-X.js`) or any path under `/media/` answers `404` text, never `index.html`. `index.html` is sent with `Cache-Control: no-cache`.
- With `--exit-when-closed` (passed by the launcher) it exits 60 s after no window is open any more. A window is open while it holds a live `/api/events` stream or sent a presence beat in the last 180 s (`server/src/presence.ts`, `server/src/exit-when-closed.ts`); a window that comes back inside the 60 s cancels the exit.
- The launcher (`scripts/launcher/launch.mjs`) opens the screen itself (a Chromium `--app` window when one is available) and does not pass `--open`. It reuses the last port kept in `.campaign/state/master-screen/last-port`.
- Exits cleanly (closing watcher, agent turn, SSE streams) on SIGINT/SIGTERM and when `POST /api/shutdown` is called. A lock file `.campaign/state/master-screen/server.json` (`{pid,port,url}`) is written at start and removed at exit; a stale lock (dead pid) is ignored.
- Reads the campaign only through the framework: `node <framework>/scripts/engine.mjs <command> <campaign> ...` (JSON on stdout, last line `exit: <code>`) and the framework library modules loaded at run time by dynamic `import(<framework>/scripts/lib/<file>.mjs)` (for example `public-text.mjs`, `frontmatter.mjs`, `config.mjs`). Nothing from `<framework>/scripts` is copied into this project. All campaign writes go through `engine.mjs commit` (done by the agent, or by a sheet tool of the live table; never by an HTTP route, except undo).
- Operational state lives in `<campaign>/.campaign/state/master-screen/`: `chats/<id>.json` (one file per conversation) and `turns.json`. Never inside canon folders.

## Types (`shared/src/types.ts`)

```ts
export type ModuleId = 'music' | 'encyclopedia';

export interface StatusResponse {
  ok: boolean;
  campaign: { name: string; slug: string; language: string };
  frameworkVersion: string;           // from <framework>/.claude-plugin/plugin.json
  screenVersion: string;              // version of the running master screen ('unknown' when missing)
  screenOutdated: boolean;            // true when <framework>/master-screen.json pins a higher version than the running screen
  modules: Record<ModuleId, boolean>;  // from campaign.yaml `modules:` (missing key = false). Combat is a library function, not a module, so it has no flag
  agent: { available: boolean; reason?: string }; // reason is plain language, in the campaign language
  git: { ok: boolean };
}

export interface HelloEvent {          // data of the SSE `hello` frame, sent to each client when it connects
  serverTime: string;
  screenVersion: string;
  campaignSlug: string;                // the campaign this server serves
}

export interface DocSummary {
  path: string;          // campaign-relative, "/" separators
  title: string;         // first H1, else file name without extension
  category: string;      // structure folder it belongs to, "" when none
  masterOnly: boolean;   // whole document is master-only (seed, master-only categories, .campaign never listed)
  hasMasterBlock: boolean; // contains the reserved block
}
export interface DocsResponse { docs: DocSummary[] }

export interface Heading { level: number; text: string; id: string }
export interface DocBlock { kind: 'public' | 'master'; html: string } // html is sanitized
export interface DocResponse {
  path: string; title: string; masterOnly: boolean;
  headings: Heading[];
  blocks: DocBlock[];              // in view=public only public blocks, and none at all if masterOnly
  backlinks: { path: string; title: string }[];
}

export interface SearchHit { path: string; title: string; snippet: string; masterOnly: boolean }
export interface SearchResponse { query: string; hits: SearchHit[] }

export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed';
export interface ChangedFile { path: string; status: FileStatus; from?: string }
export interface ChangeGroup {
  id: string;                 // git commit sha
  at: string;                 // ISO time
  summary: string;            // plain language sentence, derived from the commit message; no hashes, no "commit"
  files: ChangedFile[];       // only canon files, never .campaign/
  chatMessageId?: string;     // the master's message whose agent turn made it
  undone: boolean;            // already reverted by a later undo group
  isUndo: boolean;            // this group is itself an undo
}
export interface ChangesResponse { groups: ChangeGroup[] } // newest first

export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string }
export interface DiffHunk { header: string; lines: DiffLine[] }
export interface FileDiff { path: string; status: FileStatus; hunks: DiffHunk[] }
export interface DiffResponse { id: string; files: FileDiff[] }

export interface UndoResponse { ok: boolean; message: string; groupId?: string } // 409 when the tree has uncommitted changes or nothing to undo; message is plain language

export type TurnState = 'queued' | 'running' | 'done' | 'error' | 'cancelled';
export type StepKind = 'read' | 'search' | 'write' | 'skill' | 'image' | 'check' | 'save' | 'agent' | 'music' | 'open' | 'other';
export interface TurnStep { id: string; kind: StepKind; text: string; at: string; endedAt?: string; state: 'running' | 'done' | 'failed'; parentId?: string } // text: plain-language sentence, campaign language; parentId: the sub-agent tool use it runs under
export interface ChatMessage { id: string; role: 'master' | 'agent'; text: string; at: string; turnId?: string; steps?: TurnStep[] } // agent message: steps of its turn, all with a final state; absent in files written before steps
export interface Turn { id: string; messageId: string; state: TurnState; activity: string; startedAt: string; endedAt?: string; fromSha?: string; toSha?: string; error?: string; steps?: TurnStep[]; conversationId?: string } // steps: live list, newest last, at most 60; conversationId absent in data written before conversations
/** One conversation of the master: its own agent session, so its own fresh context. */
export interface Conversation { id: string; title: string; createdAt: string; updatedAt: string; messageCount: number } // title: '' until the first master message; the client shows a default name
export interface ConversationsResponse { conversations: Conversation[]; currentId: string; turn: Turn | null } // newest updatedAt first; turn = the queued or running turn of the whole campaign, whatever its conversation
export interface ChatResponse { conversationId: string; messages: ChatMessage[]; turn: Turn | null } // turn only when it belongs to this conversation

export interface ChecksResponse {
  brokenLinks: { from: string; to: string; text?: string }[];
  sketches: string[];                 // documents that are still sketches
  exclusions: string[];               // recorded audit exclusions, plain text
  checkedAt: string;
}

// SSE: GET /api/events. Each frame has an increasing `id:` and an `event:` name; data is JSON.
export type LiveEvent =
  | { event: 'hello'; data: HelloEvent }                                // on each connect; the client reloads when screenVersion changes between two hellos, and stops when campaignSlug changes
  | { event: 'files'; data: { changed: string[]; removed: string[] } }  // canon files, debounced 150 ms
  | { event: 'changes'; data: Record<string, never> }                    // refetch /api/changes
  | { event: 'conversations'; data: Record<string, never> }              // refetch /api/chats
  | { event: 'message'; data: ChatMessage & { conversationId: string } }
  | { event: 'delta'; data: { messageId: string; text: string; conversationId: string } }  // streamed agent text, appended
  | { event: 'turn'; data: Turn }
  | { event: 'open'; data: { path: string } }                           // the agent asks the screen to open a document
  | { event: 'status'; data: StatusResponse };
```

Live table types: `shared/src/cockpit-types.ts` (session view, board, events, actions) and `shared/src/types.ts` (`CombatState`, `BattleView`, `CombatantStats`, `LivePlayer`, `LogEntry`).

## Endpoints

All under `/api`, JSON, UTF-8. Errors: `{ "error": "<plain-language message>" }` with a 4xx/5xx status. Never expose stack traces, file-system paths outside the campaign, or words like commit/sha/index/frontmatter in `error`, `summary`, `message` or `activity` strings.

| Method and path | Request | Response |
|---|---|---|
| GET `/status` | | `StatusResponse` |
| GET `/docs` | | `DocsResponse` |
| GET `/docs/read` | `?path=<rel>&view=master\|public` (default `master`) | `DocResponse`; 404 for a path outside the campaign, inside `.campaign/` or not Markdown |
| GET `/search` | `?q=<text>&view=` | `SearchResponse`, max 30 hits. Whole words and prefixes, case and accent insensitive (use the framework's `fold.mjs`). If a query word matches nothing, titles and aliases are also compared with a small typo tolerance (1 difference from 4 letters, 2 from 8; words of 5 letters or more are also compared with word beginnings); those hits come after every exact or prefix hit, closest first, and carry `similarTo` (the title or alias they resemble). `didYouMean` (the whole query with its unknown word replaced by the closest real word) appears only when fewer than 3 hits are exact or prefix and some word is unknown. `view=public` searches only public text. |
| GET `/changes` | `?limit=30` | `ChangesResponse` |
| GET `/changes/:id/diff` | | `DiffResponse` |
| POST `/changes/undo` | `{ id?: string }` (default: newest group that is not undone and not an undo) | `UndoResponse` |
| GET `/chats` | | `ConversationsResponse`. Creates the first conversation when none exists |
| POST `/chats` | | 201 `Conversation`; publishes SSE `conversations` |
| DELETE `/chats/:id` | | `{ ok: true }`; 404 for an unknown id. Cancels the running turn of that conversation and drops its queued turns; the change groups already made stay in the canon. If it was the last conversation a fresh empty one is created. Publishes SSE `conversations` |
| GET `/chat` | `?conversationId=` (absent = most recently updated conversation) | `ChatResponse`; 404 for an unknown id |
| POST `/chat/messages` | `{ text: string (1..8000), model?: 'sonnet'\|'opus'\|'haiku', effort?: 'low'\|'medium'\|'high'\|'max', conversationId?: string (absent = most recently updated conversation) }`; `model`/`effort` absent = SDK default; invalid value = 400; unknown `conversationId` = 404 | 202 `{ messageId, turnId }`; queued when a turn is running |
| POST `/chat/turns/:id/cancel` | | `{ ok: true }` |
| GET `/checks` | | `ChecksResponse` (last result, or computed once) |
| POST `/checks/run` | | `ChecksResponse` (recomputed with `engine.mjs index` then `query errors` and `query sketches`) |
| GET `/plot` | | `PlotResponse`: `mermaid` (the source of the plot flowchart from `Plot map.md`/`Mappa della trama.md`, plus server-side `classDef` and `class <id> played\|ready\|waiting` lines), `nodes` (`PlotFlowNode`: `id` = Mermaid node id, `path`, `title`, `kind`, `status` on sessions only; only nodes whose path is a sheet of the plot), `missing: true` with empty `mermaid` and `nodes` when there is no file; never a body. 503 when the framework has no plot module or no flowchart module, 500 on a failed build |
| GET `/plot/sheets` | | `PlotSheetsResponse`: the plot sheets in navigator order (each session, then its scenes), `path`, `title`, `kind`, `session`; same 503/500 as `/plot` |
| GET `/events` | `Last-Event-ID` header | SSE, 15 s heartbeat comment, ring buffer of 500 events for replay |
| POST `/presence` | `{ windowId: string (1..64), claim?: 'auto' \| 'take' \| 'none' }` (missing claim = `auto`) | `200 { mainId: string \| null }`; invalid body or claim = 400. A window sends it on load, every 30 s and when it becomes visible |
| POST `/presence/bye` | same body, JSON or `text/plain` (for `navigator.sendBeacon`) | 204 always, unknown id included. Sent on `pagehide` |
| POST `/shutdown` | | `{ ok: true }`, then the process exits |

Rendered document HTML (`DocBlock.html`): each addressable block carries `data-block-anchor` (the heading id, empty before the first heading) and `data-block` (its position `n`). The addressable blocks are a `p` not inside a list item or quote, each `li`, each body row of a table, each `blockquote`, and an image-only paragraph as an image block; images inside text are blocks too.

## Conversations

- The master can have many conversations. Each one is its own agent session, so it has its own fresh context; the `resume` id of its session is stored per conversation (`resumeId` in `chats/<id>.json`). At most 500 messages are kept per conversation.
- The turn queue stays ONE per campaign: FIFO, across all conversations. The canon is shared, so turns must not overlap. A turn queued behind a turn of another conversation shows as `queued` (`Turn.state`), with its `conversationId`.
- SSE `message`, `delta` and `turn` carry `conversationId`, so the screen can show them only in the conversation they belong to. SSE `conversations` means: refetch `GET /api/chats`.
- The title of a conversation is taken from the first master message: whitespace collapsed, cut to 60 characters with "…" when cut. Until then it is `''`.
- Deleting a conversation never undoes canon changes; they stay in "what changed".
- The former single chat (`chat.json`) is converted once into one conversation when the store first loads; the old file is then kept as `chat.json.migrated`.

## Undo semantics

A change group is a git commit made by the engine. Undo of group G runs `git revert --no-edit G` on the campaign (adds one commit, never rewrites history), refuses with 409 when the working tree has uncommitted changes in canon files, and then publishes `changes` and `files`. The undo commit's message starts with `Undo: ` so `isUndo` is derivable. Turns store `fromSha` (HEAD when the turn started) and `toSha` (HEAD when it ended); a group belongs to the message of the turn whose range contains it.

The cockpit board has its own undo, outside git (see "Undo" under "Live table (cockpit)"). Board undo never runs `git revert` and never touches canon files.

## Agent (turn) rules

- One turn at a time per campaign, FIFO queue; idle timeout 120 s, hard limit 10 min; cancellable. While a step of kind `image` is running the limits are 480 s idle and 20 min hard (`IMAGE_IDLE_TIMEOUT_MS`, `IMAGE_HARD_LIMIT_MS` in `server/src/chat/turns.ts`); the hard limit is extended once, when an image is still being made at 10 min.
- Steps: every tool use of the agent starts a step (`TurnStep`, kind from `StepKind`) and its tool result ends it (`done`, or `failed` on an error result). Steps of a sub-agent carry `parentId`. A step text is a plain sentence that never carries a path, a tool name or a technical word; a document title may be quoted in it («…» or “…”, at most 60 characters). Image steps name no image service. A turn that ends closes its running steps as `done`, and its agent message keeps them in `steps`.
- Provider interface (`server/src/agent/provider.ts`): `run(input: { prompt, cwd, frameworkRoot, resumeId?, model?: ChatModel, effort?: ChatEffort, signal }): AsyncIterable<AgentEvent>` (`ChatModel`/`ChatEffort` in `shared/src/types.ts`; the real provider passes them to the SDK options `model` and `effort` when set) where `AgentEvent` is `{type:'activity',text}|{type:'step',id,kind,text,parentId?}|{type:'step-end',id,ok}|{type:'delta',text}|{type:'open',path}|{type:'resume',id}|{type:'done'}|{type:'error',message}`. A fake provider for tests lives next to it.
- The real provider uses `@anthropic-ai/claude-agent-sdk`, bundled into `server.mjs`, with `pathToClaudeCodeExecutable` set to the Claude Code the master already has installed (looked up on PATH with `which`/`where`, then the usual install locations); when none is found `agent.available` is false with a plain reason. It runs with the Yllir plugin loaded from `frameworkRoot`, `cwd` = campaign root. No free shell: a `canUseTool` gate allows only (a) Read, Glob, Grep, Skill; (a2) Task and Agent (the framework's own sub-agents; their tool calls pass through this same gate); Read, Glob and Grep only inside the campaign and the framework folders; (b) Write and Edit only on paths under `<campaign>/.campaign/drafts/`; (c) Bash only for the single command shape `node <frameworkRoot>/scripts/<script>.mjs <args>` or `node <frameworkRoot>/skills/**/scripts/<script>.mjs <args>` with no shell metacharacters (`;|&><$` backtick, newline, `..`) in the line, and `git` is never allowed; (d) the in-process MCP tools `search_docs`, `open_document` and `suggest_music`; (e) the tools of the Yllir plugins named `mcp__plugin_yllir_<plugin>__<tool>` (the Photoshop plugin, used for images), except any tool whose name contains `execute_script` or `install_font`. Everything else is denied with a plain reason. It also receives the master's message verbatim as the prompt, prefixed by nothing, so the entry skill handles it exactly as in the terminal.
- The master-only block is visible to the agent (it works on canon) and is never sent anywhere else by this server.

The live table (cockpit) has its own turn manager, `server/src/cockpit/turns.ts`, and does not share the queue of the home chat. It keeps one queue per conversation or combat chat: the turns of one run in order, and the conversations of a table answer in parallel (the table's writes still run one at a time, see "Tool locks"). A turn stops after 300 s without activity (`DEFAULT_IDLE_TIMEOUT_MS`) or after 10 min in total (`DEFAULT_TURN_TIMEOUT_MS`), and can be cancelled. Stopping a conversation drops its queued turns and cancels its running one. After a restart, every turn that was queued or running, in a table or in a conversation, is set to `error` with "Turno interrotto dal riavvio del server"; archived conversations are left as they are. Its tools, token and undo rules are in "Live table (cockpit)".

## Client rules

- Angular standalone components, signals, lazy routes. Routes: `/` (chat + changes), `/doc/:path*` (reader), `/settings`, `/live` (the live table, see "Live table (cockpit)"), `/plot` (plot map), `/docs` (documents explorer).
- One main window per campaign: the main window is decided by the server (`claim` auto/take/none, `mainId`), so it is unique across browsers. A window that is replaced learns it from the `window` event; waiting windows ask every 10 s. Only the main window opens `/api/events`, the cockpit session stream and the combat chat stream, reconnecting with backoff; it stays open while the tab is hidden. The conversation tabs of a table open no stream of their own: their events come on the table's stream. Other windows show "open in another window" with a "Use it here" button and hold no stream. A window opened with `?main=1` (the launcher) or reloaded takes over the main role.
- The projector (`/projector`) is never main and never waiting; it only receives.
- Every window sends presence beats (`POST /api/presence`) and a bye on `pagehide` (`/api/presence/bye`), so the server knows a window is still open.
- A failed lazy chunk reloads the page once (`core/chunk-recovery.ts`, guarded by sessionStorage for 30 s); a second failure shows the fallback. `public/boot.js` replaces the plain fallback message of `index.html` when the app never started (CSP forbids inline scripts).
- On each `hello` after the first: a new `screenVersion` reloads the page, or shows a reload banner while the master is typing; a new `campaignSlug` stops the window with an "another campaign" message and no reload.
- Icons only in the navigation (Lucide), each with a tooltip and an `aria-label`; no text labels next to icons. Page content may contain text.
- Words shown to the master: document, scene, sheet, session, character. Never: commit, index, canon, frontmatter, token, provider, sha.
- No optimistic updates: what is on screen is what the server confirmed.
- Preferences (theme, text size, recent and favourite documents) in `localStorage`, keys prefixed `yllir:<campaign slug>:`. Wrap every access in try/catch.
- Modern, calm, readable: CSS custom properties for tokens, light and dark theme following the system with a manual override, `prefers-reduced-motion` respected, visible focus rings, keyboard shortcut Ctrl/Cmd+K for search, layout works from 360 px width.
- UI language: the campaign language from `/api/status` (`it` or `en` at least); strings live in one `i18n` file per language, no hard-coded copy in templates.

## Live table (cockpit)

Route `/live`. The live table is the cockpit: a board (a free canvas with document, image and note cards, scene frames and arrows), the current scene, the session log, the combat overlay, conversations with the table assistant (shown as tabs, see "Conversations"), plus a separate combat thread per fight with its own assistant. While the master plays, the assistant arranges the board, keeps the log and runs the combat on the master's words. The cockpit was imported from the author's prototype and adapted to the master screen (theme, campaign language, framework libraries). Claude is the only provider. The code is in `server/src/cockpit/` (agent side, tools, turns, store, REST, MCP), `server/src/cockpit-host/` (the adapters that connect it to this server: archive, maps, music, categories, engine, battle), `server/src/routes/battle.ts` (battle endpoints) and `client/src/app/cockpit/` (screen, board, chat, combat overlay). `server/src/cockpit/ports.ts` is the only interface between the cockpit and the rest of the server.

### State

Operational state, never canon, always under `.campaign/`.

- Cockpit, one folder per cockpit session: `.campaign/state/live/cockpit/<uuid>/`. Files: `session.json` (the table: board, scene, history, model, revision and `tabs`, the ordered ids of its open conversations; after conversion `messages` and `turns` are empty, see "Conversations"), `undo.json` (board and scene snapshots of the last 50 undo groups), `live.json` (the framework session the cockpit is bound to, the ledger and combat links, and the sheets created at this session), `tools.jsonl` (tool calls of the turns), `files/` (images the master added). A conversation and a combat thread are each stored in their own folder of the same kind, `.campaign/state/live/cockpit/<uuid>/`, with `kind` (`"chat"` or `"combat"`) and `parentId` (the table session); the fight's `CombatMeta.threadId` lives in the table's `live.json`.
- Framework, shared with the terminal and the Claude app: `.campaign/state/live/active.json` (`{ "sessionId": "<id>" | null }`, the open session), and per session `.campaign/state/live/<sessionId>/`: `session.json` and `log.json` (the session log, written by the `session-log` library), `combat.json` (the combat, written by the `combat-tracker` library), `battle.json` (the battle screen: map and chip positions, with a `revision`, written by this server atomically).

The cockpit does not write the log or the combat files by hand: each change goes through the framework library (`session-log` for the log, `combat-tracker` for the combat). Every read of a cockpit session fills them from the libraries before the state is sent, so the terminal and the screen show the same thing. A change made in the terminal (a log entry, a combat step) is watched on disk and pushed to the open screen. The board, the scene and the chat stay in the cockpit folder.

### Conversations

The table's assistant talks in conversations, one per tab. Each is a child session of the table (`kind: "chat"`, `parentId`), with its own messages, turns and provider session, so it has its own fresh context. The board, the scene, the model and the undo history stay with the table, and every conversation changes the same board. The combat chat is a child of the same kind (`kind: "combat"`).

- `tabs` of the table lists the open conversations in strip order. A conversation is open exactly when its id is in `tabs`. Any other conversation is archived (`archivedAt` set): read only, and listed as a past conversation when it holds a message. An empty archived conversation is deleted, not kept.
- New: an empty conversation goes last in the strip.
- Clear: archives the conversation and puts an empty one in the same tab. An empty conversation is kept as it is.
- Close: removes the tab; the conversation is archived, or deleted when it is empty. Closing the last tab puts an empty conversation in its place, unless it is empty already.
- Reopen: puts an archived conversation back as the last tab, with recall set (see below).
- Delete: removes an archived conversation for good. An open one must be closed first.
- Clear and close are refused with 409 `code: "chat-busy"` while the conversation has a message queued or running, unless the request sends `stop: true`. Nothing changes then. With `stop: true` the queued turns are dropped, the running one is cancelled and waited for, and only then the conversation is cleared or closed. While it is being cleared or closed, a new message to it gets 409.
- An archived conversation takes no message. The combat chat is cleared the same way (`combat/thread/clear`): the old chat is archived and the fight gets a new one. An archived combat chat can be read, not reopened.
- Clearing, closing or deleting a conversation never undoes its board changes; they stay in the history.
- Deleting a table deletes its conversations and its combat chat.
- The title is taken from the first master message, with the rule of the home chat (whitespace collapsed, cut to 60 characters with "…"). It is `""` until then and is not stored.
- Repair: the first read of a table in each process checks its tabs. A tab whose conversation is missing or archived is dropped. An open conversation that no tab lists becomes the last tab, or is deleted when it is empty. When no tab is left, a new empty conversation is created. A crash between two of these writes therefore loses nothing.
- Conversion: a table written before tabs (no `tabs` field) is converted once, at its first read. Its messages, turns and provider session move into one conversation (`migratedFrom` is the table id), which becomes its only tab and takes the table's model. The table's `session.json` is first kept byte for byte as `session.pre-tabs.json`, and only once. Message ids do not change. An interrupted conversion is finished by the next read.
- Limit: an older server version (the launcher can start a saved older screen) lists the conversations as separate tables, since it hides only combat chats. Nothing is lost; the current version lists them again as conversations of their table.
- Recall: reopen sets `recall`. While it is set and the conversation has no provider session to resume, the prompt carries its earlier messages: the last 40, within 16,000 characters, oldest first. Error messages, empty ones and the current message are left out. The first completed answer clears `recall`; a stopped or failed answer keeps it.
- The screen calls `POST .../agent/reset` when it starts. The open conversations that are not answering lose their provider session, so their memory starts again; archived ones keep theirs.

### REST endpoints (`/api/cockpit`)

Errors: `{ "error": "<plain-language message>" }`, status 400 by default, 404 for an unknown cockpit route, 409 for a refused change, 413 for a body or image too large (JSON body max 64 KB; image upload max 15 MB, `png`, `jpg`, `webp` or `gif`).
A refusal of the game system's combat rules (409 from an action) also carries `code`, a machine code the screen turns into its own words: `wrong-side` (the turn of the other side), `no-turns-left` (the combatant has no turns left this round), `fixed-order` (the turn follows the initiative order). `error` stays the English text of the adapter; the body is `{ "error": "...", "code": "wrong-side" }`.

| Method and path | Request | Response |
|---|---|---|
| GET `/api/cockpit/sessions` | | list of sessions |
| POST `/api/cockpit/sessions` | `{ title: 1..200 chars, provider?: "claude", model?: "haiku"\|"sonnet"\|"opus" }` (any other provider is refused; `model` missing = `haiku`, any other value = 400) | 201 session view; opens the framework live session, or joins the one already open. The stored `model` is the full id (`claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`) |
| PATCH `/api/cockpit/sessions/:id` | `{ model: "haiku"\|"sonnet"\|"opus" }` | session view; the table's model, which every conversation uses at its next turn (each keeps its memory); 409 on a conversation; any other value = 400 |
| GET `/api/cockpit/sessions/:id` | | session view (ledger and combat filled from the framework; a table adds `chats`, its open conversations in tab order) |
| DELETE `/api/cockpit/sessions/:id` | | `{ ok: true }`; also deletes its conversations and combat chat; 409 while a turn of the table or of one of them runs, and on a conversation |
| GET `/api/cockpit/sessions/:id/events` | `Last-Event-ID` header or `lastEventId` query | SSE (see below) |
| POST `/api/cockpit/sessions/:id/messages` | `{ text: 1..8000 chars, clientId?: string }` | 202 `{ turnId, messageId }`; a repeated `clientId` returns the same turn. The id is a conversation or a combat chat: 409 on the table itself and on an archived conversation |
| POST `/api/cockpit/sessions/:id/turns/:turnId/cancel` | | `{ ok: true }`; 409 on the table |
| POST `/api/cockpit/sessions/:id/combat/thread` | | `{ threadId }`: the thread of the active fight, created when missing (default model Haiku); 409 when no fight is active, or when `:id` is a conversation ("Non disponibile in una conversazione"); 400 when `:id` is itself a combat chat |
| POST `/api/cockpit/sessions/:id/chats` | | 201 `ChatView`: a new empty conversation, last tab. Table only |
| POST `/api/cockpit/sessions/:id/chats/:chatId/clear` | `{ stop?: boolean }` | `{ tabs, chat }`: `chat` replaces the cleared one; an empty conversation is kept (200, same id) |
| POST `/api/cockpit/sessions/:id/chats/:chatId/close` | `{ stop?: boolean }` | `{ tabs, chat? }`: `chat` only when the last tab was replaced by an empty one |
| GET `/api/cockpit/sessions/:id/chats/past` | | `{ chats: PastChat[] }`: archived conversations and combat chats with a message, newest archive first |
| GET `/api/cockpit/sessions/:id/chats/past/:chatId` | | `ChatView`, read only; 404 for a conversation that is open or unknown |
| POST `/api/cockpit/sessions/:id/chats/past/:chatId/reopen` | | `{ tabs, chat }`, as the last tab; 409 for a combat chat and for an open one |
| DELETE `/api/cockpit/sessions/:id/chats/past/:chatId` | | `{ ok: true }`; 409 for an open conversation |
| POST `/api/cockpit/sessions/:id/combat/thread/clear` | `{ stop?: boolean }` | `{ threadId }`: the fight's chat is replaced by an empty one with the same title and model, and the old one is archived (kept when empty); 409 when no fight is active, when the fight's chat changed meanwhile, or `chat-busy` |
| POST `/api/cockpit/sessions/:id/agent/reset` | | `{ ok, reset }`: forgets the provider session of the table, of every open conversation and of the combat chat that is not answering. Past conversations are not touched |
| POST `/api/cockpit/sessions/:id/actions` | `{ actions: 1..20 CockpitAction }` | `{ revision, group }`; the master's own board edits, one undo group for the whole request. Action `board.geometry`: `{ type: "board.geometry", items: { id, x?, y?, w?, h? }[] }` moves cards and frames in one step; frames carry their cards, cards stay in their frame and the frame is fitted, pinned cards are never sent (the tools list them as skipped). The layout tools send one per call |
| POST `/api/cockpit/sessions/:id/layout` | `{ items: 1..300 }` (geometry only) | `{ revision }`; one undo group, merged into the latest one when it is a hand move of the same ids within 5 s (see "Undo") |
| POST `/api/cockpit/sessions/:id/undo` | `{ groupId }`, must be the newest group not yet undone | `{ revision }`; 409 otherwise |
| POST `/api/cockpit/sessions/:id/files` | raw image body, `Content-Type` `image/png`, `image/jpeg`, `image/webp` or `image/gif` | 201 `{ name }` |
| GET `/api/cockpit/sessions/:id/files/:name` | | the image (cached, immutable) |
| GET `/api/cockpit/runtime?sessionId=` | | status of the Claude provider and, when `sessionId` is given, of that session's turn |
| GET `/api/cockpit/images?q=&kind=` | `kind`: `map`, `battlemap` or `image` (required); `q` up to 300 chars | `{ images: [{ path, title, kind, area, audience }] }`, at most 30: by title when `q` is empty, else in image-search order; `image` includes item cards; 400 on a bad `kind` or a long `q`. For the master's image picker on the board. |

Conversation refusals: 404 for an unknown conversation, one of another table, or one that is not open when it is cleared or closed. 409 `code: "chat-busy"` when clear, close or the combat clear finds a message queued or running and the request does not send `stop: true`; nothing changes. 409 for a message to an archived conversation or to one being cleared or closed. 400 when `stop` is not a boolean.

A combat chat accepts the ordinary session routes (GET, events, messages, cancel, PATCH model, DELETE). A conversation accepts GET, messages and cancel, and its events come on the table's stream. On both, `actions`, `files` upload, `undo` and `layout` answer 409; on a conversation, PATCH and DELETE answer 409 too, and the `chats` routes and the combat clear answer 409 on any conversation or combat chat id. A message to a thread whose fight is over is refused with 409 "Lo scontro è finito: la sua chat è chiusa". Conversations and threads are not listed by `GET /api/cockpit/sessions`, and deleting a table session deletes its conversations and threads.

The combat of a session view (`state.combat`, `Combat`) carries `actors`: the ids of the combatants the game system lets act next (the alternating-sides model), read on every view from the combat tracker's read-only `getActors`. The field is present only when the game system has such a rule and a fight is active (D&D 2024 has none, so it is absent there); a failed or throwing read leaves it out without failing the view.

Error messages are plain language, in the campaign language, with no stack trace or file path.

### Board cards from documents

- A `doc` reference may carry `block: { n, text }`. `n` (0 to 499) is the block's position among the addressable blocks directly under `anchor` (from 0); `text` is its normalized fingerprint (at most 120 characters; for an image, its path). When the block is found under `anchor` with that `n`, the server replaces `text` with the document's text, so a client may send it empty. When it is not found, the reference is stored as sent and the card falls back (see below).
- `module.show` with a `doc` or `asset` ref sent through the actions endpoint has its `kind` replaced by the server (the same helper `board_place` uses). Doc: the kind of the document's campaign category. Asset: `battlemap` when the image's category is Battlemap, otherwise `map`.
- Card content (`ResolvedContent`): `summary` is the block's current text. `master: true` when the block, section or document is master-only, and for an asset or image card that no public text embeds (`inPublicText`, set by the image index in `cockpit-host/refs.ts` when the public part of a non-master-only document embeds it). `fallback: true` when the block is not found under its existing heading: the card shows the heading's section. `missing: true` when the document is gone or its `anchor` heading is gone: the card shows only the title.
- Arrange on a frame first orders its cards by position (top to bottom, then left to right), then re-flows them into the grid.

### SSE

`GET /api/cockpit/sessions/:id/events` is one stream per open table and one per combat chat. The first frame is `snapshot` (the whole session view; a table carries its open conversations in `chats`). Then `state` (new revision, board and scene view, and the undo group when the change was one), `message`, `delta` (streamed text of the assistant), `turn`, `chats` (tables only) and `deleted`. Each frame has an `id`; the server keeps the last 500 events per session and replays the missing ones from `Last-Event-ID`. A heartbeat goes out every 15 s. `state` frames are published in order, after the framework state of the session is read.

On a table's stream, `message`, `delta` and `turn` of a conversation carry `chatId`; the combat chat's own events come on its own stream, without it. A conversation never publishes `state` or `deleted` on the table's stream: its changes reach the page as the table's `state`. `chats` is sent after open, clear, close and reopen, with `tabs` (the new order), `opened` (the conversation the page does not have yet) and, when a page showing one conversation must move to another, `replaced` (`{ from, to }`). A page ignores the events of a conversation it does not know. Deleting a past conversation sends no event.

### MCP endpoint and turn tokens

- `POST /mcp/cockpit` is the MCP endpoint (streamable HTTP, JSON responses, one server per request). It is outside `/api`.
- Each turn gets its own random token (32 bytes, base64url). The token is valid only while that turn runs and is revoked when the turn ends. A request needs `Authorization: Bearer <token>`; without a valid token it gets 401. The `Host` header must be `127.0.0.1` or `localhost`, otherwise 403.
- The Claude provider receives this URL and the token of its own turn only. Each turn token carries its own tool list, and the endpoint lists only the tools of that turn. A table turn gets every cockpit tool below except the combat and battle-screen ones (`combat_*`, `find_battle_map`, `battle_map_set`, `battle_move`), with the exception of `combat_start`, which the table has too. A combat-thread turn gets exactly `search_docs`, `read_doc`, `ledger_note`, `combat_start`, `combat_add`, `combat_update`, `combat_remove`, `combat_turn`, `combat_notes`, `combat_end`, `find_battle_map`, `battle_map_set` and `battle_move`.

### Agent tools

These are the tools of `COCKPIT_TOOL_NAMES` (`server/src/cockpit/tools.ts`), in the campaign language in their descriptions. The list is split by turn: the table has the tools below, and a combat thread has the tools under "Combat thread tools" at the end of this section.

Reading the campaign:
- `search_docs`: finds names or themes in the sources the master can see (up to 12 hits). Hits found only through a typo come after the exact ones and carry `similarTo`; the order and hits are those of `GET /search`. With a suggestion the result is `{ hits, didYouMean }` (the whole corrected query), otherwise the plain array of hits.
- `read_doc`: reads a document or a section and lists its headings; the text may be truncated, and the result says so.
- `plot_neighbors`: the plot node of the current scene, with its predecessors, successors and optional branches.
- `session_outline`: a whole session or activity: scenes in order, sections, branches, linked sheets and maps.
- `list_maps`: the map assets of the campaign, filtered by a name or an area.
- `find_images`: images by subject, split into the player version and the master version, plus object cards.
- `search_music`: up to eight tracks; searching never plays anything.
- `get_board`: the board with ids and sources, for a check after many changes in one turn. Frames and cards carry their `color`; each frame lists `cardIds` in slot order and `free` (where its next card would land); the top level lists `overlaps`. A block card is shown as `path#anchor ¶n "first 60 characters"`, so it can be moved, framed, linked or removed by its id.

Board and scene:
- `board_stage`: lays out the whole session on the board, one frame per scene; `replace` clears the board first (pinned cards stay).
- `board_place`: puts on the board NPCs, enemies, maps, battle maps, objects, music, plot sections and notes; an existing source is updated and moved if its frame changes. Placement is automatic by default. A document item may carry `quote` (at most 200 characters) with `anchor`: the server uses the first block under that heading whose text contains the quote (normalized), and fails with the list of the heading's blocks when none does. `frame` picks the frame, `index` the slot inside it (0 = first, the others shift), `near` + `side` (`left`, `right`, `above`, `below`) the neighbour, `x`/`y` (with optional `w`/`h`) the exact spot. `newFrame` (`title`, optional `color`) creates a frame and puts the card in it; inside the same call the new frame is referred to as `@f1`, `@f2`… in `frame` or `near` of the following items, and `@1`, `@2`… still points at an earlier card. `@fN` is valid only inside one `board_place` call. The result gives `id`, `title` and `frameId` when a frame was created.
- `board_move`: moves cards already on the board into a frame (`frame`), or out of every frame (`frame: null`). Give one of `index` (slot in the frame, with `frame`), `near` + optional `side`, or `x`/`y`, one per call.
- `board_position`: sets exact `x`, `y`, `w`, `h` of cards or frames (`items`, 1–30). Moving a frame moves its cards too.
- `board_reorder`: `frame` and `ids` in the wanted order, for the cards of that frame only. The listed cards take the first slots in that order; the others follow in their current order. The frame fits its cards again. Use it when only the order changes.
- `board_remove`: removes cards, frames or arrows that are clearly out of date. A frame id removes the frame and leaves its cards outside frames; `withCards: true` also removes its unpinned cards (only when the master asks or the scene is over).
- `board_highlight`: highlights the card or frame that matters now (the canvas centres on it).
- `board_pin`: protects a card or frame from automatic clean-up, or makes it removable.
- `board_frame`: creates a frame that groups cards, and can link frames in sequence (`after` and `before`). On creation it takes `near` + `side`, or `x`/`y`/`w`/`h`, and `cards`. With `id` it renames or recolours the frame; `color: null` clears its colour. Position fields are rejected on an existing frame: use `board_position`.
- `board_link`: draws arrows between cards or frames, one or many in one call.
- `board_arrange`: reorders the whole board (without `frame`) only when the master explicitly asks, or a single frame (with `frame`). On a frame, the cards are first ordered by position (top to bottom, then left to right) before the re-flow; links inside a frame do not change that order. The board is never reordered at the end of a turn: the desk is re-flowed only by `board_stage` or an explicit `board_arrange`.
- `scene_set`: updates the place, the time, the plot section and the group of characters.
- `open_source`: opens a source in the reader, only on an explicit request.

Sheets:
- `sheet_create`: creates a new sheet (NPC, creature, object or place) and puts it on the board. Use it only after `search_docs` has shown that no sheet exists. The sheet is saved through the review flow below.
- `sheet_update`: rewrites the body of a sheet this cockpit session created. Hand-written sheets are read only.

Session log (framework library `session-log`):
- `ledger_note`: adds an entry of kind fact, decision, intention or open thread, stated by the master.
- `ledger_update`: merges fragments, corrects an entry, resolves it or drops it.
- `ledger_remove`: removes a wrong or outdated entry.

Music:
- `music_play`, `music_stop`: only when the master explicitly asks.

Among the combat tools the table agent has only `combat_start`, so it can start a fight when the master declares one (creatures are given with their sheet path as source, initiative only when the master gives it). It has none of the other combat tools (`combat_*`) nor the battle-screen tools (`find_battle_map`, `battle_map_set`, `battle_move`): damage, turns and conditions go in the combat chat. The swords button of the overlay still starts a fight too, and the master's stop button ends it.

#### Tool locks

Writes to a table are serialised per table, whatever the conversation that asks (`server/src/cockpit/tool-locks.ts`, applied in `mcp.ts`). Each tool has one of three classes:

- `none`: runs at once and never waits. Reads (documents, plot, maps, images, music search, board and battle-map reads, `open_source`), and music play and stop.
- `sheet`: `sheet_create` and `sheet_update`. One at a time for the whole campaign, since a save runs checks and a review. Their closing board step takes the table lock.
- `table`: every other tool, which changes the table. One call at a time per table, in arrival order.

The lock is checked after it is taken: a call left waiting by a stopped answer does not run. It fails with "Risposta interrotta: azione non eseguita" and changes nothing.

#### Board reads and write results

- `get_board` takes filters, combined with AND: `frames` (frame ids, up to 60; their cards are included), `ids` (card or frame ids, up to 300), `kind` (module kinds) and `area` (`{x, y, w, h}`, elements that intersect it). Unknown ids come back in `unknown`. A filtered read returns `cards`, `frames` (each with `cardIds`) and the `overlaps` that involve the matches, and ignores `compact`. An empty match gives empty lists and a note. Above 120 matching elements it returns no elements, only a note with the count and how to narrow the filter. Without filters the answer is as before, except that `cardIds` is in slot order.
- Every board write tool (`board_place`, `board_stage`, `board_move`, `board_position`, `board_reorder`, `board_frame`, `board_arrange` and the layout tools below) returns a `WriteResult`: `changed` (the elements named in the call, plus every card or frame whose geometry, frame or slot changed, so a frame that grew is reported), `failed` (`id` and `error` for each element not applied), `skipped` (ids left out, with a reason such as `pinned`), `items` (the per-item results, an array; a single-object tool puts its object as its only element) and `note` when there is one. Each element in `changed` carries `id`, `type` (`card` or `frame`), `kind` (cards), `title`, `x`, `y`, `w`, `h` (rounded), `frameId` (cards inside a frame), `slot`, `pinned` (only when true) and `overlaps` (ids it intersects, not counting its own frame or cards). The per-item results of earlier versions (`id`, `title`, `frameId`, `error`) are kept in `items`; items with an error are also listed in `failed`.
- `slot` is the 0-based position in reading order inside its frame (cards inside a frame only). It is the same order as `cardIds`, the start-of-message digest and `board_layout` use.

#### Layout tools

- `board_layout` lays out a set of cards, a set of frames, or the cards of one frame. Exactly one of `frame`, `cards` (2–60 ids, in order) or `frames` (2–60 ids, in order) is required; mixing cards and frames is refused. `mode` is `row`, `column`, `grid` (`cols`, 1–20, default 3), `flow` (`width`, required) or `tree`. `tree` ranks the elements by the links among them; unlinked elements go after the tree in a row, and the answer carries a note when there are no links. Other inputs: `ids` (with `frame`, the order of its cards; the others follow in slot order), `gap` (0–400, default 24), `align` (`start`, `center` or `end` on the cross axis, default `start`), `cardSize` (`keep`, `uniform` for the largest card, or `fit` for the kind's default size; cards only, default `keep`) and `origin` (`keep`, or `{x, y}`; default `keep`). For a set of frames, each frame moves with its cards and is fitted afterwards. A computed extent above the frame size limit is refused before anything changes.
- `board_offset` (`ids` 1–60, `dx`, `dy`) shifts elements. `board_align` (`ids` 2–60, `edge`: `left`, `center`, `right`, `top`, `middle` or `bottom`) aligns them to the bounding box of the set. `board_distribute` (`ids` 3–60, `axis`: `horizontal` or `vertical`) keeps the first and last element and equalizes the gaps between them.
- Pinned cards are skipped by all four tools and listed in `skipped` with reason `pinned`.
- Each call sends one `board.geometry` action.

#### Exact placement

- `board_place` (per item), `board_move` and `board_frame` (on creation) accept `exact` (boolean), `align` (`start`, `center` or `end`) and `push` (boolean). Without `exact` placement is unchanged: the element goes to a free spot near its reference, avoiding overlaps.
- `exact: true` puts the element at the first candidate on the requested side (`near` + `side`); `align` sets its position on the cross axis (default `start`). Overlaps are reported in `overlaps`.
- `push: true` (needs `exact`) shifts each element it overlaps, and a frame's cards with it, along the side by the smallest distance that clears it, repeating when it then hits another element.
- `align` or `push` without `exact` is an error: "align e push richiedono exact".

#### Size limits

- Cards: `w` and `h` up to 4000.
- Frames: `w` and `h` up to 20000, in `board_frame`, `board_position` and the extent computed by `board_layout`.
- A larger size is refused before anything changes. The error gives the size needed, the limit and the alternatives: smaller cards (`cardSize`), more columns, or a split of the frame.

#### Undo and named layouts

- `board_undo`: see "Undo" above for the rules. It answers `{ undone: { groupId, origin, at, labels }, changed }`, where `origin` is `agent` or `dm`.
- `board_layout_save` (`name`, 1–80 characters) stores the positions, sizes and frame membership of the board under that name. Names are unique, case-insensitive; saving an existing name replaces it. Notes are not saved (`notesSkipped` counts them), and no document or note text is stored. The store keeps 50 layouts; a save beyond that drops the oldest and names it in `dropped`.
- `board_layout_list` (no input) lists the saved layouts with name, save time and counts.
- `board_layout_restore` (`name`) puts the saved positions back on the current board, as one `board.geometry` action plus frame membership. Frames match by id (same session) or by title; cards by id (same session) or by source. Elements the board does not have are listed in `missing` (`frames`, `cards`); cards on the board that the layout does not name stay where they are. The answer is a `WriteResult` with `missing`.
- Storage: `.campaign/state/live/cockpit/layouts.json`, at campaign level next to the session folders, git-ignored with the rest of `.campaign/state/`. A card is keyed by its source (`doc:<path>#<anchor>`, `asset:<path>`, `track:<id>`, `image:<path>`); a document block adds a short hash of its block fingerprint, so no document text is stored. Layouts are local like the boards: they are not in the campaign's git history and are not backed up by git.

#### Combat thread tools

A combat thread has these tools and no others. Their changes go to the parent table session (log entries and combat), with the combat system prompt and a digest of the place, the party, the combat line and the thread's last messages.
- `search_docs`, `read_doc`: as above.
- `ledger_note`: as above; it may cite the dm messages of the thread as evidence.
- `combat_start`, `combat_add`, `combat_update`, `combat_remove`, `combat_condition`, `combat_turn`, `combat_notes`, `combat_end`: the combat state (framework library `combat-tracker`), as the master declares it. Nothing is rolled and no tactics are chosen. Player characters carry only name and initiative. The turn advances only on an explicit order. `combat_turn` (and `combat.turn`) takes only `activeId`: `null` runs the game system's next turn once, and an id is sent only where the game lets the side choose (a refusal comes back as an error). There is no `round` field: a request that carries one is rejected, because the game system counts the rounds.
- `find_battle_map`: battle maps of the campaign, filtered by the place (title or path of the sheet that holds them), with grid size when known.
- `battle_map_set`: shows a battle map on the battle screen of the open session.
- `battle_move`: moves a combatant's chip to a grid cell, only when the master says where it is.

### Undo

- A turn, a request from the screen or a hand move (a drag or a resize through the layout route) makes one undo group. `POST .../undo` reverts the newest group not yet undone; only the latest step can be undone, and pressing again walks back one step at a time.
- One order for the whole table: the conversations and the combat chat share one history, and undo walks it newest first, whichever tab made the change. A group made by an answer carries the `chatId` of the conversation (or combat chat) that made it; a group of the master has none. An answer that writes while another answer runs makes its own group, so one answer can be several steps. Only the last 50 groups keep their snapshot, so older ones cannot be undone.
- A group records the ids whose geometry or frame it changed (`moved`). Undo restores the geometry and the frame of those elements and keeps the current geometry of the others, so later moves of other elements survive.
- Consecutive hand moves of the same elements within 5 s merge into the latest group, so one drag and its nudges are one step.
- The undo covers the board and the position only: the scene (place, time, section, group of characters) and the board. It does not touch the log, the combat or the sheets.
- `board_undo` (assistant tool, no input) undoes the latest group not yet undone, whoever made it, through the same history. It fails with "niente da annullare" when there is nothing to undo, and with "board_undo va chiamato prima di altre modifiche della scrivania in questo turno" when the current turn has already changed the board, so it never undoes part of its own open step. It is also refused, with a plain reason, when the newest group was made by an answer still running in another conversation; the master's own undo is never refused for that.
- The log and the combat are corrected by talking to the assistant, not with the undo button.
- A sheet created or changed at the table is an ordinary change of the campaign: it appears in "what changed" and can be undone there.
- The battle screen (chips, battle map) has no undo group.

### Sheets created at the table

A sheet made at the table follows the same write cycle as every other sheet:

1. The draft is written under `.campaign/drafts/`.
2. `engine.mjs check` validates it. The engine also links every mention of an existing sheet.
3. When the batch adds facts to the canon, the `batch-reviewer` sub-agent checks it against the canon and the seed. The sheet is saved only on its approval; otherwise the objections come back in plain words and nothing is saved. Without Claude Code on the computer the review is not available, and such sheets cannot be saved from the table.
4. `engine.mjs commit` saves it as one change group, which appears in "what changed".

The sheet is remembered in the cockpit session's `live.json`, which is what lets `sheet_update` rewrite it later.

### Free text

The assistant writes its own short words in the log, in a card's reason, in a scene summary and in a combat note, and may quote only public text. It never copies text from the master-only block of a sheet.

### Battle screen endpoints (`/api/battle`)

Owned by `routes/battle.ts` and `cockpit-host/battle.ts`. Battle state lives in the open session's `battle.json`.

| Method and path | Request | Response |
|---|---|---|
| GET `/api/battle` | | `BattleView` of the open session (`map`, `positions`, `revision`), or `null` when no session is open |
| PUT `/api/battle` | `{ positions?: { <combatant id>: { x, y } \| null }, map?: { ref, cols?, rows? } \| null }` | the new `BattleView`; positions are merged into the stored ones (`null` removes a chip), `map: null` clears the map; `revision` goes up by one. 409 when no session is open; 400 for invalid input, a map that is not an image of the campaign (`.png`, `.jpg`, `.jpeg`, `.webp`) or more than 300 chips |
| GET `/api/battle/players` | | `{ players: LivePlayer[] }` (name and ref only) |
| GET `/api/battle/maps?place=` | `place` optional | battle maps of the campaign (category `Battlemap`), filtered by the title or the path of the sheet that holds them, accents and case ignored |
| GET `/api/battle/stats/:combatantId` | | `CombatantStats` (`lines`, `actions`, `image?`, `card?`, `source?`); 404 when the id is not in the active combat |
| GET `/api/battle/rules` | | `CombatRules`: `conditions` and `durations` of the game system, each `{ id, label }`, and `turnOrder`: `"initiative"` (the default, also when there is no adapter) or `"alternating-sides"` (when the adapter declares `turn_order: alternating-sides`), how the game system advances turns |

`CombatantStats.card?` is the sheet's `ActionCard` (`sheet`, `sheetHash`, `actions: CardAction[]`, `traits?`, `at`), and `source?` is `'agent'` when `card` is set or `'parser'` when only the deterministic `actions` are available. `CardAction` has `name`, `timing` (`own_turn` | `any_turn` | `others_turns`), `cost` (`action` | `bonus` | `reaction` | `legendary` | `free` | `movement`), `kind` (`attack` | `save` | `spell` | `utility` | `movement`), optional `toHit`, `damage[]`, `save`, `range`, `area`, `recharge`, `uses`, `trigger`, and `effect` (one sentence in the campaign language). Both are defined in `shared/src/types.ts`.

The stats tooltip is built by the game system's adapter (`statSummary` of the encounter module) from the public part of the combatant's sheet: the master-only block is removed before the adapter sees the text. The labels of hit points and armour class come from the adapter. A player character gets its initiative only, with no actions.

#### Action cards

- When creatures join a fight (`combat.start` or `combat.add`), the server runs one background Haiku job per non-player sheet that has no valid card (`server/src/cockpit/card-interpreter.ts`). Identical sheets share one job.
- The job receives only the public part of the sheet. It publishes its result through the MCP tool `combat_card_set`. That tool is listed in `CARD_TOOL_NAMES` (`server/src/cockpit/tools.ts`) and is given neither to the table agent nor to the combat thread.
- Cards are stored in `.campaign/state/live/<session>/cards.json`, keyed by sheet path. A card is valid while the hash of the sheet's public text is unchanged; identical creatures share one card.
- `Combat.cardPending` lists the combatant ids whose card is being written right now. The field is absent when none is.
- Until a card exists, the stats fall back to the adapter's deterministic actions (`source: 'parser'`).

Player-character category: the sheets of the category in `campaign.yaml` `structure.categories` whose id is `players`, `giocatori`, `pg` or `pc`; otherwise the first `master-only` category whose documents use the player-character format (format 4.13 in `templates/content-format.md`). `GET /api/battle/players` lists their titles and refs.

### Combat overlay (client)

- Each document card of an NPC or an enemy on the board has a swords button. It opens the full-screen combat overlay. Player characters have no button.
- Step 1, initiative popup: the player characters come from `GET /api/battle/players`, each with an initiative field; the creature cards come from the board. Any other character or creature card can be ticked, and each ticked creature is an ally or an enemy (a click switches it). Starting the combat sends `combat.start` through the cockpit.
- Step 2, battle view: when the open session has a battle map and the preference "show battle maps" is on (default on, saved per campaign), the map is shown with a chip for each combatant; otherwise the combatants are listed in initiative order. Chips are dragged inside the map and saved with `PUT /api/battle`. A button writes a request to find the battle map of the scene into the combat chat. The round and the current turn are shown; the stop button ends the combat.
- In list mode every enemy and ally row always shows its hit points, conditions, phase, stat lines and actions (from `GET /api/battle/stats/:id`); player characters show name and initiative only. Each enemy or ally row has quick buttons that send table actions directly, with no assistant: damage and heal by an amount (`combat.update` with the clamped `hp`), defeated (`hp: 0` and a phase, after a confirm) and remove from the fight (`combat.remove`, after a confirm). The header has a next-turn button (`combat.turn` to the next combatant in initiative order, skipping enemies and allies at 0 hit points). The battle view is fetched again on every `snapshot` and `state` event, so a map set by the assistant shows at once.
- Combat screen layout: the battle map (or the list) fills the overlay. Initiative, the turn panel, the combat chat and a mini music player (`ms-music-mini`) are floating panels over it, with a toggle rail. The panels auto-hide after 4 s without pointer activity (no auto-hide under 900 px); key H hides or shows all of them. The header (title, round, the newest notice that is not a turn change, next turn, end, close) stays on top. The initiative strip has one tile per combatant and a hit-point bar. The turn panel shows the actions of the creature whose turn it is (the adapter's `own_turn` groups) and, for every other creature still standing, its reactions and legendary actions (`any_turn`, `others_turns`). Chips and rows show the sheet's artwork when the public part of the sheet has an image (`image` in `GET /api/battle/stats/:id`). Conditions use the adapter's labels and durations (`GET /api/battle/rules`); they are added and removed with `combat.condition`. The rules' automatic changes (`Combat.notices`) appear in the header. End, defeat and remove confirm in the page with a second click, never with a browser dialog. Below 900 px the turn panel and the chat are bottom sheets, one open at a time, and the chat starts folded.
- Hovering or focusing a chip shows a tooltip with the initiative and, for creatures, the stats and actions from `GET /api/battle/stats/:id`.
- The floating chat is the fight's own chat thread (the combat thread), not the table thread. Before the fight starts it shows that the combat chat starts with the fight. Its assistant applies what the master says with the combat tools only, and the chat closes when the fight is no longer the active one.
- The overlay opens by itself only when a combat starts while the live table is on screen, and stays closed once the master closes it.

## Music (phase 3)

Module `music` of campaign.yaml (`modules.music: true`). When it is off: no `/api/music` data (`enabled:false`, empty list), no rail icon, and the CSP does not allow any third-party host.

- Tracks come from the sub-section `### Musica` (it) / `### Music` (en) inside the MASTER-ONLY block of any sheet, as list items `- [<title>](<https url>) — <mood>` (format written by the `music-search` skill: see `yllir/skills/library/music-search/scripts/lib/links.mjs`, reuse its parser, do not re-implement the format; a `Preferita:`/`Preferred:` mood prefix marks the preferred one). Never lists links from the public part. Links that are not https are dropped.
- `GET /api/music/tracks?q=&doc=` -> `MusicResponse`. `q`: whole words and prefixes, folded, over title + mood + sheet title + sheet path (so "porto nebbia" finds tracks of the port sheet with a foggy mood); `doc`: only the tracks of that sheet. No `q` and no `doc`: all, preferred first, sorted by sheet title then title. Max 200.
- SSE `music` `{tracks, reason?}`: the agent suggests music by SHOWING it; nothing plays by itself. Published by the in-process agent tool `suggest_music` (input `{query?: string, doc?: string, reason?: string}`; the server resolves it with the same search and publishes at most 5 tracks; an empty result publishes nothing and the tool says so).
- CSP: when music is on, add exactly `frame-src https://www.youtube-nocookie.com` and `script-src 'self' https://www.youtube.com` (the IFrame API loader) and `img-src` for `https://i.ytimg.com`; nothing else. Master text is never sent anywhere: the browser only loads the video id.
- Client: a persistent mini player in the shell (survives route changes), a library page `/music` (search, by sheet, preferred first), suggestion chips when a `music` event arrives (click = play, never auto-play), controls: play/pause, volume, loop, fade out (and fade in on start), next/previous within the list; YouTube through the IFrame API (`youtube-nocookie.com`, `origin` set, `enablejsapi=1`, controls hidden, one hidden player instance reused); other hosts show an 'Open' button that opens the link in a new tab (`rel=noopener`). Player state shown is what the player reported (no optimistic state). Volume and loop preference saved per campaign in localStorage. Works with the tab in the background.

## Encyclopedia (module `encyclopedia`)

Decided by the author (2026-11-12): option A (a section of the master screen generates the static site); hosting is LOCAL ONLY for now (no publication, no credentials: `publishing` is always `not-configured`); entries cover objects, places and characters (public part only; fully master-only categories and the seed never appear, title included); locked texts open with a code, checked in the browser; cards are made with the Photoshop MCP when it is available and otherwise with a Node renderer.

Generated output goes to `<campaign>/.campaign/cache/encyclopedia/` (git-ignored, always regenerable, never canon).

campaign.yaml (validated by the framework `config.mjs`): `modules.encyclopedia` (existing boolean) plus one optional top-level mapping: `encyclopedia: { title?: string, base_url?: string(http/https URL, no query, no fragment, trailing slash optional) }`. `encyclopedia.base_url` defaults to `http://localhost/` and is the base of the entry links.

Stable addresses: an entry lives at `<base_url>/e/<id>/` where `<id>` is the sheet's metadata id (never the file name). Ids listed in a sheet's `merged_ids` redirect to the surviving entry; ids in the retired-ids registry show a plain "no longer available" page.

Framework CLIs (JSON on stdout and a final `exit: <code>` line, 0 ok, 1 domain error, 2 usage; all fail closed):
- `node <fw>/skills/library/encyclopedia/scripts/encyclopedia.mjs <build|status> <root>`: `build` generates the whole site into a temp folder and swaps it atomically into `.campaign/cache/encyclopedia/` only when every pre-publish check passes; stdout is an `EncyclopediaReport`. `status` prints `{ built, report|null }` from the saved `report.json`.

Server endpoints (under `/api`; the module answers `{enabled:false,...}` with no work when off):

| Method and path | Request | Response |
|---|---|---|
| GET `/encyclopedia` | | `EncyclopediaStatus`: `settings` (the saved `EncyclopediaSettings`, null when off) and `changes` (`EncyclopediaChanges` since the last build, null when the module is off, never built, or the framework could not compute it; never an error) |
| POST `/encyclopedia/build` | | `EncyclopediaReport`, with its `settings` when the framework reports them (409 plain message when a check fails; body still carries the report) |
| PUT `/encyclopedia/settings` | `EncyclopediaSettings` (`kinds`: one or more of place, character, creature, item, faction, event, no duplicates; `flavourText`: boolean; `list`: `full` or `discovered`) | `EncyclopediaStatus` after the save (200); 400 plain message for invalid settings, without running anything; 409 plain message when the module is off, when a job is running, or when the framework refuses the settings (exit 1); 500 plain message otherwise |
| GET `/enc/*` | | the built static site, same origin, read-only, `Content-Security-Policy: sandbox allow-scripts allow-same-origin`-free: serve with the site's own strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:`) |

Settings: `node <fw>/skills/library/encyclopedia/scripts/encyclopedia.mjs settings <root>` prints `{ kinds, flavourText, list, errors }`; `settings <root> --set <json>` prints `{ ok, settings, saved }` (exit 0) or `{ ok: false, error, message }` (exit 1). `changes <root>` prints `{ built: false }` or `{ built: true, generatedAt, added, changed, removed }`, with `error` when it cannot be computed.

The server only runs the CLIs through `execFile` (never a shell), one build at a time (409 plain message if busy), a 120 s timeout, and publishes SSE `files` when canon files change as it already does. Client: route `/encyclopedia` (build button, report with the checks as plain sentences, an Open-preview link and an embedded preview, base address shown with a hint that it can be changed in the campaign settings through the assistant, and a calm note that publishing is not configured); rail icon only when the module is on.

## Settings (master screen settings)

Saved in the campaign file `.campaign/master-screen.yaml` (snake_case keys, written only for the values the master changed) and committed to the campaign's git history, one commit per save, touching only that file. The API uses the camelCase names of `ScreenSettings` (`shared/src/types.ts`); the mapping to the file keys is one table in `server/src/settings/schema.ts`.

| Method and path | Request | Response |
|---|---|---|
| GET `/settings` | | `SettingsResponse` (`settings`, `defaults`, `canSave`, `explicit` as dotted camelCase paths) |
| PUT `/settings` | `ScreenSettingsPatch` (any subset, two levels deep, unknown keys rejected) | `SettingsResponse`; publishes SSE `settings` with the merged settings |

Errors: 400 `{ error: 'Invalid settings' }` for a body that does not validate; 409 when the campaign folder is not a git repository (nothing is written, `canSave` is false); 500 `{ error: 'Settings could not be saved.' }` when the write or commit fails. A missing or unreadable settings file gives the defaults, never an error.

## Update (framework update from the screen)

The screen knows whether a newer Yllir is published, shows the news, and can apply the update and restart itself. The code is in `server/src/update/` (`service.ts` holds the state; `source.ts` the published source; `notice.ts` the notice memory; `restart.ts` the helper that starts the new launcher). The notice memory is the file `.campaign/state/update-notice.yaml`, the same one the framework's update check writes.

| Method and path | Request | Response |
|---|---|---|
| GET `/update` | | `UpdateStatus` |
| POST `/update/check` | | `UpdateStatus`, after a fresh check |
| POST `/update/snooze` | | `UpdateStatus`; writes the notice memory with a one-day snooze when an update is available, else nothing |
| POST `/update/apply` | `{ confirmClose?: boolean }` (absent or not `true` = no confirmation) | 202 `{ ok: true }`, then the update runs in the background (after the open sessions are closed, when there were some); 409 `{ error, sessions? }` when refused: with `sessions` (`OpenSession[]`) when open sessions need the master's confirmation, and nothing is closed or started |

`UpdateStatus` (`shared/src/types.ts`) never carries a version number. `state` is `idle` (up to date, or nothing checked yet), `available`, `offline` (the source could not be read; silent), `updating`, `restarting` or `failed`. `snoozed` is true while the snooze runs past today. `canApply` is true whenever `state` is `available`: open sessions do not block the update. `blockedReason` is `offline` or null. `sessions` (`OpenSession[]`, empty unless `state` is `available`) lists what the update would close: `{ kind: 'live' | 'chat', id, title }`, where `kind: 'live'` is the active live-table session (its title from the cockpit session attached to it, else its id) and `kind: 'chat'` is a conversation with a turn queued or running (its title, or `Chat` when it has none).

Applying with open sessions: the first POST `/update/apply` without `confirmClose: true` answers 409 `{ error, sessions }` (`error` is the plain sentence of `UPDATE_TEXTS.confirmClose`, in the campaign language) and closes nothing. The screen shows the list and repeats the POST with `{ "confirmClose": true }`. That closes every chat turn of the listed conversations (queued ones dropped, the running one cancelled, both waited for) and ends the live session (`lib.endSession`); a failure there is logged, never thrown, and the update goes on. Without open sessions the body is not needed and the update runs at once.

The published source is read with unauthenticated GET requests and a generic User-Agent only, with an 8 s timeout: the plugin manifest (`yllir/.claude-plugin/plugin.json` on the main branch) and the news folder `yllir/news`, from which `X.Y.Z.md` or `X.Y.Z.<campaign language>.md` is taken for each version after the installed one, oldest first, capped at 8000 characters. A failure of the news alone keeps the update available without news. The check runs at most once an hour; the first status request after start starts the first check in the background.

Apply runs one at a time (the closing of the sessions, when confirmed, comes first): `claude plugin update yllir@yllir --json` (no shell, 3 minutes at most), then `claude plugin list --json` to find the plugin's install folder. Then the server starts a detached helper that waits for this process to exit (30 s at most) and starts that folder's `scripts/launcher/launch.mjs` for the campaign, and the server shuts down. Any failure ends in `failed`, with nothing else changed and the old server running. `failed` is cleared by POST `/update/check`, after which the update can be applied again.

## Alignment (campaign alignment after a framework update)

After the assistant is updated, the campaign is aligned: the framework's `update-campaign.mjs` runs (deterministic), then the assistant does the guided sheet format follow-up of the pending migrations. The screen runs this in one dedicated chat conversation with the model `sonnet` and one fixed English prompt (`server/src/update/align-text.ts`). Code: `server/src/update/align.ts` (state), `align-check.ts` (the framework check), routes in `server/src/routes/update.ts`.

| Method and path | Request | Response |
|---|---|---|
| GET `/update/align` | | `AlignStatus` |
| POST `/update/align/start` | | 202 `AlignStatus` (`state` `running`); 409 `{ error }` when the state is not `needed` or `failed`, or a run is active, or the state is `older-framework` (the sentence of `olderFramework`); 503 `{ error }` when the agent is not available |

`AlignStatus` (`shared/src/types.ts`): `{ state: 'none' | 'needed' | 'running' | 'waiting-answer' | 'done' | 'failed' | 'older-framework', conversationId: string | null }`.

- The check is the framework's `update-campaign.mjs <campaign> --dry-run` (no shell, writes nothing). It says `older-framework` when the result is `failed` with first error `campaign-newer`. It says `needed` when the result is `would-update` with a different `from` and `to` or a migration that is not `not-needed` (equal versions with only hand-edited generated files is not an update), or `failed` with first error `interrupted-update`, or `pending_migrations` is not empty. The answer is cached for 30 s, and never asked while a run is active.
- `older-framework`: the framework running the screen is older than the campaign. The dry run answers `failed` with first error `campaign-newer`; the state is cached like the others, `conversationId` is null, and the screen shows a plain message to close and open again. Start is refused with 409 and the sentence of `olderFramework` (no conversation is created). It never moves to `running`.
- `none`: nothing to do. `needed`: the campaign must be aligned. `failed` (still needed): the last run ended with an error or was cancelled; start is allowed again as a retry.
- `running`: a turn of the alignment conversation is queued or running (also when the master answers in it, through the existing `POST /api/chat/messages`).
- When the turns end: nothing needed any more gives `done`; still needed after a normal end gives `waiting-answer` (the assistant asked a question); an error or a cancel gives `failed`.
- `conversationId` is set for `running`, `waiting-answer`, `done` and `failed`. The alignment conversation is an ordinary conversation: it stays listed in `GET /api/chats`, with the English prompt as its first master message, so its title is the English first line of that prompt.
- While the state is `running` or `waiting-answer`, POST `/update/apply` answers 409 `{ error }` (the sentence of `alignBusy`).
- The state is kept in memory: after a restart it is recomputed from the framework check (a run that was waiting is then `needed` again). No SSE event is sent for it: the screen follows the `turn` events of the conversation, or asks again.


## Atlas (campaign atlas section)

The atlas section is always in the rail (not gated by a module: generating the atlas turns its module on). Its rail key is `ui.rail.atlas` (in `ScreenSettings` and in `.campaign/master-screen.yaml`), default true, saved like the other rail keys. The atlas data is written only by the framework's atlas skill and CLI; the screen never writes it.

Types (`shared/src/types.ts`): `AtlasStatus` `{ exists, built, pending, generation: { state: 'idle' | 'running' | 'waiting-answer' | 'done' | 'failed', conversationId, mode: 'create' | 'update' | null }, agent: { available, reason? } }`, `AtlasStartRequest` `{ mode: 'create' | 'update' }`, `AtlasRenderResult` `{ ok, error? }`.

Framework CLI (JSON then `exit: <code>`): `node <fw>/skills/library/atlas/scripts/atlas.mjs status <root>` gives `{ folder, exists, layers, problems, pending: [...] }`, exit 1 when the campaign has no atlas folder (read as `exists: false`). `render <root>` redraws the master site into `.campaign/cache/atlas/master/`. The preview image `.campaign/cache/atlas/preview.png` is written by the skill's preview step; the screen only reads it. Both run through `execFile`, the one-job slot shared with the encyclopedia, a 120 s timeout.

| Method and path | Request | Response |
|---|---|---|
| GET `/api/atlas` | | `AtlasStatus`. `exists` and `pending` come from the CLI `status` (cached 10 s, asked again while a run is active); `built` is the master site on disk. 500 `{ error }` when the framework answer cannot be read |
| POST `/api/atlas/generate` | `AtlasStartRequest` | 202 `{ ok: true, status: AtlasStatus }`; 400 `{ error }` for another mode; 409 `{ error }` when a run is active, `create` while the atlas exists, or `update` while it does not; 503 `{ error }` (the agent's reason) when the assistant is not available |
| POST `/api/atlas/render` | | `AtlasRenderResult`. 409 `{ ok: false, error }` while a generation runs, when there is no atlas, or when another job runs. A failed redraw is 200 `{ ok: false, error }` |
| GET `/api/atlas/preview.png` | | the latest preview image (`image/png`, `Cache-Control: no-store`); 404 `{ error }` when there is none |
| GET `/atlas/*` | | the built master site, same origin, read-only, with its own CSP `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`, `X-Frame-Options: SAMEORIGIN`. 404 `{ error }` when there is no build, or the file is not in the site (dotfiles, `..`, symlinks that leave the site are refused) |

Generation (`server/src/atlas/generation.ts`): `start(mode)` creates one conversation and submits the fixed English prompt of the mode (`server/src/atlas/texts.ts`) with the chat's default model (no override). The first line of the prompt is the conversation title. The state follows that conversation's turns, as the alignment does: a turn that is queued or running gives `running`; a turn that ends normally gives `done` when the atlas exists and the assistant's last message is not a question (places may stay pending), otherwise `waiting-answer`; an error or a cancel gives `failed` (start is allowed again). `mode` is kept in the state, and `conversationId` stays set after the run. The state is kept in memory: after a restart it is `idle`. Every turn end and every start publishes the `conversations` SSE event.

The viewer in the iframe posts `{ type: 'yllir-atlas-open', path: '<campaign-relative .md path>' }` to its parent window; the screen opens that document.

## Projector (the players' window)

The second window `/projector` only receives. The server keeps the last projection in memory (`Projection` in `shared/src/types.ts`, starts `{ kind: 'blank' }`) and streams it, so a reconnecting projector gets it at once. `ProjectRequest` and `ProjectableResponse` are in the same file.

| Method and path | Request | Response |
|---|---|---|
| GET `/api/projector` | | `Projection` |
| GET `/api/projector/events` | | SSE: `retry: 3000`, then at once `event: projection` with the current `Projection`, then every change; `: ping` every 15 s |
| GET `/api/projector/check?src=` | `src` | `ProjectableResponse` `{ projectable }`: whether the server would project `src` |
| POST `/api/projector` | `ProjectRequest` | `{ kind: 'blank' }` sets the blank projection and answers it. `{ kind: 'image', src }` answers the normalized `Projection`; 403 `{ error }` when the source may not be shown; 400 `{ error }` for any other body (src longer than 2048 characters included). `{ kind: 'combat' }` (no other key) projects the live fight and answers it |

Combat projection: `{ kind: 'combat', combat }` shows the live fight. `combat` is `ProjectedCombat` (`round`, `order`, `map`, `positions`), or `null` when no fight is running (the projector shows its rest screen). It is rebuilt on the server from the live session and the battle view, never from the client. `order` lists the initiative order with hidden combatants and unknown ids left out; each row has `id`, `name`, `side`, `initiative`, `current` and, when known, `defeated`. Any row may carry `image`, the projectable URL of the first image in the public part of the combatant's sheet, passed through the same gate as a projected image; absent when there is none or the gate refuses it. Enemies carry only `health` (`unhurt`, `wounded`, `bloodied`, `down`, from hit points at 100%, above 50%, 50% or less, and 0%), never their numbers; PCs and allies carry `hp`, `hpMax` and `tempHp` (when above 0). Armour, conditions, resources, notes and sheets are never projected. `map` is `{ src, cols?, rows? }` only when the battle map passes the same gate as an image, otherwise `null`; With a grid size (`cols`, `rows`) the gridless twin of the map is sent and the projector draws the cells over it; without one the stored map is sent, with its own baked-in grid. `positions` holds the tokens of the projected rows only, and `{}` when there is no map. While a projector is connected and the kind is `combat`, the server checks the live state and the battle view every second and broadcasts a new frame when either changes. The SSE first frame and `GET /api/projector` carry the rebuilt combat projection too. Code: `projectCombat` in `server/src/projector/projector.ts`.

Security rule: the server decides what may be projected, never the client. Any campaign image file (`/api/file?path=…` with a png, jpg, jpeg, webp, gif or svg file) is accepted, whatever document cites it, and so is any image the master uploaded to his live board (`/api/cockpit/sessions/<id>/files/<name>` with plain names and the same extensions). The master's click on Project is the only check on what the players see. The server rebuilds the URL it stores; absolute URLs, `data:`, protocol-relative sources, `..` and non-image files are refused. Gate: `resolveSrc` in `server/src/projector/projector.ts`.
