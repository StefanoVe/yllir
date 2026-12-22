import { z } from "zod";
import { resolveReference } from "./vendor/markdown-reference.js";
import { searchImages } from "./vendor/image-search.js";
import type {
  CockpitArchive,
  CockpitBattle,
  CockpitCategories,
  CockpitKind,
  CockpitMusic,
  Detail,
  ImageAsset,
  MapAsset,
  PlotGraph,
} from "./ports.js";
import type {
  CardColor,
  CockpitAction,
  CombatNotice,
  ModuleInput,
  ModuleKind,
  ElementState,
  ModuleRef,
  NearSide,
  PlacementAlign,
  SourceRef,
} from "../../../shared/src/cockpit-types.js";
import type { CockpitStore } from "./store.js";
import type { CockpitLive } from "./live.js";
import type { CockpitBus } from "./bus.js";
import { stateView, type Resolver } from "./view.js";
import type { TrackCache } from "./resolvers.js";
import { combatantInputSchema } from "./actions.js";
import { cardKindFor } from "./doc-kind.js";
import { blockFingerprint } from "../docs/markdown.js";
import {
  MAX_FRAME_SIZE,
  freeSlot,
  overlaps,
  placeCard,
  placeNearExact,
  pushAway,
  slotOrder,
} from "./layout.js";
import { diffChanged, elementStates, filterBoard } from "./board-state.js";
import { cardInputSchema, type CardInput } from "./card-schema.js";
import { sessionOutline, type OutlineRef } from "./outline.js";
import { boardTools } from "./board-tools.js";
import type { LayoutsStore } from "./layouts-store.js";
import {
  SHEET_KINDS,
  createSheet,
  updateSheet,
  type SheetDeps,
  type SheetKind,
  type WrittenSheet,
} from "./authoring.js";

export interface ToolContext {
  sessionId: string;
  /** The conversation (chat or combat thread) whose answer runs the tool; absent for the table itself. */
  chatId?: string;
  turnId: string;
  groupId?: string;
  /** Names of the tools this turn may call; the MCP endpoint lists only these. */
  tools: readonly string[];
  onActivity(label: string): void;
  setGroupId(id: string): void;
  /** Set by mcp.ts for the sheet tools: runs fn under the table lock. */
  withTableLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  /** Set by turns.ts: whether the answer of this turn is still running. */
  isTurnRunning?: (turnId: string) => boolean;
}
export interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
}
export interface CockpitTool {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  handler(args: unknown, context: ToolContext): Promise<ToolResult>;
}
export interface CockpitToolsDeps {
  store: CockpitStore;
  archive: Pick<CockpitArchive, "docs" | "search">;
  maps: () => MapAsset[];
  /** Every image of the archive (server/images.ts); none when omitted. */
  images?: () => ImageAsset[];
  tracks: TrackCache;
  getPlotGraph(): PlotGraph;
  resolve: Resolver;
  bus: CockpitBus;
  music: Pick<CockpitMusic, "request" | "search">;
  /** Categories of the campaign: folders, kinds of documents, players' folder. */
  categories: CockpitCategories;
  /** Ledger and combat go to the framework; board, position and party to the store. */
  live: Pick<CockpitLive, "apply" | "hydrate">;
  /** Sheet writer of one cockpit session (engine save). Without it sheet_create and sheet_update fail. */
  sheets?: (sessionId: string) => SheetDeps;
  /** Battle screen of the live session. Without it the battle tools answer "not supported". */
  battle?: CockpitBattle;
  /** Named board layouts of the campaign; without it the layout save/list/restore tools fail. */
  layouts?: LayoutsStore;
}

const fieldDescriptions: Record<string, string> = {
  query: "Testo da cercare o filtro facoltativo.",
  category: "Categoria documentale facoltativa.",
  path: "Percorso relativo restituito dagli strumenti di ricerca.",
  anchor: "ID della heading che identifica la sezione, se serve.",
  kind: "Tipo di modulo, voce o partecipante richiesto.",
  trackId: "ID della traccia restituito dalla ricerca musicale.",
  text: "Testo breve da mostrare o registrare secondo il tool.",
  pinned: "Se true, mantiene fissato il modulo.",
  reason: "Motivo breve per cui la modifica serve adesso.",
  id: "ID esistente del modulo, voce o partecipante.",
  location: "Luogo attuale del gruppo.",
  moment: "Momento o fase attuale della scena.",
  summary: "Riassunto breve della scena corrente.",
  party: "Nomi dei personaggi del gruppo.",
  title: "Titolo breve e descrittivo.",
  evidence: "ID dei messaggi DM che sostengono la voce.",
  sources: "Fonti documentali pertinenti.",
  status: "Stato della voce del registro.",
  addEvidence: "Nuovi ID di messaggi DM da aggiungere.",
  addSources: "Nuove fonti da aggiungere.",
  participants: "Partecipanti dichiarati dal master.",
  participant: "Partecipante dichiarato dal master.",
  patch: "Campi del partecipante da aggiornare.",
  activeId: "ID del partecipante attivo, oppure null.",
  notes: "Note dello scontro dichiarate dal master.",
  name: "Nome del partecipante allo scontro.",
  initiative: "Iniziativa dichiarata dal master, oppure null.",
  resources: "Risorse numeriche dichiarate per il partecipante.",
  hp: "Punti ferita dichiarati, quando si tratta di un nemico o alleato.",
  maxHp: "Punti ferita massimi dichiarati.",
  tempHp: "Punti ferita temporanei dichiarati.",
  phase: "Fase dichiarata del partecipante.",
  conditions: "Condizioni dichiarate dal master.",
  cards:
    "Per board_place: voci delle carte da mostrare (1–40), ciascuna con kind, path ed eventualmente anchor, trackId per la musica, text per le note, e facoltativi frame, newFrame, near, side, index, x, y, w, h, pinned, color e reason. Per board_frame: ID delle carte già sulla scrivania (non ID di tracce) da inserire nel riquadro.",
  frame:
    "ID del riquadro: quello che contiene la carta (board_place, board_move: null per toglierla da ogni riquadro), oppure quello da riordinare (board_reorder) o da rinominare o ricolorare (board_frame con id). In board_place puoi indicare «@f1», «@f2»… per un riquadro creato con newFrame nella stessa chiamata.",
  newFrame:
    "Riquadro da creare insieme alla carta: title obbligatorio, color facoltativo. La carta entra nel nuovo riquadro; non usarlo insieme a frame.",
  index:
    "Posizione della carta nel riquadro, a partire da 0 (0 = prima): la carta prende quel posto e le successive scalano di uno. Richiede un riquadro; ignorato senza riquadro.",
  side:
    "Lato di near su cui collocare l'elemento: left, right, above o below. Senza near non ha effetto.",
  withCards:
    "Se true, con un riquadro toglie anche le sue carte non fissate; di default le carte restano fuori dai riquadri. Non ha effetto sulle carte o sulle frecce.",
  items:
    "Elementi da posizionare in una sola chiamata (1–30): ciascuno con id e almeno una tra x, y, w, h.",
  x: "Coordinata x della scrivania, a sinistra del modulo.",
  y: "Coordinata y della scrivania, in alto del modulo.",
  w: "Larghezza in pixel della scrivania, maggiore di zero.",
  h: "Altezza in pixel della scrivania, maggiore di zero.",
  links:
    "Collegamenti da aggiungere in una sola chiamata (1–30): ciascuno con from, to ed eventuale label.",
  after:
    "ID di carte o riquadri che precedono il riquadro: una freccia va da ciascuno al riquadro.",
  before:
    "ID di carte o riquadri che seguono il riquadro: una freccia va dal riquadro a ciascuno.",
  near: "ID di una carta o di un riquadro vicino cui collocare l'elemento. In board_place puoi indicare «@1» per una carta o «@f1» per un riquadro creato nella stessa chiamata.",
  color:
    "Colore facoltativo: red, amber, green, blue o violet. In board_frame, con id, null toglie il colore del riquadro.",
  ids: "ID di carte o riquadri su cui agire: da rimuovere con board_remove, oppure, con board_reorder, le carte del riquadro nell'ordine desiderato.",
  replace: "Se true, svuota prima la scrivania; le carte fissate restano.",
  from: "ID della carta o del riquadro di partenza.",
  to: "ID della carta o del riquadro di arrivo.",
  label: "Etichetta breve della freccia.",
  condition: "Id della condizione, dalla riga CONDITIONS del digest.",
  duration: "Id della durata, dalla riga DURATIONS del digest, facoltativo.",
  rounds: "Numero di round, solo con durata rounds.",
  remove: "Se true, toglie la condizione invece di aggiungerla.",
  quote:
    "Testo breve (fino a 200 caratteri) di un paragrafo, voce di elenco, riga di tabella o citazione sotto anchor: la carta mostra solo quel blocco.",
  compact:
    "Se true, panoramica breve: solo id, tipo, titolo e provenienza delle carte, riquadri con le loro carte e sovrapposizioni.",
};
function describeInputFields<S extends z.ZodObject<z.ZodRawShape>>(
  schema: S,
): S;
function describeInputFields(schema: z.ZodType): z.ZodType;
function describeInputFields(schema: z.ZodType): z.ZodType {
  if (!(schema instanceof z.ZodObject)) return schema;
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [
      key,
      (field instanceof z.ZodObject
        ? describeInputFields(field)
        : field
      ).describe(
        fieldDescriptions[key] ||
          `Valore ${key} richiesto da questo strumento.`,
      ),
    ]),
  );
  return schema.extend(shape);
}

const MAX_DOC_CHARS = 24000;
/** Which category kinds each document module kind accepts (a session of a player is a plot document too). */
const ACCEPTED_KINDS: Partial<Record<ModuleKind, CockpitKind[]>> = {
  npc: ["npc"],
  pc: ["pc", "session"],
  enemy: ["enemy"],
  item: ["item"],
  location: ["location"],
  lore: ["lore"],
  plot: ["plot", "session"],
};
export const COCKPIT_TOOL_NAMES = [
  "search_docs",
  "read_doc",
  "plot_neighbors",
  "list_maps",
  "find_images",
  "search_music",
  "session_outline",
  "board_stage",
  "board_place",
  "sheet_create",
  "sheet_update",
  "board_remove",
  "board_highlight",
  "board_pin",
  "board_frame",
  "board_link",
  "board_arrange",
  "board_layout",
  "board_offset",
  "board_align",
  "board_distribute",
  "board_undo",
  "board_layout_save",
  "board_layout_list",
  "board_layout_restore",
  "board_move",
  "board_reorder",
  "board_position",
  "get_board",
  "scene_set",
  "ledger_note",
  "ledger_update",
  "ledger_remove",
  "combat_start",
  "combat_add",
  "combat_update",
  "combat_remove",
  "combat_turn",
  "combat_notes",
  "combat_end",
  "combat_condition",
  "find_battle_map",
  "battle_map_set",
  "battle_move",
  "combat_card_set",
  "music_play",
  "music_stop",
  "open_source",
] as const;
/** Tools of the combat thread: the combat, the battle screen, reading sheets and the session log. */
export const COMBAT_TOOL_NAMES = [
  "search_docs", "read_doc", "ledger_note",
  "combat_start", "combat_add", "combat_update", "combat_remove",
  "combat_turn", "combat_notes", "combat_end", "combat_condition",
  "find_battle_map", "battle_map_set", "battle_move",
] as const satisfies readonly (typeof COCKPIT_TOOL_NAMES)[number][];
const COMBAT_ONLY = new Set<string>([
  "combat_add", "combat_update", "combat_remove",
  "combat_turn", "combat_notes", "combat_end", "combat_condition",
  "find_battle_map", "battle_map_set", "battle_move", "combat_card_set",
]);
/** Tools of the card interpreter: only publishing the card. */
export const CARD_TOOL_NAMES = ["combat_card_set"] as const satisfies readonly (typeof COCKPIT_TOOL_NAMES)[number][];
/** Tools of the table agent: everything except the combat and the battle screen. */
export const TABLE_TOOL_NAMES = COCKPIT_TOOL_NAMES.filter((name) => !COMBAT_ONLY.has(name));
export const tool = (
  name: string,
  description: string,
  inputSchema: z.ZodType,
  fn: (args: Record<string, unknown>, context: ToolContext) => Promise<unknown>,
  activity: (args: Record<string, unknown>) => string,
): CockpitTool => ({
  name,
  description,
  inputSchema: describeInputFields(inputSchema),
  async handler(raw, context) {
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) {
      context.onActivity(`Tool · ${name}`);
      return error(
        `Input non valido: ${parsed.error.issues[0]?.message || "parametri errati"}`,
      );
    }
    const args = parsed.data as Record<string, unknown>;
    context.onActivity(activity(args));
    try {
      return success(await fn(args, context));
    } catch (e) {
      return error(e instanceof Error ? e.message : String(e));
    }
  },
});
const success = (value: unknown): ToolResult => ({
  content: [
    {
      type: "text",
      text: typeof value === "string" ? value : JSON.stringify(value),
    },
  ],
});
const error = (message: string): ToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});
function checkedPath(
  deps: Pick<CockpitToolsDeps, "categories">,
  value: string,
) {
  if (
    value.startsWith("/") ||
    value.includes("\\") ||
    value.split("/").some((part) => !part || part === "." || part === "..") ||
    deps.categories.kindOf(value) === "other"
  )
    throw new Error("Percorso fuori dalle cartelle consentite");
  return value;
}
const normalized = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("it")
    .replace(/[^a-z0-9]/g, "");
