export type ModuleId = 'music' | 'encyclopedia';

export interface StatusResponse {
  ok: boolean;
  campaign: { name: string; slug: string; language: string };
  frameworkVersion: string;           // from <framework>/.claude-plugin/plugin.json
  screenVersion: string;              // version of the running master screen, from its VERSION file ('unknown' when missing)
  screenOutdated: boolean;           // true when <framework>/master-screen.json pins a newer screen than the running one
  modules: Record<ModuleId, boolean>;  // from campaign.yaml `modules:` (missing key = false)
  agent: { available: boolean; reason?: string }; // reason is plain language, in the campaign language
  git: { ok: boolean };
}

/** Payload of the SSE `hello` frame (GET /api/events), sent to each client when it connects. */
export interface HelloEvent {
  serverTime: string;   // ISO time of the server
  screenVersion: string; // version of the running master screen ('unknown' when missing)
  campaignSlug: string;  // slug of the campaign this server serves
}

export interface DocSummary {
  path: string;          // campaign-relative, "/" separators
  title: string;         // first H1, else file name without extension
  category: string;      // structure folder it belongs to, "" when none
  masterOnly: boolean;   // whole document is master-only (seed, master-only categories, .campaign never listed)
  hasMasterBlock: boolean; // contains the reserved block
  kind?: string;         // card kind of the document on the board, from its campaign category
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

export interface SearchHit {
  path: string; title: string; snippet: string; masterOnly: boolean;
  similarTo?: string; // title or alias the query resembles; absent for exact and prefix hits
}
export interface SearchResponse {
  query: string; hits: SearchHit[];
  didYouMean?: string; // whole query with its unknown word replaced by the closest real word
}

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
export interface TurnStep { id: string; kind: StepKind; text: string; at: string; endedAt?: string; state: 'running' | 'done' | 'failed'; parentId?: string }

export interface ChatMessage {
  id: string; role: 'master' | 'agent'; text: string; at: string; turnId?: string;
  boardChanges?: Array<{ label: string; targetId?: string }>; // live thread: what the agent changed on the board, for the chat line
  steps?: TurnStep[];         // agent message: the steps of the turn that produced it, all with a final state
}
export interface Turn { id: string; messageId: string; state: TurnState; activity: string; startedAt: string; endedAt?: string; fromSha?: string; toSha?: string; error?: string;
  steps?: TurnStep[];         // live list of the steps of the turn, newest last, at most 60
  conversationId?: string;    // the conversation the turn belongs to; absent in data written before conversations
}
/** One conversation of the master: its own agent session, so its own fresh context. */
export interface Conversation {
  id: string;
  title: string;              // '' until the first master message; the client shows a default name
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}
export interface ConversationsResponse {
  conversations: Conversation[]; // newest updatedAt first
  currentId: string;
  turn: Turn | null;             // the queued or running turn of the whole campaign, whatever its conversation
}
export interface ChatResponse {
  conversationId: string;
  messages: ChatMessage[];
  turn: Turn | null;             // only when the turn belongs to this conversation
}

// Model and thinking effort the master picks for one chat message; absent = the SDK / Claude Code default.
export type ChatModel = 'sonnet' | 'opus' | 'haiku';
export type ChatEffort = 'low' | 'medium' | 'high' | 'max';
export interface ChatChoice { model?: ChatModel; effort?: ChatEffort }

// Master screen settings, saved in <campaign>/.campaign/master-screen.yaml.
export type ScreenModel = 'haiku' | 'sonnet' | 'opus';
export interface ScreenSettings {
  live: { model: ScreenModel };
  combat: {
    model: ScreenModel;
    showMaps: boolean;
    panels: { initiative: boolean; turn: boolean; chat: boolean; music: boolean };
    autoHide: boolean;
    autoHideSeconds: number; // integer 2..15
  };
  music: { volume: number /* integer 0..100 */; fadeSeconds: number /* integer 1..10 */; loop: boolean; dock: 'always' | 'playing' };
  ui: {
    density: 'comfortable' | 'compact';
    motion: 'system' | 'reduced';
    startPage: 'live' | 'plot' | 'docs';
    rail: { plot: boolean; docs: boolean; music: boolean; encyclopedia: boolean; atlas: boolean };
  };
}
/** Any subset of ScreenSettings, two levels deep (combat.panels and ui.rail may be partial too). */
export type ScreenSettingsPatch = {
  live?: Partial<ScreenSettings['live']>;
  combat?: Partial<Omit<ScreenSettings['combat'], 'panels'>> & { panels?: Partial<ScreenSettings['combat']['panels']> };
  music?: Partial<ScreenSettings['music']>;
  ui?: Partial<Omit<ScreenSettings['ui'], 'rail'>> & { rail?: Partial<ScreenSettings['ui']['rail']> };
};
export interface SettingsResponse {
  settings: ScreenSettings;
  defaults: ScreenSettings;
  /** False when the campaign folder is not a git repository: nothing can be saved. */
  canSave: boolean;
  /** Keys that the file sets explicitly, as dotted paths (e.g. "combat.showMaps"). */
  explicit: string[];
}

/** The framework update as the screen shows it. Never carries a version number. */
/** A session the framework update closes: the open live table, or a chat conversation with a turn queued or running. */
export interface OpenSession { kind: 'live' | 'chat'; id: string; title: string }

export interface UpdateStatus {
  state: 'idle' | 'available' | 'offline' | 'updating' | 'restarting' | 'failed';
  /** The newest published version when state is 'available' (or updating/restarting/failed with a known one); null otherwise. */
  version: string | null;
  /** Plain-language news of the newer versions, in the campaign language; null when there are none. */
  news: string | null;
  /** True while the notice memory has a snooze that runs past today. */
  snoozed: boolean;
  /** True whenever state is 'available'. Open sessions do not block it: they are listed in `sessions`. */
  canApply: boolean;
  blockedReason: 'offline' | null;
  /** The sessions the update would close, when state is 'available'; empty otherwise. */
  sessions: OpenSession[];
}

/** The campaign alignment after a framework update, run by the assistant in a dedicated conversation. */
export type AlignState = 'none' | 'needed' | 'running' | 'waiting-answer' | 'done' | 'failed' | 'older-framework';
/** conversationId: the alignment conversation when there is one for the current run, else null. */
export type AlignStatus = { state: AlignState; conversationId: string | null };

// Atlas (the campaign atlas section; not gated by a module: generating the atlas turns its module on).
export type AtlasGenerationState = 'idle' | 'running' | 'waiting-answer' | 'done' | 'failed';
export interface AtlasStatus {
  exists: boolean;          // the atlas data exists (atlas.json present)
  built: boolean;           // the master site exists (.campaign/cache/atlas/master/index.html)
  pending: number;          // in-scope places not yet on the atlas (0 when !exists)
  generation: { state: AtlasGenerationState; conversationId: string | null; mode: 'create' | 'update' | null };
  agent: { available: boolean; reason?: string };
}
export interface AtlasStartRequest { mode: 'create' | 'update' }
export interface AtlasRenderResult { ok: boolean; error?: string }

export interface ChecksResponse {
  // checkedLinks (optional, added later): total number of links that were checked