function findAnchor(doc: Detail, requested: string) {
  const exact = doc.headings.find((heading) => heading.id === requested);
  if (exact) return exact.id;
  const key = normalized(requested);
  const matches = doc.headings.filter(
    (heading) => normalized(heading.id) === key,
  );
  if (matches.length === 1) return matches[0]!.id;
  if (matches.length > 1)
    throw new Error(
      `Ancora ambigua. Heading disponibili: ${doc.headings.map((h) => `${h.title} (#${h.id})`).join(", ")}`,
    );
  throw new Error(
    `Ancora non trovata. Heading disponibili: ${doc.headings.map((h) => `${h.title} (#${h.id})`).join(", ") || "nessuna"}`,
  );
}
function readSection(doc: Detail, anchor?: string) {
  if (!anchor) return doc.raw;
  const heading = doc.headings.find((item) => item.id === anchor);
  if (!heading) throw new Error("Ancora non trovata");
  const lines = doc.raw.split("\n");
  const level = (lines[heading.line - 1] || "").match(/^#+/)?.[0].length || 6;
  let end = lines.length;
  for (const next of doc.headings) {
    if (next.line <= heading.line) continue;
    const nextLevel =
      (lines[next.line - 1] || "").match(/^#+/)?.[0].length || 6;
    if (nextLevel <= level) {
      end = next.line - 1;
      break;
    }
  }
  return lines.slice(heading.line - 1, end).join("\n");
}
function sourceExists(
  deps: Pick<CockpitToolsDeps, "archive" | "categories">,
  source: SourceRef,
) {
  checkedPath(deps, source.path);
  const doc = deps.archive.docs.get(source.path);
  if (!doc) throw new Error(`Documento non trovato: ${source.path}`);
  return source.anchor
    ? { ...source, anchor: findAnchor(doc, source.anchor) }
    : source;
}
function verifyCombatSources(
  deps: CockpitToolsDeps,
  action: CockpitAction,
): CockpitAction {
  const source = (value: SourceRef | undefined) =>
    value ? sourceExists(deps, value) : undefined;
  if (action.type === "combat.start")
    return {
      ...action,
      participants: action.participants.map((participant) => ({
        ...participant,
        ...(participant.source ? { source: source(participant.source) } : {}),
      })),
    };
  if (action.type === "combat.add")
    return {
      ...action,
      participant: {
        ...action.participant,
        ...(action.participant.source
          ? { source: source(action.participant.source) }
          : {}),
      },
    };
  if (action.type === "combat.update" && action.patch.source)
    return {
      ...action,
      patch: { ...action.patch, source: source(action.patch.source) },
    };
  return action;
}
export function apply(
  deps: CockpitToolsDeps,
  action: CockpitAction,
  context: ToolContext,
) {
  return deps.live
    .apply(context.sessionId, action, {
      origin: "agent",
      turnId: context.turnId,
      ...(context.groupId ? { groupId: context.groupId } : {}),
      ...(context.chatId ? { chatId: context.chatId } : {}),
    })
    .then((result) => {
      context.setGroupId(result.group.id);
      const summary = result.group.actions.at(-1);
      return {
        id: summary?.targetId || result.group.id,
        title: summary?.label || "Azione applicata",
      };
    });
}

/** The answer of a board write: the final state of what the call touched, and what failed. */
export interface WriteResult {
  changed: (ElementState & { source?: string })[];
  failed: { id: string; error: string }[];
  skipped?: { id: string; reason: string }[];
  note?: string;
}

/** What a board write reports: the ids it named, its per-item answers, and what failed or was skipped. */
interface WriteRun {
  named: string[];
  items?: unknown[];
  failed?: { id: string; error: string }[];
  skipped?: { id: string; reason: string }[];
  note?: string;
}

/**
 * Runs a board write and answers with the final state of every card and frame it
 * touched: the ids it named, plus any element whose geometry, frame or slot changed.
 * Errors thrown by `run` propagate unchanged.
 */
export async function withResult(
  deps: CockpitToolsDeps,
  context: ToolContext,
  run: () => Promise<WriteRun>,
): Promise<WriteResult & { items?: unknown[] }> {
  const before = (await deps.store.get(context.sessionId)).state.board;
  const { named, items, failed, skipped, note } = await run();
  const after = (await deps.store.get(context.sessionId)).state.board;
  const ids = diffChanged(before, after, named);
  const cardsById = new Map(after.modules.map((m) => [m.id, m]));
  const changed = elementStates(after, ids, (m) => deps.resolve(m).title).map((state) => {
    if (state.type !== "card") return state;
    return { ...state, source: sourceOf(cardsById.get(state.id)!.ref) };
  });
  return {
    changed,
    failed: failed ?? [],
    ...(skipped?.length ? { skipped } : {}),
    ...(note ? { note } : {}),
    ...(items ? { items } : {}),
  };
}

/** Per-item answers that carry an error, as failed entries; the id is the item's id, or else the requested one. */
function failuresIn(
  answers: unknown[],
  requested: (index: number) => string,
): { id: string; error: string }[] {
  return answers.flatMap((answer, index) => {
    const item = answer as { id?: string; error?: string };
    return item.error !== undefined ? [{ id: item.id ?? requested(index), error: item.error }] : [];
  });
}

/** Ids of the per-item answers that succeeded. */
function okIdsIn(answers: unknown[]): string[] {
  return answers.flatMap((answer) => {
    const item = answer as { id?: string; error?: string };
    return item.error === undefined && item.id !== undefined ? [item.id] : [];
  });
}

/** Finds a combatant of the fight by id, or else by name (case and spaces ignored). */
function findParticipant<T extends { id: string; name: string }>(participants: T[], wanted: string): T {
  const folded = (value: string) => value.toLocaleLowerCase("it").trim();
  const byId = participants.filter((p) => p.id === wanted);
  const byName = participants.filter((p) => folded(p.name) === folded(wanted));
  const matches = byId.length ? byId : byName;
  if (matches.length === 0) throw new Error("Partecipante non trovato nello scontro");
  if (matches.length > 1) throw new Error("Più partecipanti hanno questo nome: indica l'id");
  return matches[0]!;
}

/** The automatic notices of the fight as they are now, oldest first. */
async function combatNotices(deps: CockpitToolsDeps, sessionId: string): Promise<CombatNotice[]> {
  const session = await deps.live.hydrate(await deps.store.get(sessionId));
  return session.state.combat?.notices ?? [];
}

const sameNotice = (a: CombatNotice, b: CombatNotice) =>
  a.at === b.at && a.kind === b.kind && a.id === b.id && a.condition === b.condition;

/** The notices after the last one seen before the call (all of them when none was seen). */
function newNotices(before: CombatNotice[], after: CombatNotice[]): CombatNotice[] {
  const last = before.at(-1);
  if (!last) return after;
  let index = -1;
  after.forEach((notice, i) => {
    if (sameNotice(notice, last)) index = i;
  });
  // The list keeps only the last 20: when the seen one has rolled off, every notice left is new.
  return after.slice(index + 1);
}

/** Runs one combat call and adds to its result the notices it produced (`notices`). */
async function withNotices<T extends object>(
  deps: CockpitToolsDeps,
  sessionId: string,
  run: () => Promise<T>,
): Promise<T & { notices: CombatNotice[] }> {
  const before = await combatNotices(deps, sessionId);
  const value = await run();
  const after = await combatNotices(deps, sessionId);
  return { ...value, notices: newNotices(before, after) };
}

const cardColorSchema = z.enum(["red", "amber", "green", "blue", "violet"]);
const kindSchema = z.enum([
  "npc",
  "pc",
  "lore",
  "enemy",
  "item",
  "location",
  "map",
  "battlemap",
  "image",
  "music",
  "plot",
  "note",
]);
/** Exact placement options, shared by board_place items, board_frame and board_move. */
const placementOptions = {
  exact: z.boolean().optional(),
  align: z.enum(["start", "center", "end"]).optional(),
  push: z.boolean().optional(),
};
const placeItemSchema = z
  .object({
    kind: kindSchema,
    path: z.string().max(500).optional(),
    anchor: z.string().max(300).optional(),
    quote: z.string().max(200).optional(),
    trackId: z.string().max(200).optional(),
    text: z.string().max(4000).optional(),
    frame: z.string().min(1).max(200).optional(),
    newFrame: z
      .object({
        title: z.string().min(1).max(200),
        color: cardColorSchema.optional(),
      })
      .strict()
      .optional(),
    near: z.string().min(1).max(200).optional(),
    side: z.enum(["left", "right", "above", "below"]).optional(),
    ...placementOptions,
    index: z.number().int().min(0).max(300).optional(),
    x: z.number().finite().min(-1e6).max(1e6).optional(),
    y: z.number().finite().min(-1e6).max(1e6).optional(),
    w: z.number().finite().min(40).max(4000).optional(),
    h: z.number().finite().min(40).max(4000).optional(),
    pinned: z.boolean().optional(),
    color: cardColorSchema.optional(),
    reason: z.string().max(300),
  })
  .strict();
type PlaceItem = z.infer<typeof placeItemSchema>;

const linkInputSchema = z
  .object({
    from: z.string().min(1).max(200),
    to: z.string().min(1).max(200),
    label: z.string().max(200).optional(),
  })
  .strict();
type LinkInput = z.infer<typeof linkInputSchema>;
const linkAction = (link: LinkInput): CockpitAction => ({
  type: "link.add",
  from: String(link.from),
  to: String(link.to),
  ...(link.label ? { label: String(link.label) } : {}),
});

const errorText = (value: unknown) =>
  value instanceof Error ? value.message : String(value);
/** True for the 404 errors of the actions («Carta o riquadro non trovato», «Elemento non trovato»…). */
const isNotFound = (value: unknown) => errorText(value).includes("non trovato");
/** Appended to board_place errors: cards already on the board are moved, not re-placed. */
const MOVE_HINT =
  " Per spostare o raggruppare carte già sulla plancia usa board_move (o board_frame con cards) con i loro id.";
/** Short, readable reference of where a card comes from. */
/** Position and opening of a block, as the master and the agent see it: ¶2 «first 60 characters». */
function blockLabel(block: { n: number; text: string }): string {
  return `¶${block.n} «${Array.from(block.text).slice(0, 60).join("")}»`;
}
function sourceOf(ref: ModuleRef): string {
  if (ref.type === "doc") {
    const place = ref.anchor ? `${ref.path}#${ref.anchor}` : ref.path;
    return ref.block ? `${place} ${blockLabel(ref.block)}` : place;
  }
  if (ref.type === "track") return ref.trackId;
  if (ref.type === "asset" || ref.type === "image") return ref.path;
  return "nota";
}
/**
 * Records every tool call of a turn in the session folder (`tools.jsonl`). A logging
 * failure never changes the result of the call.
 */
function withToolLog(deps: CockpitToolsDeps, item: CockpitTool): CockpitTool {
  return {
    ...item,
    async handler(raw, context) {
      const result = await item.handler(raw, context);
      const text = result.content.map((part) => part.text).join("\n");
      const args = JSON.stringify(raw) ?? "";
      await deps.store
        .appendToolLog(context.sessionId, {
          at: new Date().toISOString(),
          turnId: context.turnId,
          tool: item.name,
          ok: !result.isError,
          ...(result.isError ? { error: text.slice(0, 500) } : {}),
          args: args.slice(0, 500),
        })
        .catch(() => {});
      return result;
    },
  };
}
/** JSON replacer that drops empty arrays, to keep outlines compact. */
const withoutEmptyArrays = (_key: string, value: unknown) =>
  Array.isArray(value) && value.length === 0 ? undefined : value;

/** Builds the reference of a card from a document, keeping the anchor only when present. */
function docRef(source: SourceRef): Extract<ModuleRef, { type: "doc" }> {
  return {
    type: "doc",
    path: source.path,
    ...(source.anchor ? { anchor: source.anchor } : {}),
  };
}

/**
 * A placement item whose reference does not fit its kind. Its message says what the
 * kind wants, so the hint to move cards already on the board does not apply to it.
 */
class PlaceFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlaceFormatError";
  }
}

/** Names of the reference fields that the item sets, in the order of the schema. */
function setFieldsOf(item: PlaceItem, fields: (keyof PlaceItem)[]): string {
  return fields
    .filter((field) => item[field] !== undefined)
    .join(", ");
}

/**
 * The block of a document under a heading that a quote points to: the first one whose text
 * holds the quote, or that the quote holds when the quote is the longer one.
 */
function blockOfQuote(
  deps: CockpitToolsDeps,
  path: string,
  anchor: string,
  quote: string,
): { n: number; text: string } {
  const blocks = (deps.archive.docs.get(path)?.blocks ?? []).filter(
    (block) => block.anchor === anchor,
  );
  const wanted = blockFingerprint(quote);
  const match =
    wanted === ""
      ? undefined
      : blocks.find(
          (block) =>
            block.text !== "" &&
            (block.text.includes(wanted) ||
              (wanted.length > block.text.length && wanted.includes(block.text))),
        );
  if (!match) {
    const listed = blocks
      .slice(0, 20)
      .map((block) => blockLabel(block))
      .join(", ");
    throw new PlaceFormatError(
      `Nessun blocco di ${anchor ? `${path}#${anchor}` : path} contiene «${quote}».${listed ? ` Blocchi disponibili: ${listed}.` : " La sezione non ha blocchi."}`,
    );
  }
  return { n: match.n, text: match.text };
}

/** Resolves a card for a placement item, validating its reference against its kind. */
function refOf(
  deps: CockpitToolsDeps,
  kind: ModuleKind,
  item: PlaceItem,
): ModuleRef {
  const accepted = ACCEPTED_KINDS[kind];
  if (accepted) {
    const extra = setFieldsOf(item, ["trackId", "text"]);
    if (extra)
      throw new PlaceFormatError(
        `Il tipo ${kind} vuole path (e facoltativamente anchor): togli ${extra}.`,
      );
    if (!item.path) throw new Error("Il modulo richiede path");
    const path = item.path;
    if (!accepted.includes(deps.categories.kindOf(path)))
      throw new PlaceFormatError(
        `Il tipo ${kind} richiede un documento di tipo ${accepted.join(" o ")}: per ${path} usa il tipo corrispondente alla sua cartella.`,
      );
    const source = sourceOrFormatError(deps, {
      path,
      ...(item.anchor ? { anchor: item.anchor } : {}),
    });
    if (item.quote === undefined) return docRef(source);
    return {
      ...docRef(source),
      block: blockOfQuote(deps, path, item.anchor ?? "", item.quote),
    };
  }
  if (kind === "map" || kind === "battlemap") {
    const extra = setFieldsOf(item, ["anchor", "quote", "trackId", "text"]);
    if (extra)
      throw new PlaceFormatError(
        `Il tipo ${kind} vuole solo path (il percorso restituito da find_images): togli ${extra}.`,
      );
    if (!item.path) throw new Error("Il modulo mappa richiede path");
    const asset = deps.maps().find((map) => map.path === item.path);
    if (asset) {
      const wanted = asset.category === "Battlemap" ? "battlemap" : "map";
      if (kind !== wanted)
        throw new PlaceFormatError(
          `${asset.path} è della categoria ${asset.category}: per questa immagine il tipo deve essere ${wanted}, non ${kind}.`,
        );
      return { type: "asset", path: asset.path };
    }
    // Any other archive image (portrait, illustration, item card) is an asset too.
    const images = imagesOf(deps);
    if (images.some((image) => image.path === item.path))
      return { type: "asset", path: item.path };
    throw new PlaceFormatError(unavailableImage(item.path, images));
  }
  if (kind === "music") {
    const extra = setFieldsOf(item, ["path", "anchor", "quote", "text"]);
    if (extra)
      throw new PlaceFormatError(
        `Una carta musica vuole solo trackId (l'ID restituito da search_music): togli ${extra}.`,
      );
    if (!item.trackId) throw new Error("Il modulo musica richiede trackId");
    const title = deps.tracks.get(item.trackId)?.title;
    return {
      type: "track",
      trackId: item.trackId,
      ...(title ? { title } : {}),
    };
  }
  const extra = setFieldsOf(item, ["path", "anchor", "quote", "trackId"]);
  if (extra)
    throw new PlaceFormatError(`Una nota vuole solo text: togli ${extra}.`);
  if (typeof item.text !== "string")
    throw new Error("Il modulo nota richiede text");
  return { type: "note", text: item.text };
}

/** sourceExists whose "not found" error is a reference error of the item. */
function sourceOrFormatError(
  deps: CockpitToolsDeps,
  value: SourceRef,
): SourceRef {
  try {
    return sourceExists(deps, value);
  } catch (e) {
    throw new PlaceFormatError(errorText(e));
  }
}

/** Archive images known to the cockpit. */
const imagesOf = (deps: CockpitToolsDeps): ImageAsset[] =>
  deps.images?.() ?? [];

/**
 * Error for an archive path that is not an image, with up to three images
 * whose names resemble it.
 */
function unavailableImage(value: string, images: ImageAsset[]) {
  const name = (value.split("/").at(-1) ?? value).replace(/\.[^.]+$/, "");
  const close = searchImages(images, name)
    .slice(0, 3)
    .map((image) => image.path);
  return `Immagine o mappa non disponibile nell'archivio: ${value}${close.length ? `. Forse: ${close.join(", ")}` : ""}`;
}

function moduleInputOf(deps: CockpitToolsDeps, item: PlaceItem): ModuleInput {
  // The board stores archive images as asset cards of kind map: the reducer
  // pairs the image kind with session uploads only.
  const requested = (item.kind === "image" ? "map" : item.kind) as ModuleKind;
  const ref = refOf(deps, requested, item);
  return {
    // The same kind the master's own cards get: the kind follows the reference.
    kind: cardKindFor(requested, ref, deps),
    ref,
    reason: item.reason,
    ...(item.frame ? { frameId: item.frame } : {}),
    ...(item.near ? { near: item.near } : {}),
    ...(item.side ? { side: item.side } : {}),
    ...(item.exact !== undefined ? { exact: item.exact } : {}),
    ...(item.align !== undefined ? { align: item.align } : {}),
    ...(item.push !== undefined ? { push: item.push } : {}),
    ...(item.index !== undefined ? { index: item.index } : {}),
    ...(item.x !== undefined ? { x: item.x } : {}),
    ...(item.y !== undefined ? { y: item.y } : {}),
    ...(item.w !== undefined ? { w: item.w } : {}),
    ...(item.h !== undefined ? { h: item.h } : {}),
    ...(item.pinned !== undefined ? { pinned: item.pinned } : {}),
    ...(item.color ? { color: item.color } : {}),
  };
}

// ─────────────────────────── Session staging ───────────────────────────

interface StagedFrame {
  id: string;
  title: string;
  cards: number;
}
/** A card the staging wants on the board; `key` identifies it across the whole call. */
interface StageCard {
  key: string;
  label: string;
  kind: ModuleKind;
  ref: ModuleRef;
  reason: string;
}
interface StageResult {
  frames: StagedFrame[];
  cards: number;
  links: number;
  skipped: string[];
}

function docCard(
  kind: ModuleKind,
  source: SourceRef,
  reason: string,
): StageCard {
  const label = source.anchor ? `${source.path}#${source.anchor}` : source.path;
  return {
    key: `${kind}|${source.path}|${source.anchor ?? ""}`,
    label,
    kind,
    ref: docRef(source),
    reason,
  };
}

function refCard(ref: OutlineRef, reason: string): StageCard {
  return docCard(ref.kind, { path: ref.path, anchor: ref.anchor }, reason);
}

/** An archive image that is not a MapAsset, as a map card. */
function imageCard(image: ImageAsset, reason: string): StageCard {
  return {
    key: `map|${image.path}|`,
    label: image.path,
    kind: "map",
    ref: { type: "asset", path: image.path },
    reason,
  };
}

/** A map card, when the asset is known to the archive; session uploads are not staged. */
function assetCard(
  maps: Map<string, MapAsset>,
  path: string,
  reason: string,
): StageCard | undefined {
  const map = maps.get(path);
  if (!map) return undefined;
  const kind: ModuleKind = map.category === "Battlemap" ? "battlemap" : "map";
  return {
    key: `${kind}|${path}|`,
    label: path,
    kind,
    ref: { type: "asset", path },
    reason,
  };
}

async function openFrame(
  deps: CockpitToolsDeps,
  context: ToolContext,
  title: string,
  result: StageResult,
): Promise<StagedFrame | null> {
  try {
    const { id } = await apply(
      deps,
      { type: "frame.add", frame: { title } },
      context,
    );
    const frame: StagedFrame = { id, title, cards: 0 };
    result.frames.push(frame);
    return frame;
  } catch (e) {
    result.skipped.push(`Riquadro ${title}: ${errorText(e)}`);
    return null;
  }
}

/**
 * Stages the cards of one frame. The frame is created lazily on the first card
 * not yet placed, and removed again when none of its cards could be placed.
 */
async function stageGroup(
  deps: CockpitToolsDeps,
  context: ToolContext,
  result: StageResult,
  placed: Set<string>,
  title: string,
  cards: (StageCard | undefined)[],
): Promise<StagedFrame | undefined> {
  let frame: StagedFrame | null | undefined;
  for (const card of cards) {
    if (!card || placed.has(card.key)) continue;
    if (frame === undefined)
      frame = await openFrame(deps, context, title, result);
    if (!frame) break;
    try {
      await apply(
        deps,
        {
          type: "module.show",
          module: {
            kind: card.kind,
            ref: card.ref,
            reason: card.reason,
            frameId: frame.id,
          },
        },
        context,
      );
      placed.add(card.key);
      frame.cards++;
      result.cards++;
    } catch (e) {
      result.skipped.push(`${card.label}: ${errorText(e)}`);
    }
  }
  if (!frame) return undefined;
  if (frame.cards > 0) return frame;
  result.frames = result.frames.filter((item) => item !== frame);
  try {
    await apply(
      deps,
      { type: "frame.remove", id: frame.id, withCards: false },
      context,
    );
  } catch (e) {
    result.skipped.push(`Riquadro ${title}: ${errorText(e)}`);
  }
  return undefined;
}

/**
 * Stages a whole session on the board: one frame per scene, context and loose
 * maps in their own frames, arrows for the branches, then automatic layout.
 * Every change goes through `apply`, so the call is one undo group.
 */
/** What a board_place call has created so far: cards (or their errors) and frames, in order. */
interface PlaceBatch {
  cards: ({ id: string; title?: string; frameId?: string } | { error: string })[];
  frames: string[];
}
/**
 * «@N» in a batch points at the N-th (1-based) card placed earlier in the same call, «@fN»
 * at the N-th frame created with newFrame. Any other value is an id and passes unchanged.
 */
function resolveBatchRef(
  near: string | undefined,
  batch: PlaceBatch,
): string | undefined {
  const frame = near?.match(/^@f(\d+)$/);
  if (frame) return resolveFrameRef(near, batch);
  const match = near?.match(/^@(\d+)$/);
  if (!match) return near;
  const target = batch.cards[Number(match[1]) - 1];
  if (!target || !("id" in target))
    throw new Error(
      `${near} non indica una carta già messa in questa chiamata`,
    );
  return target.id;
}
/** «@fN» in a batch points at the N-th frame created with newFrame earlier in the same call. */
function resolveFrameRef(
  frame: string | undefined,
  batch: PlaceBatch,
): string | undefined {
  const match = frame?.match(/^@f(\d+)$/);
  if (!match) return frame;
  const id = batch.frames[Number(match[1]) - 1];
  if (!id)
    throw new Error(
      `${frame} non indica un riquadro creato con newFrame in questa chiamata`,
    );
  return id;
}

async function stageSession(
  deps: CockpitToolsDeps,
  context: ToolContext,
  path: string,
  replace: boolean,
): Promise<StageResult> {
  const outline = sessionOutline(deps.archive.docs, deps.maps(), path, deps.categories);
  const maps = new Map(deps.maps().map((map) => [map.path, map]));
  // Images that the document itself shows, which are not MapAssets; item cards stay out.
  const images = imagesOf(deps).filter(
    (image) => image.kind !== "card" && !maps.has(image.path),
  );
  const showing = (docPath: string, reason: string) =>
    images
      .filter((image) => image.docs.some((doc) => doc.path === docPath))
      .map((image) => imageCard(image, reason));
  const result: StageResult = { frames: [], cards: 0, links: 0, skipped: [] };
  const placed = new Set<string>();
  if (replace) await apply(deps, { type: "board.clear" }, context);
  const sceneFrames: (StagedFrame | undefined)[] = [];
  for (const [index, scene] of outline.scenes.entries()) {
    sceneFrames.push(
      await stageGroup(
        deps,
        context,
        result,
        placed,
        `${index + 1} · ${scene.title}`,
        [
          docCard(
            "plot",
            { path: scene.path, anchor: scene.anchor },
            `Scena ${index + 1}`,
          ),
          ...scene.sections.map((section) =>
            docCard(
              "plot",
              { path: scene.path, anchor: section.anchor },
              "Sezione",
            ),
          ),
          ...scene.refs.map((ref) => refCard(ref, "Collegato alla scena")),
          ...scene.assets.map((asset) =>
            assetCard(maps, asset.path, "Mappa della scena"),
          ),
          ...showing(scene.path, "Immagine della scena"),
        ],
      ),
    );
  }
  await stageGroup(
    deps,
    context,
    result,
    placed,
    "Contesto",
    outline.context.map((ref) => refCard(ref, "Contesto della sessione")),
  );
  await stageGroup(deps, context, result, placed, "Mappe", [
    ...outline.looseAssets.map((asset) =>
      assetCard(maps, asset.path, "Mappa della sessione"),
    ),
    ...showing(path, "Immagine della sessione"),
  ]);
  for (const edge of outline.edges) {
    const from = sceneFrames[edge.from];
    const to = sceneFrames[edge.to];
    if (!from || !to) continue;
    try {
      await apply(
        deps,
        {
          type: "link.add",
          from: from.id,
          to: to.id,
          ...(edge.label ? { label: edge.label } : {}),
        },
        context,
      );
      result.links++;
    } catch (e) {
      result.skipped.push(
        `Collegamento ${from.title} → ${to.title}: ${errorText(e)}`,
      );
    }
  }
  await apply(deps, { type: "board.arrange" }, context);
  const first = sceneFrames.find(Boolean);
  if (first)
    await apply(deps, { type: "module.highlight", id: first.id }, context);
  return result;
}

export function createCockpitTools(deps: CockpitToolsDeps): CockpitTool[] {
  const tools: CockpitTool[] = [];
  tools.push(...boardTools(deps, { tool, apply, withResult, layouts: deps.layouts }));
  tools.push(
    tool(
      "search_docs",
      "Cerca nomi o temi nelle fonti ammesse quando devi identificare qualcosa citato dal master. Restituisce fino a 12 risultati con percorso, titolo, categoria, area, ancora ed estratto. I risultati con similarTo sono solo simili alla query (probabile refuso) e vengono dopo quelli esatti; didYouMean, quando presente, è la query corretta che il master probabilmente intendeva, da cercare di nuovo (in quel caso la risposta è un oggetto con hits e didYouMean).",
      z
        .object({
          query: z.string().min(1).max(500),
          category: z.string().max(50).optional(),
        })
        .strict(),
      async (args) => {
        const result = deps.archive.search(
          String(args.query),
          String(args.category || ""),
          "",
          0,
        );
        const hits = result.hits
          .filter((hit) =>
            deps.categories.kindOf(hit.path) !== "other",
          )
          .slice(0, 12);
        if (result.didYouMean === undefined) return hits;
        return { hits, didYouMean: result.didYouMean };
      },
      (args) => `Cerca · ${args.query}`,
    ),
  );
  tools.push(
    tool(
      "read_doc",
      "Usalo dopo la ricerca per verificare una fonte o leggere una sezione precisa. Restituisce testo Markdown e l’elenco delle heading disponibili, con avviso se il testo è stato troncato.",
      z
        .object({
          path: z.string().min(1).max(500),
          anchor: z.string().max(300).optional(),
        })
        .strict(),
      async (args) => {
        const file = checkedPath(deps, String(args.path));
        const doc = deps.archive.docs.get(file);
        if (!doc) throw new Error(`Documento non trovato: ${file}`);
        const anchor = args.anchor
          ? findAnchor(doc, String(args.anchor))
          : undefined;
        let body = readSection(doc, anchor);
        const truncated = body.length > MAX_DOC_CHARS;
        if (truncated)
          body =
            body.slice(0, MAX_DOC_CHARS) +
            "\n\n[Documento troncato a 24.000 caratteri.]";
        return {
          path: file,
          anchor: anchor || null,
          text: body,
          headings: doc.headings.map(({ id, title }) => ({ id, title })),
          truncated,
        };
      },
      (args) => `Legge · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "plot_neighbors",
      "Usalo per ricostruire la scena corrente e le diramazioni prima di aggiornare la posizione. Restituisce il nodo Plot, i predecessori e i successori con etichette e indicazione delle diramazioni facoltative.",
      z
        .object({
          path: z.string().min(1).max(500),
          anchor: z.string().max(300).optional(),
        })
        .strict(),
      async (args) => {
        const source = sourceExists(deps, {
          path: String(args.path),
          ...(args.anchor ? { anchor: String(args.anchor) } : {}),
        });
        const graph = deps.getPlotGraph();
        const nodes = graph.nodes;
        const node = nodes.find(
          (item) =>
            item.target?.path === source.path &&
            (!source.anchor || item.target.anchor === source.anchor),
        );
        if (!node) throw new Error("Nodo non presente nel grafo della trama");
        const neighbors = (direction: "from" | "to") =>
          graph.edges
            .filter((edge) => edge[direction] === node.id)
            .map((edge) => ({
              node: nodes.find(
                (item) =>
                  item.id === (direction === "from" ? edge.to : edge.from),
              ),
              label: edge.label,
              optional: edge.optional,
            }));
        return {
          node,
          predecessors: neighbors("to"),
          successors: neighbors("from"),
        };
      },
      (args) => `Trama · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "list_maps",
      "Usalo quando la scena richiede una mappa o battlemap da mostrare; per richieste in linguaggio naturale («la mappa della capitale…», «la pianta di Shuren») preferisci find_images. Restituisce gli asset disponibili, filtrati per nome o area se specifichi query.",
      z.object({ query: z.string().max(200).optional() }).strict(),
      async (args) => {
        const query = String(args.query || "").toLocaleLowerCase("it");
        return deps
          .maps()
          .filter(
            (map) =>
              !query ||
              `${map.title} ${map.area} ${map.category}`
                .toLocaleLowerCase("it")
                .includes(query),
          );
      },
      (args) => `Mappe · ${args.query || "tutte"}`,
    ),
  );
  tools.push(
    tool(
      "find_images",
      "Trova immagini nell'archivio (mappe, piante, vedute, battlemap, ritratti, illustrazioni, carte degli oggetti) da un nome o da una descrizione. Passa il nome del soggetto (luogo, personaggio, oggetto); se il master usa una descrizione indiretta, identifica prima il soggetto con search_docs. Restituisce i risultati divisi in players (versione per i giocatori) e master (versione riservata), ognuno in ordine di pertinenza, con percorso da passare a board_place e variante; le carte degli oggetti (kind card) sono separate in cards.",
      z
        .object({
          query: z.string().min(1).max(300),
          audience: z.enum(["master", "players"]).optional(),
        })
        .strict(),
      async (args) => {
        const query = String(args.query);
        const related = deps.archive
          .search(query, "", "", 0)
          .hits.slice(0, 8)
          .map((hit) => hit.path);
        const found = searchImages(imagesOf(deps), query, related)
          .filter((image) => !args.audience || image.audience === args.audience)
          .map((image) => ({
            path: image.path,
            title: image.title,
            kind: image.kind,
            audience: image.audience,
            ...(image.variant ? { variant: image.variant } : {}),
            docs: image.docs.map((doc) => doc.title),
          }));
        // Grouped so the model sees at once whether both versions exist.
        const pictures = found.filter((image) => image.kind !== "card");
        return {
          players: pictures
            .filter((image) => image.audience === "players")
            .slice(0, 5),
          master: pictures
            .filter((image) => image.audience === "master")
            .slice(0, 5),
          cards: found.filter((image) => image.kind === "card").slice(0, 3),
        };
      },
      (args) => `Immagini · ${args.query}`,
    ),
  );
  tools.push(
    tool(
      "search_music",
      "Usalo per trovare musica adatta alla scena; cercare non avvia la riproduzione. Restituisce fino a otto tracce utilizzabili con board_place o music_play.",
      z.object({ query: z.string().min(1).max(500) }).strict(),
      async (args) => {
        const tracks = await deps.music.search(String(args.query));
        for (const track of tracks) deps.tracks.set(track.id, track);
        return tracks.slice(0, 8);
      },
      (args) => `Musica · ${args.query}`,
    ),
  );
  tools.push(
    tool(
      "session_outline",
      "Usalo per vedere tutta una sessione o attività (un documento di Plot o la sessione di un personaggio): scene in ordine, sezioni, rami, schede collegate, mappe.",
      z.object({ path: z.string().min(1).max(500) }).strict(),
      async (args) => {
        const source = sourceExists(deps, {
          path: String(args.path),
        });
        return JSON.stringify(
          sessionOutline(deps.archive.docs, deps.maps(), source.path, deps.categories),
          withoutEmptyArrays,
        );
      },
      (args) => `Sessione · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "board_stage",
      "Prepara la scrivania con l'intera sessione: un riquadro per scena con la scena, le sue sezioni, le schede e le mappe collegate, frecce per i rami, un riquadro Contesto. replace=true svuota prima la scrivania (le carte fissate restano). Usalo quando il master chiede di inizializzare/preparare/aprire una sessione. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce).",
      z
        .object({
          path: z.string().min(1).max(500),
          replace: z.boolean().optional(),
        })
        .strict(),
      async (args, context) => {
        const source = sourceExists(deps, {
          path: String(args.path),
        });
        return withResult(deps, context, async () => {
          const result = await stageSession(deps, context, source.path, Boolean(args.replace));
          return {
            named: result.frames.map((frame) => frame.id),
            items: [result],
            skipped: result.skipped.map((reason) => ({ id: "collegamento", reason })),
          };
        });
      },
      (args) => `Prepara scrivania · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "board_place",
      "Usalo per mettere sulla scrivania ciò che entra in scena: NPC, nemici, mappe, oggetti, musica, sezioni di Plot e note. Per mappe, battlemap, ritratti, illustrazioni e carte dell'archivio usa kind map o battlemap (o image) con il path restituito da find_images. Una fonte già presente viene aggiornata, e spostata se cambia frame. Di norma le posizioni sono automatiche: frame sceglie il riquadro, index il posto in quel riquadro (0 = prima; le altre carte scalano), near la carta o il riquadro vicino, con side il lato. Con x e y (w e h facoltativi) la carta va esattamente lì. Con newFrame crea un riquadro nuovo e ci mette la carta: nella stessa chiamata il riquadro si indica come «@f1», «@f2»… in frame o near delle voci successive. Per il colore di un riquadro nuovo usa newFrame.color, e leggi il colore dei riquadri esistenti in get_board per restare coerente. Aggiungi con generosità: la scrivania è una vista d'insieme. Per carte già presenti da spostare usa board_move, per riordinare le carte di un riquadro board_reorder. In near puoi indicare «@1», «@2»… per una carta messa prima nella stessa chiamata (es. la versione per i giocatori accanto a quella del master). Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce). Con exact: true l'elemento va esattamente contro il lato di near, allineato con align (start, center, end): usalo solo quando il master chiede un lato preciso; le sovrapposizioni vengono segnalate in changed, oppure spostate con push: true.",
      z.object({ cards: z.array(placeItemSchema).min(1).max(40) }).strict(),
      async (args, context) => withResult(deps, context, async () => {
        const batch: PlaceBatch = { cards: [], frames: [] };
        const requested = args.cards as PlaceItem[];
        for (const item of requested) {
          let created: string | undefined;
          try {
            if (item.newFrame && item.frame !== undefined)
              throw new Error("Usa frame oppure newFrame, non entrambi");
            if (!item.exact && (item.align !== undefined || item.push !== undefined))
              throw new PlaceFormatError("align e push richiedono exact");
            if (item.exact && (item.near === undefined || item.side === undefined))
              throw new PlaceFormatError("exact richiede near e side");
            const near = resolveBatchRef(item.near, batch);
            let frame = resolveFrameRef(item.frame, batch);
            if (item.newFrame) {
              const made = await apply(
                deps,
                {
                  type: "frame.add",
                  frame: {
                    title: item.newFrame.title,
                    ...(item.newFrame.color ? { color: item.newFrame.color } : {}),
                  },
                },
                context,
              );
              created = made.id;
              batch.frames.push(made.id);
              frame = made.id;
            }
            const input = moduleInputOf(deps, { ...item, frame, near });
            let shown: { id: string; title: string };
            try {
              shown = await apply(
                deps,
                { type: "module.show", module: input },
                context,
              );
            } catch (e) {
              // A frame made only for this card does not stay behind empty.
              if (created) {
                batch.frames.pop();
                await apply(
                  deps,
                  { type: "frame.remove", id: created, withCards: false },
                  context,
                ).catch(() => {});
              }
              throw e;
            }
            batch.cards.push(created ? { ...shown, frameId: created } : shown);
          } catch (e) {
            // A reference that does not fit its kind names the fields to drop: the move hint would only mislead.
            batch.cards.push({
              error:
                errorText(e) + (e instanceof PlaceFormatError ? "" : MOVE_HINT),
            });
          }
        }
        return {
          named: [...okIdsIn(batch.cards), ...batch.frames],
          items: batch.cards,
          failed: failuresIn(batch.cards, (index) => {
            const item = requested[index]!;
            return String(item.path ?? item.trackId ?? item.kind);
          }),
        };
      }),
      (args) => `Pone ${(args.cards as unknown[]).length} carte`,
    ),
  );
  const sheetSummary = (sheet: WrittenSheet) => ({
    path: sheet.path,
    title: sheet.title,
  });
  const sheetsOf = (sessionId: string): SheetDeps => {
    if (!deps.sheets)
      throw new Error(
        "Scrittura delle schede non disponibile in questo server",
      );
    return deps.sheets(sessionId);
  };
  const sheetFolders = SHEET_KINDS.map(
    (kind) => `${kind} → ${deps.categories.folderFor(kind) ?? "nessuna"}/`,
  ).join(", ");
  tools.push(
    tool(
      "sheet_create",
      "Crea al volo una scheda nuova nell'archivio (NPC, creatura, oggetto o luogo improvvisato al tavolo) e la mostra sulla scrivania. Usalo solo dopo aver verificato con search_docs che il soggetto non abbia già una scheda. kind: " + sheetFolders + ". area: cartella dell'area esistente (es. «Alos», «Grafreitur», per World il percorso a cascata «Austur/Alos»); un'area sbagliata restituisce l'elenco di quelle disponibili. markdown: il corpo senza il titolo #, con sezioni ##; non scrivere link: il salvataggio collega da solo ogni menzione delle schede esistenti. La scheda è salvata come ogni altra modifica della campagna: compare in «cosa è cambiato» e si può annullare da lì. Correggila con sheet_update. Restituisce percorso, id della carta e titolo.",
      z
        .object({
          kind: z.enum(["npc", "enemy", "item", "location"]),
          area: z.string().max(200).optional(),
          title: z.string().min(1).max(120),
          markdown: z.string().min(1).max(20000),
          show: z.boolean().optional(),
          frame: z.string().min(1).max(200).optional(),
          near: z.string().min(1).max(200).optional(),
          color: cardColorSchema.optional(),
          reason: z.string().max(300),
        })
        .strict(),
      async (args, context) => {
        const kind = args.kind as SheetKind;
        const sheet = await createSheet(sheetsOf(context.sessionId), {
          kind,
          ...(args.area ? { area: String(args.area) } : {}),
          title: String(args.title),
          body: String(args.markdown),
        });
        if (args.show === false) return sheetSummary(sheet);
        // The board step is a table write: it waits for the table lock, not the sheet save.
        const showCard = () =>
          apply(
            deps,
            {
              type: "module.show",
              module: {
                kind,
                ref: { type: "doc", path: sheet.path },
                reason: String(args.reason),
                ...(args.frame ? { frameId: String(args.frame) } : {}),
                ...(args.near ? { near: String(args.near) } : {}),
                ...(args.color ? { color: args.color as CardColor } : {}),
              },
            },
            context,
          );
        const card = context.withTableLock
          ? await context.withTableLock(showCard)
          : await showCard();
        return { id: card.id, ...sheetSummary(sheet) };
      },
      (args) => `Nuova scheda · ${args.title}`,
    ),
  );
  tools.push(
    tool(
      "sheet_update",
      "Riscrive il corpo di una scheda creata in questa sessione dal cockpit, per esempio quando il master aggiunge o corregge dettagli. Passa il testo completo aggiornato, senza titolo # e senza link. Le schede scritte a mano restano in sola lettura. La carta sulla scrivania si aggiorna da sola.",
      z
        .object({
          path: z.string().min(1).max(500),
          markdown: z.string().min(1).max(20000),
        })
        .strict(),
      async (args, context) => {
        const sheet = await updateSheet(sheetsOf(context.sessionId), {
          path: checkedPath(deps, String(args.path)),
          body: String(args.markdown),
        });
        // No action changed the state: push the board again so cards show the new text.
        const session = await deps.live.hydrate(
          await deps.store.get(context.sessionId),
        );
        deps.bus.publish(session.id, {
          type: "state",
          revision: session.revision,
          state: stateView(session.state, deps.resolve, session.id),
          history: session.history,
        });
        return sheetSummary(sheet);
      },
      (args) => `Aggiorna scheda · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "board_remove",
      "Usalo per togliere dalla scrivania ciò che è chiaramente superato: carte, riquadri o frecce (gli id delle frecce sono in get_board). Un id di riquadro toglie il riquadro e lascia le sue carte fuori dai riquadri; con withCards: true toglie anche le sue carte non fissate, da usare solo se il master lo chiede o se la scena è finita. Non rimuovere le carte fissate se il master non lo chiede. Restituisce il riepilogo per ogni id, oppure l'errore.",
      z
        .object({
          ids: z.array(z.string().min(1).max(200)).min(1).max(40),
          withCards: z.boolean().optional(),
        })
        .strict(),
      async (args, context) => {
        const { state } = await deps.store.get(context.sessionId);
        const frameIds = new Set(state.board.frames.map((frame) => frame.id));
        const linkIds = new Set(state.board.links.map((link) => link.id));
        const results: unknown[] = [];
        for (const id of args.ids as string[]) {
          if (args.withCards === true && !frameIds.has(id)) {
            results.push({
              id,
              error: "withCards vale solo per i riquadri: l'id non è un riquadro",
            });
            continue;
          }
          const action: CockpitAction = frameIds.has(id)
            ? {
                type: "frame.remove",
                id,
                withCards: args.withCards === true,
              }
            : linkIds.has(id)
              ? { type: "link.remove", id }
              : { type: "module.remove", id };
          try {
            results.push(await apply(deps, action, context));
          } catch (e) {
            results.push({ error: errorText(e) });
          }
        }
        return results;
      },
      (args) => `Rimuove ${(args.ids as unknown[]).length} elementi`,
    ),
  );
  tools.push(
    tool(
      "board_highlight",
      "Evidenzia la carta o il riquadro che serve adesso: il canvas ci si centra. Passa null per togliere l'evidenza. Restituisce il riepilogo dell'azione.",
      z.object({ id: z.string().min(1).max(200).nullable() }).strict(),
      (args, context) =>
        apply(
          deps,
          { type: "module.highlight", id: args.id as string | null },
          context,
        ),
      () => "Evidenzia",
    ),
  );
  tools.push(
    tool(
      "board_pin",
      "Usalo per proteggere un modulo importante dalla potatura automatica o renderlo rimovibile. Restituisce il riepilogo dell’azione.",
      z
        .object({ id: z.string().min(1).max(200), pinned: z.boolean() })
        .strict(),
      (args, context) =>
        apply(
          deps,
          {
            type: "module.pin",
            id: String(args.id),
            pinned: Boolean(args.pinned),
          },
          context,
        ),
      (args) => (args.pinned ? "Fissa modulo" : "Sblocca modulo"),
    ),
  );
  tools.push(
    tool(
      "board_frame",
      "Usalo per creare un riquadro che raggruppa carte, per esempio una scena o un luogo, oppure, con id, per rinominare o ricolorare un riquadro esistente (title e/o color; il titolo è obbligatorio solo per creare). Con color: null, con id, il riquadro torna senza colore. Creando: con near e side lo mette su un lato di una carta o di un riquadro; con x, y, w e h lo posiziona esattamente; con cards ci mette subito le carte indicate, che devono essere ID di carte già sulla scrivania (non ID di tracce musicali: per quelle usa board_place); con after e before collega il riquadro in sequenza: after sono le carte o i riquadri che lo precedono, before quelli che lo seguono; «il gruppo X tra A e B» si fa in una sola chiamata. Con id cards, after e before funzionano allo stesso modo. Per spostare un riquadro esistente usa board_position. Nulla viene riordinato automaticamente: le carte restano accanto a ciò a cui si riferiscono o nel loro riquadro. Se un riquadro appare affollato usa board_reorder per l'ordine delle carte o board_arrange con frame. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce). Con exact: true l'elemento va esattamente contro il lato di near, allineato con align (start, center, end): usalo solo quando il master chiede un lato preciso; le sovrapposizioni vengono segnalate in changed, oppure spostate con push: true.",
      z
        .object({
          id: z.string().min(1).max(200).optional(),
          title: z.string().min(1).max(200).optional(),
          color: cardColorSchema.nullable().optional(),
          near: z.string().min(1).max(200).optional(),
          side: z.enum(["left", "right", "above", "below"]).optional(),
          ...placementOptions,
          x: z.number().finite().min(-1e6).max(1e6).optional(),
          y: z.number().finite().min(-1e6).max(1e6).optional(),
          w: z.number().finite().min(40).max(MAX_FRAME_SIZE).optional(),
          h: z.number().finite().min(40).max(MAX_FRAME_SIZE).optional(),
          cards: z.array(z.string().min(1).max(200)).max(40).optional(),
          after: z.array(z.string().min(1).max(200)).max(40).optional(),
          before: z.array(z.string().min(1).max(200)).max(40).optional(),
        })
        .strict(),
      async (args, context) => withResult(deps, context, async () => {
        let frameId: string;
        if (args.id !== undefined) {
          const creationOnly = ["near", "side", "exact", "align", "push", "x", "y", "w", "h"].filter(
            (key) => args[key] !== undefined,
          );
          if (creationOnly.length)
            throw new Error(
              `${creationOnly.join(", ")} valgono solo alla creazione: per spostare un riquadro esistente usa board_position`,
            );
          frameId = String(args.id);
          const patch: { title?: string; color?: CardColor | null } = {};
          if (args.title !== undefined) patch.title = String(args.title);
          if (args.color !== undefined)
            patch.color = args.color as CardColor | null;
          if (Object.keys(patch).length)
            await apply(
              deps,
              { type: "frame.update", id: frameId, patch },
              context,
            );
        } else {
          if (args.title === undefined)
            throw new Error("Serve title per creare un riquadro");
          if (args.side !== undefined && args.near === undefined)
            throw new Error("side richiede near");
          const frame = await apply(
            deps,
            {
              type: "frame.add",
              frame: {
                title: String(args.title),
                ...(args.color ? { color: args.color as CardColor } : {}),
                ...(args.near ? { near: String(args.near) } : {}),
                ...(args.side ? { side: args.side as NearSide } : {}),
                ...(args.exact !== undefined ? { exact: args.exact as boolean } : {}),
                ...(args.align !== undefined ? { align: args.align as PlacementAlign } : {}),
                ...(args.push !== undefined ? { push: args.push as boolean } : {}),
                ...(args.x !== undefined ? { x: Number(args.x) } : {}),
                ...(args.y !== undefined ? { y: Number(args.y) } : {}),
                ...(args.w !== undefined ? { w: Number(args.w) } : {}),
                ...(args.h !== undefined ? { h: Number(args.h) } : {}),
              },
            },
            context,
          );
          frameId = frame.id;
        }
        const frame = { id: frameId };
        const errors: string[] = [];
        const failed: { id: string; error: string }[] = [];
        const cardIds = (args.cards as string[] | undefined) ?? [];
        let cardsFailed = 0;
        for (const id of cardIds) {
          try {
            await apply(
              deps,
              { type: "module.update", id, patch: { frameId: frame.id } },
              context,
            );
          } catch (e) {
            cardsFailed += 1;
            const reason = isNotFound(e)
              ? "non è l'ID di una carta sulla scrivania. Per mettere una traccia o una nota sulla scrivania usa board_place con frame (kind music + trackId, kind note + text); gli ID delle carte sono quelli restituiti da board_place o da get_board."
              : errorText(e);
            errors.push(`${id}: ${reason}`);
            failed.push({ id, error: reason });
          }
        }
        if (args.id === undefined && cardIds.length > 0 && cardsFailed === cardIds.length) {
          // Nothing went in: the riquadro just created would stay empty, so it goes.
          await apply(
            deps,
            { type: "frame.remove", id: frame.id, withCards: false },
            context,
          ).catch(() => {});
          throw new Error(
            `Nessuna carta è entrata nel riquadro «${String(args.title)}», che non è stato creato.\n${errors.join("\n")}`,
          );
        }
        const links: CockpitAction[] = [
          ...((args.after as string[] | undefined) ?? []).map(
            (from): CockpitAction => ({
              type: "link.add",
              from,
              to: frame.id,
            }),
          ),
          ...((args.before as string[] | undefined) ?? []).map(
            (to): CockpitAction => ({
              type: "link.add",
              from: frame.id,
              to,
            }),
          ),
        ];
        for (const action of links) {
          try {
            await apply(deps, action, context);
          } catch (e) {
            const pair =
              action.type === "link.add" ? `${action.from} → ${action.to}` : "";
            errors.push(`collegamento ${pair}: ${errorText(e)}`);
            failed.push({
              id: action.type === "link.add" ? action.from : frame.id,
              error: errorText(e),
            });
          }
        }
        return {
          named: [frame.id],
          items: [
            {
              id: frame.id,
              ...(args.title !== undefined ? { title: String(args.title) } : {}),
              ...(errors.length ? { errors } : {}),
            },
          ],
          failed,
        };
      }),
      (args) =>
        args.title !== undefined
          ? `Riquadro · ${String(args.title)}`
          : "Aggiorna riquadro",
    ),
  );
  tools.push(
    tool(
      "board_link",
      "Usalo per collegare due carte o riquadri con una freccia, per esempio un ramo di Plot o un NPC e la sua scena: passa from e to, oppure links con più collegamenti in una sola chiamata (1–30). Non devi posizionare nulla: nulla viene riordinato automaticamente, e la carta collegata resta accanto a ciò a cui si riferisce. Una freccia si toglie con board_remove (gli id delle frecce sono in get_board). Restituisce il riepilogo del collegamento; con links, un esito per ciascuno.",
      z
        .object({
          from: z.string().min(1).max(200).optional(),
          to: z.string().min(1).max(200).optional(),
          label: z.string().max(200).optional(),
          links: z.array(linkInputSchema).min(1).max(30).optional(),
        })
        .strict(),
      async (args, context) => {
        const hasPair = args.from !== undefined || args.to !== undefined;
        if (args.links && hasPair)
          throw new Error("Usa o from e to, oppure links: non entrambi");
        if (args.links) {
          const results: unknown[] = [];
          for (const link of args.links as LinkInput[]) {
            try {
              results.push(await apply(deps, linkAction(link), context));
            } catch (e) {
              results.push({
                from: link.from,
                to: link.to,
                error: errorText(e),
              });
            }
          }
          return results;
        }
        if (args.from === undefined || args.to === undefined)
          throw new Error("Servono from e to, oppure links");
        return apply(deps, linkAction(args as LinkInput), context);
      },
      () => "Collega",
    ),
  );
  tools.push(
    tool(
      "board_move",
      "Sposta carte già presenti dentro un riquadro esistente (o fuori da ogni riquadro con null). Con index la carta prende quel posto nel riquadro (0 = prima) e le altre scalano: per riordinare una carta in un riquadro senza spostarla di gruppo. Con near (e side) la carta va accanto a una carta o a un riquadro; con x e y va in quelle coordinate esatte. Usa una sola tra index, near e x/y. Per spostare non serve conoscere la fonte della carta: bastano gli id dal digest o da get_board. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce). Con exact: true l'elemento va esattamente contro il lato di near, allineato con align (start, center, end): usalo solo quando il master chiede un lato preciso; le sovrapposizioni vengono segnalate in changed, oppure spostate con push: true.",
      z
        .object({
          ids: z.array(z.string().min(1).max(200)).min(1).max(40),
          frame: z.string().min(1).max(200).nullable().optional(),
          index: z.number().int().min(0).max(300).optional(),
          near: z.string().min(1).max(200).optional(),
          side: z.enum(["left", "right", "above", "below"]).optional(),
          ...placementOptions,
          x: z.number().finite().min(-1e6).max(1e6).optional(),
          y: z.number().finite().min(-1e6).max(1e6).optional(),
        })
        .strict(),
      async (args, context) => withResult(deps, context, async () => {
        const target = args.frame as string | null | undefined;
        const index = args.index as number | undefined;
        const near = args.near as string | undefined;
        const side = args.side as NearSide | undefined;
        const x = args.x as number | undefined;
        const y = args.y as number | undefined;
        const exact = args.exact as boolean | undefined;
        const align = args.align as PlacementAlign | undefined;
        const push = args.push as boolean | undefined;
        const boardNow = async () =>
          (await deps.live.hydrate(await deps.store.get(context.sessionId)))
            .state.board;
        const positioned = [index, near, x ?? y].filter(
          (value) => value !== undefined,
        );
        if (
          target === undefined &&
          index === undefined &&
          near === undefined &&
          x === undefined &&
          y === undefined
        )
          throw new Error("Serve frame, index, near oppure x o y");
        if (positioned.length > 1)
          throw new Error("Usa una sola tra index, near e x/y");
        if (side !== undefined && near === undefined)
          throw new Error("side richiede near");
        if ((align !== undefined || push !== undefined) && exact !== true)
          throw new Error("align e push richiedono exact");
        if (exact === true && (near === undefined || side === undefined))
          throw new Error("exact richiede near e side");
        if (near !== undefined && (args.ids as string[]).includes(near))
          throw new Error("near non può indicare un elemento che stai spostando");
        if (index !== undefined && target === null)
          throw new Error("index richiede un riquadro: con frame null la carta ne esce");
        const board = await boardNow();
        if (target && !board.frames.some((frame) => frame.id === target))
          throw new Error(`Riquadro non trovato: ${target}`);
        if (
          near !== undefined &&
          !board.modules.some((m) => m.id === near) &&
          !board.frames.some((f) => f.id === near)
        )
          throw new Error(`Carta o riquadro non trovato: ${near}`);
        const results: unknown[] = [];
        for (const id of args.ids as string[]) {
          try {
            const before = (await boardNow()).modules.find((m) => m.id === id);
            if (!before) throw new Error(`Carta non trovata: ${id}`);
            if (index !== undefined && target === undefined && before.frameId === undefined)
              throw new Error("index richiede una carta dentro un riquadro: indica frame");
            let last: unknown;
            if (target !== undefined)
              last = await apply(
                deps,
                {
                  type: "module.update",
                  id,
                  patch: {
                    frameId: target,
                    ...(target !== null && index !== undefined ? { index } : {}),
                  },
                },
                context,
              );
            else if (index !== undefined)
              last = await apply(
                deps,
                { type: "module.update", id, patch: { index } },
                context,
              );
            if (x !== undefined || y !== undefined || near !== undefined) {
              // Read the board again: the move above may have re-flowed the frame.
              const now = await boardNow();
              const card = now.modules.find((m) => m.id === id)!;
              const size = { w: card.w, h: card.h };
              const without = { ...now, modules: now.modules.filter((m) => m.id !== id) };
              const anchor =
                near === undefined
                  ? undefined
                  : (now.modules.find((m) => m.id === near) ??
                    now.frames.find((f) => f.id === near));
              const spot =
                exact === true && anchor !== undefined && side !== undefined
                  ? placeNearExact(anchor, size, side, align ?? "start")
                  : near !== undefined
                    ? placeCard(without, size, { near, side })
                    : { x: card.x, y: card.y };
              if (exact === true && push === true && side !== undefined) {
                // The moved card stays put; the elements it would hit go away, through board.geometry.
                const pushed = pushAway(now, { x: spot.x, y: spot.y, ...size }, side, [id]);
                const items = pushed.pushed.map((pid) => {
                  const at =
                    pushed.board.frames.find((f) => f.id === pid) ??
                    pushed.board.modules.find((m) => m.id === pid)!;
                  return { id: pid, x: Math.round(at.x), y: Math.round(at.y) };
                });
                if (items.length)
                  await apply(deps, { type: "board.geometry", items }, context);
              }
              last = await apply(
                deps,
                {
                  type: "board.position",
                  id,
                  x: x ?? spot.x,
                  y: y ?? spot.y,
                },
                context,
              );
            }
            results.push(last ?? { id, error: "Nessuna modifica richiesta" });
          } catch (e) {
            results.push({ id, error: errorText(e) });
          }
        }
        return {
          named: [
            ...okIdsIn(results),
            ...(typeof target === "string" ? [target] : []),
          ],
          items: results,
          failed: failuresIn(results, (index) => (args.ids as string[])[index]!),
        };
      }),
      () => "Sposta carte",
    ),
  );
  tools.push(
    tool(
      "board_reorder",
      "Usalo per mettere le carte di un riquadro nell'ordine che il master vuole (per esempio «prima il pg, poi il nemico»): passa frame e ids nell'ordine desiderato, con le carte del riquadro. Le carte elencate prendono i primi posti in quell'ordine; le altre seguono nel loro ordine attuale. Il riquadro si adatta alle carte. Usalo al posto di board_position quando cambia solo l'ordine. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce).",
      z
        .object({
          frame: z.string().min(1).max(200),
          ids: z.array(z.string().min(1).max(200)).min(1).max(40),
        })
        .strict(),
      (args, context) =>
        withResult(deps, context, async () => ({
          named: [String(args.frame)],
          items: [
            await apply(
              deps,
              {
                type: "frame.reorder",
                frameId: String(args.frame),
                ids: args.ids as string[],
              },
              context,
            ),
          ],
        })),
      (args) => `Ordina ${(args.ids as unknown[]).length} carte`,
    ),
  );
  tools.push(
    tool(
      "board_arrange",
      "Riordina la scrivania. Senza frame riordina l'intera scrivania: usalo SOLO quando il master chiede esplicitamente di riordinare tutto (per esempio «riordina»). Con frame riordina solo le carte di quel riquadro: il riquadro viene ridimensionato per contenerle, il resto non cambia e il riquadro si sposta solo se collide con altro. Usalo con frame dopo aver aggiunto più carte a un riquadro che appare affollato. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce).",
      z
        .object({
          frame: z.string().min(1).max(200).optional(),
        })
        .strict(),
      async (args, context) => {
        if (args.frame !== undefined) {
          const frameId = String(args.frame);
          const { state } = await deps.store.get(context.sessionId);
          if (!state.board.frames.some((frame) => frame.id === frameId))
            throw new Error(`Riquadro non trovato: ${frameId}`);
          return withResult(deps, context, async () => ({
            named: [frameId],
            items: [await apply(deps, { type: "board.arrange", frameId }, context)],
          }));
        }
        return withResult(deps, context, async () => ({
          named: [],
          items: [await apply(deps, { type: "board.arrange" }, context)],
        }));
      },
      (args) =>
        args.frame !== undefined ? "Riordina riquadro" : "Riordina scrivania",
    ),
  );
  tools.push(
    tool(
      "board_position",
      "Posiziona o ridimensiona carte o riquadri a coordinate esatte della scrivania, per esempio per mettere un riquadro accanto a un altro o per allargare una carta. Passa items (1–30), ciascuno con id e almeno una tra x, y, w, h. Le coordinate si leggono in get_board (x, y, w, h di ogni carta e riquadro). Spostare un riquadro sposta anche le sue carte; le dimensioni vengono limitate in modo che un riquadro contenga ancora le sue carte. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, e items (il riepilogo per voce).",
      z
        .object({
          items: z
            .array(
              z
                .object({
                  id: z.string().min(1).max(200),
                  x: z.number().finite().optional(),
                  y: z.number().finite().optional(),
                  w: z.number().positive().finite().max(MAX_FRAME_SIZE).optional(),
                  h: z.number().positive().finite().max(MAX_FRAME_SIZE).optional(),
                })
                .strict()
                .refine(
                  (item) =>
                    item.x !== undefined ||
                    item.y !== undefined ||
                    item.w !== undefined ||
                    item.h !== undefined,
                  "Ogni elemento richiede almeno una tra x, y, w, h",
                ),
            )
            .min(1)
            .max(30),
        })
        .strict(),
      async (args, context) => withResult(deps, context, async () => {
        const results: unknown[] = [];
        for (const item of args.items as {
          id: string;
          x?: number;
          y?: number;
          w?: number;
          h?: number;
        }[]) {
          const { id, x, y, w, h } = item;
          try {
            results.push(
              await apply(
                deps,
                {
                  type: "board.position",
                  id,
                  ...(x !== undefined ? { x } : {}),
                  ...(y !== undefined ? { y } : {}),
                  ...(w !== undefined ? { w } : {}),
                  ...(h !== undefined ? { h } : {}),
                },
                context,
              ),
            );
          } catch (e) {
            results.push({ id, error: errorText(e) });
          }
        }
        return {
          named: okIdsIn(results),
          items: results,
          failed: failuresIn(results, () => ""),
        };
      }),
      () => "Posiziona",
    ),
  );
  tools.push(
    tool(
      "get_board",
      "Usalo prima di posizionare o riordinare carte, per leggere il layout reale: per ogni riquadro il colore, le carte in ordine di posto (cardIds) e il primo posto libero (free); in cima, le coppie di elementi che si sovrappongono (overlaps). Di solito il digest basta; usalo dopo molte modifiche nello stesso turno per controllare lo stato aggiornato, o per trovare id e provenienza (source: percorso, mappa, trackId o nota) di una carta. Restituisce posizione, gruppo, carte e riquadri (con x, y, w, h sulla scrivania e il colore), collegamenti, evidenza, registro e combattimento. Con compact: true restituisce solo una panoramica breve, con gli id, il tipo, il titolo e la provenienza delle carte, i riquadri con le loro carte e le sovrapposizioni: senza coordinate, gruppo, collegamenti, registro e combattimento. Con frames, ids, kind o area (combinabili) restituisce solo gli elementi corrispondenti, con x, y, w, h, riquadro, posto (slot) e sovrapposizioni: usalo per leggere un riquadro prima di disporlo con precisione.",
      z
        .object({
          compact: z.boolean().optional(),
          frames: z.array(z.string().min(1).max(200)).max(60).optional(),
          ids: z.array(z.string().min(1).max(200)).max(300).optional(),
          kind: z.array(kindSchema).max(20).optional(),
          area: z
            .object({
              x: z.number().finite(),
              y: z.number().finite(),
              w: z.number().finite(),
              h: z.number().finite(),
            })
            .strict()
            .optional(),
        })
        .strict(),
      async (args, context) => {
        const { state } = await deps.live.hydrate(
          await deps.store.get(context.sessionId),
        );
        const board = state.board;
        const filtered =
          args.frames !== undefined ||
          args.ids !== undefined ||
          args.kind !== undefined ||
          args.area !== undefined;
        if (filtered) {
          const filter = {
            ...(args.frames !== undefined ? { frames: args.frames as string[] } : {}),
            ...(args.ids !== undefined ? { ids: args.ids as string[] } : {}),
            ...(args.kind !== undefined ? { kind: args.kind as ModuleKind[] } : {}),
            ...(args.area !== undefined ? { area: args.area as { x: number; y: number; w: number; h: number } } : {}),
          };
          const { cardIds, frameIds, unknown } = filterBoard(board, filter);
          const total = cardIds.length + frameIds.length;
          if (total > 120)
            return {
              cards: [],
              frames: [],
              note: `${total} elementi corrispondono al filtro: troppi per una risposta, restringi il filtro (frames, ids, kind o area)`,
            };
          if (total === 0)
            return {
              cards: [],
              frames: [],
              note: "nessun elemento corrisponde al filtro",
              ...(unknown.length ? { unknown } : {}),
            };
          const matched = new Set([...cardIds, ...frameIds]);
          const sourceById = new Map(board.modules.map((m) => [m.id, sourceOf(m.ref)]));
          const cards = elementStates(board, cardIds, (m) => deps.resolve(m).title).map(
            (card) => ({ ...card, source: sourceById.get(card.id) ?? "" }),
          );
          return {
            cards,
            frames: elementStates(board, frameIds, (m) => deps.resolve(m).title),
            overlaps: overlaps(board).filter(([a, b]) => matched.has(a) || matched.has(b)),
            ...(unknown.length ? { unknown } : {}),
          };
        }
        const cardIdsOf = (frameId: string) => slotOrder(board, frameId);
        if (args.compact === true)
          return {
            cards: board.modules.map((module) => ({
              id: module.id,
              kind: module.kind,
              title: deps.resolve(module).title,
              source: sourceOf(module.ref),
              ...(module.frameId ? { frameId: module.frameId } : {}),
            })),
            frames: board.frames.map((frame) => ({
              id: frame.id,
              title: frame.title,
              cardIds: cardIdsOf(frame.id),
            })),
            overlaps: overlaps(board),
          };
        return {
          position: state.position,
          party: state.party,
          cards: board.modules.map((module) => ({
            id: module.id,
            kind: module.kind,
            title: deps.resolve(module).title,
            source: sourceOf(module.ref),
            x: module.x,
            y: module.y,
            w: module.w,
            h: module.h,
            ...(module.frameId ? { frameId: module.frameId } : {}),
            ...(module.pinned ? { pinned: true } : {}),
            ...(module.color ? { color: module.color } : {}),
          })),
          frames: board.frames.map((frame) => ({
            id: frame.id,
            title: frame.title,
            x: frame.x,
            y: frame.y,
            w: frame.w,
            h: frame.h,
            ...(frame.color ? { color: frame.color } : {}),
            cardIds: slotOrder(board, frame.id),
            free: freeSlot(board, frame.id),
          })),
          overlaps: overlaps(board),
          links: board.links.map((link) => ({
            id: link.id,
            from: link.from,
            to: link.to,
            ...(link.label ? { label: link.label } : {}),
          })),
          highlightId: board.highlightId,
          ledger: state.ledger,
          combat: state.combat,
        };
      },
      () => "Scrivania",
    ),
  );
  tools.push(
    tool(
      "scene_set",
      "Usalo quando il gruppo cambia luogo, momento o sezione di Plot; path#anchor identifica la sezione di Plot corrente. Puoi aggiornare anche il gruppo dei personaggi. Restituisce posizione e gruppo aggiornati in forma compatta.",
      z
        .object({
          path: z.string().max(500).optional(),
          anchor: z.string().max(300).optional(),
          location: z.string().max(200).optional(),
          moment: z.string().max(200).optional(),
          summary: z.string().max(4000).optional(),
          party: z.array(z.string().max(200)).max(100).optional(),
        })
        .strict(),
      async (args, context) => {
        if (args.anchor && !args.path)
          throw new Error("Un'ancora richiede il percorso della fonte");
        const actions: CockpitAction[] = [];
        if (args.path) {
          const source = sourceExists(deps, {
            path: String(args.path),
            ...(args.anchor ? { anchor: String(args.anchor) } : {}),
          });
          actions.push({ type: "position.set", patch: { source } });
        }
        const patch = {
          ...(args.location !== undefined
            ? { location: String(args.location) }
            : {}),
          ...(args.moment !== undefined ? { moment: String(args.moment) } : {}),
          ...(args.summary !== undefined
            ? { summary: String(args.summary) }
            : {}),
        };
        if (Object.keys(patch).length)
          actions.push({ type: "position.set", patch });
        if (args.party)
          actions.push({ type: "party.set", names: args.party as string[] });
        if (!actions.length)
          throw new Error("Nessun cambiamento di scena specificato");
        const result = await deps.store.apply(context.sessionId, actions, {
          origin: "agent",
          turnId: context.turnId,
          ...(context.groupId ? { groupId: context.groupId } : {}),
          ...(context.chatId ? { chatId: context.chatId } : {}),
        });
        context.setGroupId(result.group.id);
        const summary = result.group.actions.at(-1);
        return {
          id: summary?.targetId || result.group.id,
          title: summary?.label || "Scena aggiornata",
        };
      },
      () => "Scena",
    ),
  );
  tools.push(
    tool(
      "ledger_note",
      "Usalo solo per un resoconto dichiarato dal master: fact = accaduto al tavolo, decision = deciso dai giocatori, intention = vogliono o progettano, open = questione irrisolta. evidence contiene gli id dei messaggi DM indicati nel digest come NUOVO MESSAGGIO DM (<id>); se esiste già una voce sul tema, usa ledger_update con addEvidence. Restituisce id e titolo della voce.",
      z
        .object({
          kind: z.enum(["fact", "decision", "intention", "open"]),
          title: z.string().min(1).max(200),
          text: z.string().max(4000),
          evidence: z.array(z.string().min(1).max(200)).min(1).max(50),
          sources: z
            .array(
              z
                .object({
                  path: z.string().min(1).max(500),
                  anchor: z.string().max(300).optional(),
                })
                .strict(),
            )
            .max(50)
            .optional(),
        })
        .strict(),
      (args, context) => {
        const entry = args as Extract<
          CockpitAction,
          { type: "ledger.add" }
        >["entry"];
        entry.sources = entry.sources?.map((source) =>
          sourceExists(deps, source),
        );
        return apply(deps, { type: "ledger.add", entry }, context);
      },
      (args) => `Registra · ${args.title}`,
    ),
  );
  tools.push(
    tool(
      "ledger_update",
      "Usalo per unire nuovi frammenti, correggere una voce, risolverla con status resolved o scartarla con dropped. Le prove e le fonti aggiunte vengono deduplicate. Restituisce id e titolo della voce aggiornata.",
      z
        .object({
          id: z.string().min(1).max(200),
          kind: z.enum(["fact", "decision", "intention", "open"]).optional(),
          status: z.enum(["active", "resolved", "dropped"]).optional(),
          title: z.string().min(1).max(200).optional(),
          text: z.string().max(4000).optional(),
          addEvidence: z.array(z.string().min(1).max(200)).max(50).optional(),
          addSources: z
            .array(
              z
                .object({
                  path: z.string().min(1).max(500),
                  anchor: z.string().max(300).optional(),
                })
                .strict(),
            )
            .max(50)
            .optional(),
        })
        .strict(),
      (args, context) => {
        const { id, ...patch } = args;
        const typedPatch = patch as Extract<
          CockpitAction,
          { type: "ledger.update" }
        >["patch"];
        typedPatch.addSources = typedPatch.addSources?.map((source) =>
          sourceExists(deps, source),
        );
        return apply(
          deps,
          { type: "ledger.update", id: String(id), patch: typedPatch },
          context,
        );
      },
      (args) => `Aggiorna · ${args.id}`,
    ),
  );
  tools.push(
    tool(
      "ledger_remove",
      "Usalo per eliminare una voce errata o non più pertinente dal registro. Restituisce il riepilogo dell’azione.",
      z.object({ id: z.string().min(1).max(200) }).strict(),
      (args, context) =>
        apply(deps, { type: "ledger.remove", id: String(args.id) }, context),
      () => "Rimuove voce",
    ),
  );

  const combatant = describeInputFields(combatantInputSchema);
  const combatTools: [
    string,
    string,
    z.ZodType,
    (args: Record<string, unknown>) => CockpitAction,
    string,
  ][] = [
    [
      "combat_start",
      "Usalo quando il master dichiara l’inizio dello scontro e fornisce partecipanti e iniziative. Per le creature indica come source il percorso della loro scheda; non tirare dadi né inventare l’iniziativa (lascia null se il master non la dà); per i PG registra solo nome e iniziativa. Restituisce il riepilogo dello scontro avviato.",
      z
        .object({
          title: z.string().min(1).max(200),
          participants: z.array(combatant).max(100),
        })
        .strict(),
      (a) => ({
        type: "combat.start",
        title: String(a.title),
        participants: a.participants as Extract<
          CockpitAction,
          { type: "combat.start" }
        >["participants"],
      }),
      "Avvia combattimento",
    ],
    [
      "combat_add",
      "Usalo quando il master aggiunge un partecipante allo scontro. Non tirare dadi; per i PG registra solo nome e iniziativa. Restituisce il riepilogo del partecipante aggiunto.",
      z.object({ participant: combatant }).strict(),
      (a) => ({
        type: "combat.add",
        participant: a.participant as Extract<
          CockpitAction,
          { type: "combat.add" }
        >["participant"],
      }),
      "Aggiunge combattente",
    ],
    [
      "combat_update",
      "Usalo per correggere dati dichiarati dal master su un partecipante. Non inventare valori o tattiche; per i PG mantieni solo nome e iniziativa. Restituisce il riepilogo del partecipante aggiornato.",
      z
        .object({
          id: z.string().min(1).max(200),
          patch: combatant.partial().strict(),
        })
        .strict(),
      (a) => ({
        type: "combat.update",
        id: String(a.id),
        patch: a.patch as Extract<
          CockpitAction,
          { type: "combat.update" }
        >["patch"],
      }),
      "Aggiorna combattente",
    ],
    [
      "combat_remove",
      "Usalo quando il master dichiara che un partecipante esce dal tracciamento. Non dedurre esiti o tirare dadi. Restituisce il riepilogo dell’azione.",
      z.object({ id: z.string().min(1).max(200) }).strict(),
      (a) => ({ type: "combat.remove", id: String(a.id) }),
      "Rimuove combattente",
    ],
    [
      "combat_turn",
      "Usalo solo su ordine esplicito del master. Con activeId null il turno passa come dicono le regole del sistema di gioco (il caso normale); dai un id solo quando il master dice chi agisce e il gioco lascia scegliere la parte. Non impostare mai il round: lo conta il sistema di gioco. Se il gioco rifiuta, spiega al master il motivo con parole semplici. Restituisce il riepilogo del turno.",
      z
        .object({
          activeId: z.string().max(200).nullable(),
        })
        .strict(),
      (a) => ({
        type: "combat.turn",
        activeId: a.activeId as string | null,
      }),
      "Turno combattimento",
    ],
    [
      "combat_notes",
      "Usalo per annotare o correggere informazioni sullo scontro dichiarate dal master. Per i PG registra solo nome e iniziativa; niente dadi o tattiche. Restituisce il riepilogo dell’azione.",
      z.object({ notes: z.string().max(4000) }).strict(),
      (a) => ({ type: "combat.notes", notes: String(a.notes) }),
      "Note combattimento",
    ],
    [
      "combat_end",
      "Usalo solo quando il master dichiara concluso lo scontro. Non dedurre la conclusione dagli eventi. Restituisce il riepilogo dell’azione.",
      z.object({}).strict(),
      () => ({ type: "combat.end" }),
      "Fine combattimento",
    ],
  ];
  for (const [name, description, schema, action, label] of combatTools)
    tools.push(
      tool(
        name,
        description,
        schema,
        (args, context) =>
          withNotices(deps, context.sessionId, () =>
            apply(deps, verifyCombatSources(deps, action(args)), context),
          ),
        () => label,
      ),
    );
  tools.push(
    tool(
      "combat_condition",
      "Aggiunge o toglie una condizione a un nemico o alleato dello scontro, solo su dichiarazione del master. condition e duration sono id delle righe CONDIZIONI e DURATE del digest (mai l'etichetta); rounds solo con duration rounds. Restituisce lo stato aggiornato del combattente e gli avvisi automatici.",
      z
        .object({
          participant: z.string().min(1).max(200),
          condition: z.string().min(1).max(80),
          remove: z.boolean().optional(),
          duration: z.string().min(1).max(40).optional(),
          rounds: z.number().int().min(1).max(1000).optional(),
        })
        .strict(),
      (args, context) =>
        withNotices(deps, context.sessionId, async () => {
          const session = await deps.live.hydrate(await deps.store.get(context.sessionId));
          const combat = session.state.combat;
          if (!combat) throw new Error("Nessun combattimento attivo");
          const target = findParticipant(combat.participants, String(args.participant));
          const applied = await apply(
            deps,
            {
              type: "combat.condition",
              id: target.id,
              condition: String(args.condition),
              ...(args.remove === true ? { remove: true } : {}),
              ...(args.duration !== undefined ? { duration: String(args.duration) } : {}),
              ...(args.rounds !== undefined ? { rounds: Number(args.rounds) } : {}),
            },
            context,
          );
          const after = await deps.live.hydrate(await deps.store.get(context.sessionId));
          const participant = after.state.combat?.participants.find((p) => p.id === target.id);
          return { ...applied, participant };
        }),
      (args) => `Condizione · ${args.participant}`,
    ),
  );
  tools.push(
    tool(
      "music_play",
      "Usalo esclusivamente se il master chiede esplicitamente di avviare la musica; una ricerca o un suggerimento non autorizzano la riproduzione. Restituisce l’esito della richiesta al bridge musicale.",
      z.object({ trackId: z.string().min(1).max(200) }).strict(),
      async (args) => {
        const trackId = String(args.trackId);
        if (!deps.tracks.has(trackId)) {
          const matches = await deps.music.search(trackId);
          for (const track of matches) deps.tracks.set(track.id, track);
        }
        return deps.music.request({ command: "play", trackId });
      },
      () => "Avvia musica",
    ),
  );
  tools.push(
    tool(
      "music_stop",
      "Usalo esclusivamente se il master chiede esplicitamente di fermare la musica. Restituisce l’esito della richiesta al bridge musicale.",
      z.object({}).strict(),
      () => deps.music.request({ command: "stop" }),
      () => "Ferma musica",
    ),
  );
  tools.push(
    tool(
      "open_source",
      "Usalo solo su richiesta esplicita del master per aprire una fonte nel lettore. Restituisce conferma dell’evento di apertura.",
      z
        .object({
          path: z.string().min(1).max(500),
          anchor: z.string().max(300).optional(),
        })
        .strict(),
      async (args, context) => {
        const source = sourceExists(deps, {
          path: String(args.path),
          ...(args.anchor ? { anchor: String(args.anchor) } : {}),
        });
        deps.bus.publish(context.sessionId, { type: "open", source });
        return { source };
      },
      (args) => `Apre · ${String(args.path).split("/").at(-1)}`,
    ),
  );
  tools.push(
    tool(
      "find_battle_map",
      "Cerca le battlemap della campagna, filtrate per luogo (titolo o percorso della scheda che le contiene). Usalo quando inizia uno scontro, con il luogo della scena. Restituisce ref, scheda, titolo e, se noti, colonne e righe della griglia. Senza luogo restituisce tutte le battlemap della campagna: usalo quando il luogo non è noto e scegli tu la più adatta.",
      z.object({ place: z.string().max(200).optional() }).strict(),
      async (args) => {
        if (!deps.battle) throw new Error("La schermata di battaglia non è disponibile.");
        return deps.battle.find(args.place ? String(args.place) : undefined);
      },
      (args) => `Battlemap · ${args.place || "tutte"}`,
    ),
  );
  tools.push(
    tool(
      "battle_map_set",
      "Mostra una battlemap sulla schermata di battaglia della sessione in corso. ref: il ref restituito da find_battle_map. cols e rows: le dimensioni della griglia, se find_battle_map le ha restituite.",
      z
        .object({
          ref: z.string().min(1).max(500),
          cols: z.number().int().min(1).max(200).optional(),
          rows: z.number().int().min(1).max(200).optional(),
        })
        .strict(),
      async (args) => {
        if (!deps.battle) throw new Error("La schermata di battaglia non è disponibile.");
        const view = await deps.battle.setMap({
          ref: String(args.ref),
          ...(args.cols !== undefined ? { cols: Number(args.cols) } : {}),
          ...(args.rows !== undefined ? { rows: Number(args.rows) } : {}),
        });
        return { map: view.map };
      },
      () => "Mappa di battaglia",
    ),
  );
  tools.push(
    tool(
      "battle_move",
      "Sposta la pedina di un combattente sulla schermata di battaglia. Usalo solo quando il master dice dove si trova. participant: l'id o il nome del combattente dello scontro in corso. x e y: la cella della griglia (da 0, origine in alto a sinistra).",
      z
        .object({
          participant: z.string().min(1).max(200),
          x: z.number().finite(),
          y: z.number().finite(),
        })
        .strict(),
      async (args, context) => {
        if (!deps.battle) throw new Error("La schermata di battaglia non è disponibile.");
        const session = await deps.live.hydrate(await deps.store.get(context.sessionId));
        const combat = session.state.combat;
        if (!combat) throw new Error("Nessun combattimento attivo");
        const target = findParticipant(combat.participants, String(args.participant));
        const view = await deps.battle.move(target.id, Number(args.x), Number(args.y));
        return { id: target.id, positions: view.positions[target.id] };
      },
      (args) => `Pedina · ${args.participant}`,
    ),
  );
  tools.push(
    tool(
      "combat_card_set",
      "Pubblica sulla plancia del combattimento la scheda azioni interpretata di una creatura. sheet: il percorso della scheda esattamente come ricevuto. actions: ogni azione, azione bonus, reazione e azione leggendaria della scheda, con i numeri scritti nella scheda (tiro per colpire, danni, CD, gittata) e un effetto in una frase. traits: i tratti che contano in combattimento. Chiamalo una sola volta.",
      cardInputSchema.extend({ sheet: z.string().min(1).max(500) }),
      async (args) => {
        if (!deps.battle?.setCard) throw new Error("La schermata di battaglia non è disponibile.");
        const { sheet, ...input } = args as CardInput & { sheet: string };
        const card = await deps.battle.setCard(String(sheet), input);
        return { sheet: card.sheet, actions: card.actions.length };
      },
      (args) => `Scheda azioni · ${String(args.sheet).split("/").at(-1)}`,
    ),
  );
  return tools.map((item) => withToolLog(deps, item));
}