  brokenLinks: { from: string; to: string; text?: string }[];
  sketches: string[];                 // documents that are still sketches
  exclusions: string[];               // recorded audit exclusions, plain text
  checkedAt: string;
}

// SSE: GET /api/events. Each frame has an increasing `id:` and an `event:` name; data is JSON.
export type LiveEvent =
  | { event: 'hello'; data: HelloEvent }
  | { event: 'files'; data: { changed: string[]; removed: string[] } }  // canon files, debounced 150 ms
  | { event: 'changes'; data: Record<string, never> }                    // refetch /api/changes
  | { event: 'conversations'; data: Record<string, never> }              // refetch /api/chats
  | { event: 'message'; data: ChatMessage & { conversationId: string } }
  | { event: 'delta'; data: { messageId: string; text: string; conversationId: string } }  // streamed agent text, appended
  | { event: 'turn'; data: Turn }
  | { event: 'open'; data: { path: string } }                           // the agent asks the screen to open a document
  | { event: 'status'; data: StatusResponse }
  | { event: 'live'; data: { revision: string } }
  | { event: 'music'; data: { tracks: MusicTrack[]; reason?: string } }
  | { event: 'musicstate'; data: MusicPlayback }
  | { event: 'settings'; data: ScreenSettings }
  | { event: 'window'; data: { mainId: string | null } }  // the main master screen window changed (server/src/presence.ts)

// ---------------------------------------------------------------------------
// Live session (phase 2). State files live in <campaign>/.campaign/state/live/.
// The log and the combat state are owned by the framework skills `session-log`
// and `combat-tracker`; the board is owned by the master-screen server.
// ---------------------------------------------------------------------------

export type LogKind = 'fact' | 'decision' | 'intention' | 'thread';

export interface LogEntry {
  id: string;                 // e.g. "e-0007", stable, never reused inside a session
  at: string;                 // ISO time
  kind: LogKind;              // fact: happened; decision: players chose; intention: players/NPCs plan; thread: open thread
  text: string;
  scene?: string;             // campaign-relative path of the scene document it belongs to
  subjects?: string[];        // subject ids mentioned
  resolved?: boolean;         // only for kind 'thread'
  by: 'master' | 'agent';
}

export interface LiveSession {
  id: string;                 // "2026-11-12" or "2026-11-12-2"
  title: string;
  startedAt: string;
  endedAt?: string;
  sessionRef?: string;        // campaign-relative path of the plot session main file, if any
}

export type Side = 'pc' | 'ally' | 'enemy';
export interface ConditionState { id: string; duration: string; rounds?: number; note?: string }
export interface Combatant {
  id: string;                 // "c-1"...
  name: string;
  side: Side;
  initiative: number | null;
  hp?: number; hpMax?: number; tempHp?: number; ac?: number;
  conditions: ConditionState[];
  resources: Record<string, number>;
  notes?: string;
  sheet?: string;             // campaign-relative path of the creature or character sheet
  hidden?: boolean;           // not yet revealed to the players (master view only matters here)
  defeated?: boolean;
}
export interface CombatState {
  active: boolean;
  round: number;              // 0 before the first turn
  turn: number;               // index into `order`
  order: string[];            // combatant ids in initiative order
  combatants: Combatant[];
  events: { at: string; text: string }[]; // short plain-language history, newest last, max 200
  vacated?: string | boolean; // set after the acting combatant was removed; nobody is up until `next`
  revision: number;
}

export type CombatOp =
  | { op: 'start' }
  | { op: 'add'; name: string; side: Side; initiative?: number | null; hp?: number; hpMax?: number; ac?: number; sheet?: string; hidden?: boolean; resources?: Record<string, number>; notes?: string }
  | { op: 'remove'; id: string }
  | { op: 'initiative'; id: string; value: number }
  | { op: 'damage'; id: string; amount: number }
  | { op: 'heal'; id: string; amount: number }
  | { op: 'condition-add'; id: string; condition: string; duration?: string; rounds?: number; note?: string }
  | { op: 'condition-remove'; id: string; condition: string }
  | { op: 'resource'; id: string; resource: string; delta?: number; value?: number }
  | { op: 'note'; id: string; text: string }
  | { op: 'reveal'; id: string }
  | { op: 'next'; id?: string }
  | { op: 'end' };

export type BoardCardKind = 'document' | 'image' | 'note';
export interface BoardCard { id: string; kind: BoardCardKind; ref?: string; text?: string; x: number; y: number; w: number; h: number; z: number; frame?: string;
  anchor?: string;            // heading anchor inside the document ref, when the card points to one section
  reason?: string;            // why the agent placed it, shown as a tooltip
  pinned?: boolean;           // the agent cannot remove it; only the master can
  by?: 'master' | 'agent';    // who placed it
}
export interface BoardFrame { id: string; title: string; x: number; y: number; w: number; h: number;
  color?: string;             // CSS colour of the frame border
}
export interface BoardArrow { id: string; from: string; to: string; label?: string } // card or frame ids
export interface Board { revision: number; cards: BoardCard[]; frames: BoardFrame[]; arrows: BoardArrow[];
  highlight?: string | null;  // id of a card or frame that is centred and marked; null or absent = none
}

// Scene bar of the live table: where the table is now. Free text is never canon.
export interface TableScene {
  place?: string;             // campaign-relative path of the place sheet
  moment?: string;            // short label of the moment, e.g. "arrival at the gate"
  summary?: string;           // one or two plain sentences
  party?: string[];           // player-character sheet paths present
  plotRef?: string;           // campaign-relative path of the plot session or scene
  plotAnchor?: string;        // heading anchor inside plotRef
  revision: number;
}

// One change the agent or the master makes to the board or the scene. Ops are applied in order.
export type BoardOp =
  | { op: 'place'; cards: Array<{ kind: 'document' | 'image' | 'note'; ref?: string; anchor?: string; text?: string;
                                   frame?: string; near?: string; pinned?: boolean; reason?: string }> } // near: card id, or "@N" = the N-th card of the same op
  | { op: 'frame'; title: string; color?: string; cards?: string[]; after?: string[]; before?: string[] }
  | { op: 'link'; links: Array<{ from: string; to: string; label?: string }> }
  | { op: 'move'; ids: string[]; frame: string | null }
  | { op: 'remove'; ids: string[] }          // pinned cards are refused unless by master
  | { op: 'highlight'; id: string | null }
  | { op: 'pin'; id: string; pinned: boolean }
  | { op: 'arrange' }
  | { op: 'clear'; keepPinned: true };

// One undo unit: the board and scene changes of one agent turn (or one master structural edit).
export interface BoardGroup { id: string; turnId?: string; by: 'agent' | 'master'; labels: string[]; targetIds: string[]; at: string; undone?: boolean }

// Battle view (server-owned, not canon, not undo): where the chips are on the battle map.
export interface BattleView {
  map?: { ref: string; cols?: number; rows?: number; plain?: string } | null;   // campaign-relative image path; grid when known; plain = same map without the grid, when that file exists (derived, never stored)
  positions: Record<string, { x: number; y: number }>;           // combatant id -> cell (or fraction 0..1 when no grid)
  revision: number;
}

/** One action of a creature as the combat agent read it from the public part of its sheet. Every value is written in the sheet; none is invented. */
export interface CardAction {
  name: string;
  timing: 'own_turn' | 'any_turn' | 'others_turns';
  cost: 'action' | 'bonus' | 'reaction' | 'legendary' | 'free' | 'movement';
  kind: 'attack' | 'save' | 'spell' | 'utility' | 'movement';
  toHit?: number;
  damage?: Array<{ dice: string; type: string }>;
  save?: { ability: string; dc: number; onSuccess?: string };
  range?: string;
  area?: string;
  recharge?: string;
  uses?: { max: number; per: string };
  /** For reactions: what triggers it. */
  trigger?: string;
  /** One short sentence in the campaign language: what happens. */
  effect: string;
}

/** The action card of one sheet, written by the combat agent; valid while the hash of the sheet's public text is unchanged. */
export interface ActionCard {
  sheet: string;
  sheetHash: string;
  actions: CardAction[];
  traits?: Array<{ name: string; text: string }>;
  at: string;
}

// Tooltip of a combatant chip, built by the game-system adapter from the sheet's public text.
export interface CombatantStats {
  lines: Array<{ label: string; value: string }>;   // e.g. AC, HP, speed
  /** Attacks and other actions. group and timing come from the adapter's action groups; groupLabel is the group's label in the campaign language. */
  actions: Array<{ name: string; text: string; group: string; groupLabel: string; timing: 'own_turn' | 'any_turn' | 'others_turns' }>;
  /** Artwork of the combatant's sheet (first image of its public part), as `/api/file?path=…`; never from the master-only block. */
  image?: string;
  /** The agent's action card of the sheet, when one is ready and still valid. */
  card?: ActionCard;
  /** 'agent' when `card` is set, 'parser' when only the deterministic `actions` are available. */
  source?: 'agent' | 'parser';
}

/** Conditions and durations of the game system, with labels in the campaign language. */
export interface CombatRules {
  conditions: { id: string; label: string }[];
  durations: { id: string; label: string }[];
  /** How the game system advances turns */
  turnOrder: "initiative" | "alternating-sides";
}

// A player character as listed for the initiative popup (name and sheet only, no stats).
export interface LivePlayer { name: string; ref: string }

export interface LiveSnapshot {
  session: LiveSession | null;           // null when no live session is open
  log: LogEntry[];
  combat: CombatState | null;
  board: Board;
  scene?: TableScene | null;             // null when no scene is set; optional so older snapshots still type-check
  battle?: BattleView | null;            // null when no battle is shown
  history?: BoardGroup[];                // undo groups, newest last, max 50
  revision: string;                      // changes whenever anything above changes
}

export interface PlotNode { id: string; kind: 'session' | 'scene'; title: string; path: string; session?: string; status?: string }
export interface PlotEdge { from: string; to: string; kind: 'depends' | 'order' } // 'depends' = declared depends_on; 'order' = only file order
/** A node of the plot flowchart: its id is the Mermaid node id, its path the sheet it opens. Never a body. */
export interface PlotFlowNode { id: string; path: string; title: string; kind: 'session' | 'scene'; status?: 'played' | 'ready' | 'waiting' }
/** GET /api/plot: the Mermaid source of the plot flowchart (with status classes), its clickable nodes, `missing` when there is no file. */
export interface PlotResponse { mermaid: string; nodes: PlotFlowNode[]; missing: boolean }
/** One sheet of the plot in navigator order (sessions, each followed by its scenes). Never a body. */
export interface PlotSheet { path: string; title: string; kind: 'session' | 'scene'; session?: string }
export interface PlotSheetsResponse { sheets: PlotSheet[] }

// SSE additions: { event: 'live'; data: { revision: string } } means "refetch GET /api/live".

// ---------------------------------------------------------------------------
// Music (phase 3). Tracks come from the `### Musica` / `### Music` sub-section
// of place and scene sheets (master-only block). Playback is in the browser.
// ---------------------------------------------------------------------------

export type MusicProvider = 'youtube' | 'soundcloud' | 'external'; // 'external' = opens in a new tab, no in-app control

export interface MusicTrack {
  id: string;                  // stable: sha1 of `${docPath}|${url}` (first 12 hex)
  title: string;
  url: string;                 // https only
  mood: string;                // the text after the dash in the sheet, may be empty
  provider: MusicProvider;
  videoId?: string;            // for youtube
  docPath: string;             // campaign-relative path of the sheet that lists it
  docTitle: string;            // title of that sheet
  preferred?: boolean;         // the sheet marks it as the preferred one
  snippet?: string;            // search with a query: the sheet passage that justifies the match (master-only text may be in it)
  matches?: string[];          // search with a query: folded words of the snippet that matched, for highlighting
}
export interface MusicResponse { enabled: boolean; tracks: MusicTrack[]; note?: string } // note: plain-language reason when the framework is too old

// Server-side playback (mpv on the server's machine). The browser only drives it.
export type MusicPhase = 'idle' | 'loading' | 'playing' | 'paused' | 'error';
export interface MusicPlayback {
  available: boolean;            // mpv and yt-dlp found on the server
  unavailableReason?: 'mpv-missing' | 'ytdlp-missing';
  phase: MusicPhase;
  trackId: string | null;        // id of the MusicTrack being played
  position: number;              // seconds
  duration: number;              // seconds, 0 when unknown
  volume: number;                // 0..100
  loop: boolean;
  error?: 'unavailable' | 'failed'; // set when phase === 'error'
}
export type MusicCommand =
  | { command: 'play'; trackId: string }
  | { command: 'pause' } | { command: 'resume' } | { command: 'stop' } | { command: 'fadeout' }
  | { command: 'seek'; value: number }
  | { command: 'volume'; value: number }
  | { command: 'loop'; value: boolean };

// ---------------------------------------------------------------------------
// Encyclopedia (phase 3, module `encyclopedia`).
// Generated by a framework skill (CLI JSON); the master screen only drives it.
// ---------------------------------------------------------------------------

export interface EncyclopediaCheck { id: string; status: 'pass' | 'fail' | 'skipped'; message: string }
export interface EncyclopediaReport {
  ok: boolean;
  entries: number;
  excluded: { path: string; reason: string }[];
  warnings: { code: string; path?: string; message: string }[];
  checks: EncyclopediaCheck[];     // the pre-publish checks; a `fail` means nothing was published/generated
  baseUrl: string;                 // link base, from campaign.yaml encyclopedia.base_url
  generatedAt: string;
  previewUrl: string | null;       // '/enc/' when a build exists
  settings?: EncyclopediaSettings; // the settings the build used, when the framework reports them
}
export type EncyclopediaKind = 'place' | 'character' | 'creature' | 'item' | 'faction' | 'event';
export interface EncyclopediaSettings { kinds: EncyclopediaKind[]; flavourText: boolean; list: 'full' | 'discovered' }
export interface EncyclopediaChangeItem { id: string; title: string }
/** What changed since the last build. Null when the module is off, never built, or not computable. */
export interface EncyclopediaChanges { added: EncyclopediaChangeItem[]; changed: EncyclopediaChangeItem[]; removed: EncyclopediaChangeItem[] }
export interface EncyclopediaStatus {
  enabled: boolean; built: boolean; report: EncyclopediaReport | null; publishing: 'not-configured';
  settings: EncyclopediaSettings | null; changes: EncyclopediaChanges | null;
}


// ---------------------------------------------------------------------------
// Projector (the second window the players see: GET/POST /api/projector).
// ---------------------------------------------------------------------------

/** Health a player can read of an enemy, from its hit points: never the numbers. */
export type ProjectedHealth = 'unhurt' | 'wounded' | 'bloodied' | 'down';
export interface ProjectedCombatant {
  id: string; name: string; side: 'pc' | 'ally' | 'enemy';
  initiative: number | null;
  current: boolean;
  /** Enemies only, when their hit points are known. */
  health?: ProjectedHealth;
  /** PCs and allies only, when known. */
  hp?: number; hpMax?: number; tempHp?: number;
  defeated?: boolean;
  /** Projectable URL of the first public image of the combatant's sheet, when there is one and it may be shown. */
  image?: string;
}
export interface ProjectedCombat {
  round: number;
  /** Initiative order, hidden combatants left out. */
  order: ProjectedCombatant[];
  /** The battle map, only when it is a public image; null otherwise. */
  map: { src: string; cols?: number; rows?: number } | null;
  /** Tokens of the visible combatants: cell (with grid) or fraction 0..1 (without). */
  positions: Record<string, { x: number; y: number }>;
}
/** What the projector window shows. Declarative: the projector can only draw these kinds. */
export type Projection =
  | { kind: 'blank' }
  | { kind: 'image'; src: string }
  /** combat is null when no fight is running: the projector shows its rest screen. */
  | { kind: 'combat'; combat: ProjectedCombat | null };
/** POST /api/projector body. */
export type ProjectRequest = { kind: 'blank' } | { kind: 'image'; src: string } | { kind: 'combat' };
/** GET /api/projector/check answer. */
export interface ProjectableResponse { projectable: boolean }
