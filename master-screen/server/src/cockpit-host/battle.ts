// The battle screen of the live session: the map and the chips' cells (battle.json next to the
// combat, written atomically), the players' list, the battle maps of the campaign with the sheet
// that embeds them, and the stats tooltip of a combatant (the game system's own summary of the
// public part of its sheet). Owner: cockpit host.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import type { ActionCard, BattleView, CombatRules, CombatState, CombatantStats, LivePlayer } from '../../../shared/src/types.js';
import { cardInputSchema, type CardInput } from '../cockpit/card-schema.js';
import { readCampaignConfig } from '../cockpit/campaign-config.js';
import type { BattleMapOption, CockpitBattle, Detail } from '../cockpit/ports.js';
import { campaignLanguage, type Lang } from '../chat/text.js';
import { resolveReference } from '../cockpit/vendor/markdown-reference.js';
import type { Ctx } from '../context.js';
import { loadFrameworkModule } from '../engine.js';
import { writeAtomic } from '../live/board.js';
import { callCombat } from '../live/framework.js';
import { ID_PATTERN, isCampaignRef } from '../live/schemas.js';
import { liveDirOf, readActiveId } from '../live/snapshot.js';
import type { CampaignCategories } from './categories.js';
import { loadCategoryEntries } from './categories.js';
import { listMapAssets } from './maps.js';
import { referencesOf } from './refs.js';
import { SKILL_GRID, SKILL_MAP } from './files.js';

export const MAX_POSITIONS = 300;
const MAP_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const IMAGE_REF = /!\[[^\]]*\]\(([^)]+)\)/g;
const MASTER_BLOCK = /<!--\s*master\s*-->[\s\S]*?<!--\s*\/master\s*-->/g;
const HEAD_BYTES = 8192;
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'test-results']);
const ADAPTER_ID = /^[a-z0-9-]+$/;
const RULES_FILE = /^[A-Za-z0-9_-]+\.mjs$/;
/** The adapter loader checks setting names against a fixed list that does not know encounter_ops yet. */
const EXPECTED_ADAPTER_ERROR = (error: { code?: string; path?: string }) =>
  error.code === 'unknown-key' && error.path === 'encounter_ops';

/** A refusal of the battle screen with the HTTP status the route answers with. */
export class BattleError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const positionSchema = z.object({
  x: z.number().finite().min(-10000).max(10000),
  y: z.number().finite().min(-10000).max(10000),
});

const mapSchema = z.strictObject({
  ref: z.string().min(1).max(500),
  cols: z.number().int().min(1).max(200).optional(),
  rows: z.number().int().min(1).max(200).optional(),
});

/** PUT body. `positions` is merged into the stored ones (null removes a chip); `map` null clears the map. */
export const battlePatchSchema = z.strictObject({
  positions: z
    .record(z.string().regex(ID_PATTERN, { message: 'bad id' }), positionSchema.nullable())
    .refine((value) => Object.keys(value).length <= MAX_POSITIONS, { message: 'too many positions' })
    .optional(),
  map: mapSchema.nullable().optional(),
});

export type BattlePatch = z.infer<typeof battlePatchSchema>;

/** The cards file of a session: the cards by sheet path. */
const storedCardsSchema = z.object({
  cards: z.record(
    z.string(),
    z.object({
      sheet: z.string(),
      sheetHash: z.string(),
      at: z.string(),
      actions: cardInputSchema.shape.actions,
      traits: cardInputSchema.shape.traits,
    }),
  ),
});

const MAX_CARDS = 100;

const storedSchema = z.object({
  map: z.object({ ref: z.string(), cols: z.number().int().optional(), rows: z.number().int().optional() }).nullable().optional(),
  positions: z.record(z.string(), z.object({ x: z.number(), y: z.number() })),
  revision: z.number().int().min(0),
});

export interface BattleHost extends CockpitBattle {
  /** Player characters of the players' folder: title from the first heading, else the file name. */
  players(): Promise<LivePlayer[]>;
  /** The battle view of the active live session, or null when no session is open. */
  view(): Promise<BattleView | null>;
  /** Merges a PUT body into the battle view of the active session and saves it. */
  put(patch: BattlePatch): Promise<BattleView>;
  /** The tooltip of a combatant of the active combat, or null when there is no such combatant. */
  stats(combatantId: string): Promise<CombatantStats | null>;
  /** Conditions and durations of the game system with labels in the campaign language; empty without an adapter. */
  rules(): Promise<CombatRules>;
  /** HP and AC from the public stats of a sheet (first number of each line); null without a sheet or an adapter. */
  vitals(sheet: string): Promise<{ hp?: number; ac?: number } | null>;
  /** The public text of a campaign sheet and its hash; null when the path is not a readable campaign file. */
  cardSource(sheet: string): Promise<{ text: string; hash: string } | null>;
  /** The action card of a sheet of the active session, or null when there is none or the sheet changed since. */
  card(sheet: string): Promise<ActionCard | null>;
  /** Stores the action card of a sheet in the active session; throws BattleError when it is refused. */
  setCard(sheet: string, input: CardInput): Promise<ActionCard>;
}

export interface BattleDeps {
  archive: { readonly docs: Map<string, Detail>; idle(): Promise<void> };
  categories: CampaignCategories;
}

const EMPTY_VIEW: BattleView = { map: null, positions: {}, revision: 0 };

/** Lower-case, no accents: the comparison of place names. */
export function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase('it');
}

/** A map reference the battle screen may show: a campaign file with a raster extension. */
async function checkMapRef(root: string, ref: string): Promise<void> {
  const bad = () => new BattleError('The battle map must be an image of the campaign.', 400);
  if (!isCampaignRef(ref) || !MAP_EXTENSIONS.has(path.posix.extname(ref).toLowerCase())) throw bad();
  const stat = await fs.stat(path.join(root, ref)).catch(() => null);
  if (!stat?.isFile()) throw bad();
}

const GRIDLESS_GENERIC = /-senza-griglia$/i;
const TWIN_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg'];

/**
 * The campaign-relative path of the same battle map without its baked-in grid, when that file exists.
 * Images skill: "<slug>-map-grid" has "<slug>-map". Generic: "<name>" has "<name>-senza-griglia".
 * A ref that is already gridless has no twin. Extensions: the ref's own first, then the usual ones.
 */
export async function plainTwinOf(root: string, ref: string): Promise<string | undefined> {
  const dir = path.posix.dirname(ref);
  const base = path.posix.basename(ref);
  const ext = path.posix.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  if (!MAP_EXTENSIONS.has(ext.toLowerCase())) return undefined;
  let twinStem: string;
  if (GRIDLESS_GENERIC.test(stem)) return undefined;
  if (SKILL_GRID.test(stem)) twinStem = stem.replace(/-grid$/i, '');
  else if (SKILL_MAP.test(stem)) return undefined;
  else twinStem = `${stem}-senza-griglia`;
  const exts = [ext, ...TWIN_EXTENSIONS].filter((value, index, all) => all.findIndex((other) => other.toLowerCase() === value.toLowerCase()) === index);
  for (const candidate of exts) {
    const rel = path.posix.join(dir, `${twinStem}${candidate}`);
    const stat = await fs.stat(path.join(root, rel)).catch(() => null);
    if (stat?.isFile()) return rel;
  }
  return undefined;
}

/** The view with the gridless twin of its map added as `plain`; the stored file never gets it. */
async function withPlain(root: string, view: BattleView): Promise<BattleView> {
  if (!view.map?.ref) return view;
  const plain = await plainTwinOf(root, view.map.ref);
  return plain ? { ...view, map: { ...view.map, plain } } : view;
}

/** The sheet without its master-only block, and without anything after an unclosed opening marker. */
export function publicPartOf(text: string): string {
  let visible = text.replace(MASTER_BLOCK, '');
  const open = visible.search(/<!--\s*master\s*-->/);
  if (open >= 0) visible = visible.slice(0, open);
  return visible.replace(/<!--\s*\/master\s*-->/g, '');
}

/** Short hash of a text (sha256, first 16 hex characters): the key that ties a card to its sheet's public text. */
export function hashOf(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Reads at most the first bytes of a file and returns its first `# ` heading, or null. */
async function firstHeading(file: string): Promise<string | null> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(file, 'r');
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    const match = /^# (.+)$/m.exec(buffer.toString('utf8', 0, bytesRead));
    return match ? match[1]!.trim() || null : null;
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/** Every markdown file under a folder of the campaign, campaign-relative, dot folders and symlinks left out. */
async function markdownUnder(root: string, folder: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || SKIPPED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) await walk(child);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) found.push(child);
    }
  };
  await walk(folder);
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Map cells (cols, rows) of the sheets, from the map jobs the images skill saved: the latest job of each sheet. */
async function mapCellsBySheet(root: string): Promise<Map<string, { cols: number; rows: number }>> {
  const out = new Map<string, { cols: number; rows: number }>();
  const dir = path.join(root, '.campaign', 'state', 'maps');
  let jobs: string[];
  try {
    jobs = await fs.readdir(dir);
  } catch {
    return out;
  }
  const seen: Array<{ document: string; cols: number; rows: number; mtime: number }> = [];
  for (const job of jobs) {
    const file = path.join(dir, job, 'job.json');
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8')) as { document?: unknown; cols?: unknown; rows?: unknown };
      const stat = await fs.stat(file);
      if (typeof data.document === 'string' && Number.isInteger(data.cols) && Number.isInteger(data.rows))
        seen.push({ document: data.document, cols: data.cols as number, rows: data.rows as number, mtime: stat.mtimeMs });
    } catch {
      // A job without a readable job.json has no cells to report.
    }
  }
  seen.sort((a, b) => a.mtime - b.mtime);
  for (const job of seen) out.set(job.document, { cols: job.cols, rows: job.rows });
  return out;
}

type Timing = CombatantStats['actions'][number]['timing'];
/** A label in both languages, as the adapter writes it. */
type LabelRow = { it?: unknown; en?: unknown } | undefined;
type ActionGroupRow = { id?: unknown; timing?: unknown; label?: LabelRow };

/** The game system's adapter, with the fields the battle screen reads; the rest is kept as is. */
type Adapter = {
  creature_sheet?: { required?: Array<{ id?: unknown; label_it?: unknown; label_en?: unknown }> };
  action_groups?: ActionGroupRow[];
  condition_labels?: Record<string, LabelRow>;
  duration_labels?: Record<string, LabelRow>;
} & Record<string, unknown>;

/** The game system's rules module and adapter, or nothing when the campaign has none or it cannot be loaded. */
interface Rules {
  adapter?: Adapter;
  statSummary?: (
    adapter: unknown,
    markdown: string,
  ) => {
    lines: Array<{ label: string; value: string; id?: unknown }>;
    actions: Array<{ name: string; text: string; group?: string; timing?: string }>;
  };
}

/** The two vitals the battle screen reads from a sheet and from a combatant. */
type VitalId = 'hp' | 'ac';
const VITAL_LABELS: Record<VitalId, string[]> = { hp: ['PF', 'HP'], ac: ['CA', 'AC'] };

/** Lower-case label of each vital (both languages of the adapter, and the usual abbreviations) to its id. */
function vitalIndex(rules: Rules): Map<string, VitalId> {
  const required = rules.adapter?.creature_sheet?.required ?? [];
  const index = new Map<string, VitalId>();
  for (const id of ['hp', 'ac'] as const) {
    const row = required.find((item) => item.id === id);
    for (const label of [row?.label_it, row?.label_en, ...VITAL_LABELS[id]]) {
      if (typeof label === 'string' && label !== '') index.set(label.toLocaleLowerCase('it'), id);
    }
  }
  return index;
}

/** The vital a summary line stands for: by its adapter id when the summary gives one, else by its label. */
function vitalIdOf(line: { label: string; id?: unknown }, index: Map<string, VitalId>): VitalId | undefined {
  if (line.id === 'hp' || line.id === 'ac') return line.id;
  if (typeof line.id === 'string') return undefined;
  return index.get(line.label.toLocaleLowerCase('it'));
}

/** The label in the campaign language, then English, then the fallback (the id). */
function labelIn(lang: Lang, row: LabelRow, fallback: string): string {
  const pick = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);
  return pick(row?.[lang]) ?? pick(row?.en) ?? fallback;
}

/** The label row of one id of an adapter's label map (own keys only). */
function rowOf(labels: Record<string, LabelRow> | undefined, id: string): LabelRow {
  return labels && Object.prototype.hasOwnProperty.call(labels, id) ? labels[id] : undefined;
}

function timingOf(value: unknown): Timing | undefined {
  return value === 'own_turn' || value === 'any_turn' || value === 'others_turns' ? value : undefined;
}

/** One action of the summary with its group and timing; older adapters give neither, so: group "actions", timing own_turn. */
export function actionOf(
  lang: Lang,
  rules: Rules,
  action: { name: string; text: string; group?: string; timing?: string },
): CombatantStats['actions'][number] {
  const group = typeof action.group === 'string' && action.group !== '' ? action.group : 'actions';
  const row = (rules.adapter?.action_groups ?? []).find((item) => item.id === group);
  const timing = timingOf(action.timing) ?? timingOf(row?.timing) ?? 'own_turn';
  return { name: action.name, text: action.text, group, groupLabel: labelIn(lang, row?.label, group), timing };
}

/**
 * The first Markdown image of the public text, when it is a campaign file with an image extension.
 * The reference is resolved from the sheet, the same way the cockpit resolves images of documents.
 */
export function imageOf(sheet: string, publicText: string): string | undefined {
  const ref = [...publicText.matchAll(IMAGE_REF)]
    .map((match) => resolveReference(sheet, match[1]!))
    .find((item) => item !== null && !item.external);
  if (!ref) return undefined;
  if (!isCampaignRef(ref.path) || !IMAGE_EXTENSIONS.has(path.posix.extname(ref.path).toLowerCase())) return undefined;
  return `/api/file?path=${encodeURIComponent(ref.path)}`;
}

async function loadRules(ctx: Ctx, root: string): Promise<Rules> {
  const systemId = readCampaignConfig(root).systemName;
  if (!systemId || !ADAPTER_ID.test(systemId)) return {};
  try {
    const lib = await loadFrameworkModule<{
      loadAdapter(pluginRoot: string, id: string): { adapter: Rules['adapter'] | null; errors: Array<{ code?: string; path?: string }> };
    }>(ctx, 'adapter');
    const loaded = lib.loadAdapter(ctx.frameworkRoot, systemId);
    if (!loaded.adapter || loaded.errors.some((error) => !EXPECTED_ADAPTER_ERROR(error))) return {};
    const file = loaded.adapter.encounter_ops;
    if (typeof file !== 'string' || !RULES_FILE.test(file)) return { adapter: loaded.adapter };
    const modulePath = path.join(ctx.frameworkRoot, 'modules', 'systems', systemId, file);
    const rules = (await import(pathToFileURL(modulePath).href)) as Rules;
    return { adapter: loaded.adapter, statSummary: rules.statSummary };
  } catch (error) {
    ctx.log(`battle stats: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
}

/** Labels of the tooltip in the campaign language; the game system's own labels for HP and AC. */
function labelsOf(lang: Lang, rules: Rules) {
  const required = rules.adapter?.creature_sheet?.required ?? [];
  const labelOf = (id: string, fallback: string) => {
    const row = required.find((item) => item.id === id);
    const label = lang === 'it' ? row?.label_it : row?.label_en;
    return typeof label === 'string' && label !== '' ? label : fallback;
  };
  return {
    initiative: lang === 'it' ? 'Iniziativa' : 'Initiative',
    hp: labelOf('hp', lang === 'it' ? 'PF' : 'HP'),
    ac: labelOf('ac', lang === 'it' ? 'CA' : 'AC'),
    conditions: lang === 'it' ? 'Condizioni' : 'Conditions',
  };
}

/** The battle screen of one campaign. Reads the framework's combat through the live library, never canon except for the sheets it summarizes. */
export function createBattleHost(ctx: Ctx, deps: BattleDeps): BattleHost {
  const root = ctx.campaignRoot;
  let queue: Promise<unknown> = Promise.resolve();
  const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.catch(() => undefined).then(task);
    queue = run.catch(() => undefined);
    return run;
  };
  const file = (sessionId: string) => path.join(liveDirOf(root), sessionId, 'battle.json');
  const cardsFile = (sessionId: string) => path.join(liveDirOf(root), sessionId, 'cards.json');

  /** The cards of a session by sheet path; empty when there is no file or it is damaged (logged). */
  const readCards = async (sessionId: string): Promise<Record<string, ActionCard>> => {
    let raw: string;
    try {
      raw = await fs.readFile(cardsFile(sessionId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') ctx.log('cards.json cannot be read; no action cards for this session');
      return {};
    }
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Handled below: unparsable content is a damaged file.
    }
    const checked = storedCardsSchema.safeParse(parsed);
    if (!checked.success) {
      ctx.log('cards.json is damaged; no action cards for this session');
      return {};
    }
    return checked.data.cards as Record<string, ActionCard>;
  };

  const activeSession = async (): Promise<string | null> => readActiveId(root);

  const readStored = async (sessionId: string): Promise<BattleView> => {
    let raw: string;
    try {
      raw = await fs.readFile(file(sessionId), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ...EMPTY_VIEW, positions: {} };
      ctx.log('battle.json cannot be read; showing an empty battle screen');
      return { ...EMPTY_VIEW, positions: {} };
    }
    let parsed: z.infer<typeof storedSchema>;
    try {
      const checked = storedSchema.safeParse(JSON.parse(raw));
      if (!checked.success) throw new Error('invalid');
      parsed = checked.data;
    } catch {
      ctx.log('battle.json is damaged; showing an empty battle screen');
      return { ...EMPTY_VIEW, positions: {} };
    }
    return {
      map: parsed.map ?? null,
      positions: parsed.positions,
      revision: parsed.revision,
    };
  };

  const loadCategories = async () => {
    deps.categories.load(await loadCategoryEntries(ctx));
  };

  const host: BattleHost = {
    async players() {
      await loadCategories();
      const folder = deps.categories.playersFolder();
      if (!folder) return [];
      const files = await markdownUnder(root, folder);
      const players: LivePlayer[] = [];
      for (const rel of files) {
        if (deps.categories.kindOf(rel) !== 'pc') continue;
        const title = (await firstHeading(path.join(root, rel))) ?? path.posix.basename(rel, '.md');
        players.push({ name: title, ref: rel });
      }
      return players;
    },

    async view() {
      const sessionId = await activeSession();
      if (sessionId === null) return null;
      return withPlain(root, await serialize(() => readStored(sessionId)));
    },

    async put(patch) {
      const sessionId = await activeSession();
      if (sessionId === null) throw new BattleError('No session is open right now. Open one first.', 409);
      const checked = battlePatchSchema.safeParse(patch);
      if (!checked.success) throw new BattleError('Some of the information is not valid. Check it and try again.', 400);
      const body = checked.data;
      if (body.map) await checkMapRef(root, body.map.ref);
      const next = await serialize(async () => {
        const current = await readStored(sessionId);
        const positions: BattleView['positions'] = { ...current.positions };
        for (const [id, value] of Object.entries(body.positions ?? {})) {
          if (value === null) delete positions[id];
          else positions[id] = { x: value.x, y: value.y };
        }
        if (Object.keys(positions).length > MAX_POSITIONS) throw new BattleError('Too many chips on the battle screen.', 400);
        let map: BattleView['map'] = current.map ?? null;
        if (body.map !== undefined) map = body.map === null ? null : { ...body.map };
        const stored: BattleView = { map, positions, revision: current.revision + 1 };
        await writeAtomic(file(sessionId), `${JSON.stringify(stored, null, 2)}\n`);
        return stored;
      });
      return withPlain(root, next);
    },

    async find(place = '') {
      await deps.archive.idle();
      await loadCategories();
      const docs = [...deps.archive.docs.values()];
      const maps = await listMapAssets(root, docs, (rel) => deps.categories.folderOf(rel));
      const references = referencesOf(docs);
      const cells = await mapCellsBySheet(root);
      const wanted = foldText(place.trim());
      const titleOf = new Map(docs.map((doc) => [doc.path, doc.title]));
      const out: BattleMapOption[] = [];
      for (const map of maps) {
        if (map.category !== 'Battlemap') continue;
        const sheet = [...(references.get(map.path)?.docs.keys() ?? [])].sort()[0] ?? '';
        const sheetTitle = sheet ? (titleOf.get(sheet) ?? '') : '';
        if (wanted !== '' && !foldText(`${sheetTitle} ${sheet}`).includes(wanted)) continue;
        const size = sheet ? cells.get(sheet) : undefined;
        out.push({
          ref: map.path,
          url: map.src,
          sheet,
          title: map.title,
          ...(size ? { cols: size.cols, rows: size.rows } : {}),
        });
      }
      return out;
    },

    async setMap(map) {
      return host.put({ map: { ref: map.ref, ...(map.cols !== undefined ? { cols: map.cols } : {}), ...(map.rows !== undefined ? { rows: map.rows } : {}) } });
    },

    async move(id, x, y) {
      return host.put({ positions: { [id]: { x, y } } });
    },

    async stats(combatantId) {
      if (!ID_PATTERN.test(combatantId)) return null;
      const combat = await callCombat(ctx, (lib) => lib.getCombat(root));
      if (!combat.ok || !combat.combat) return null;
      const state = combat.combat as CombatState;
      const who = state.combatants.find((item) => item.id === combatantId);
      if (!who) return null;
      const lang = campaignLanguage(root);
      const lines: CombatantStats['lines'] = [];
      if (who.initiative !== null && who.initiative !== undefined) {
        lines.push({ label: lang === 'it' ? 'Iniziativa' : 'Initiative', value: String(who.initiative) });
      }
      if (who.side === 'pc') return { lines, actions: [] };
      const card = who.sheet ? await host.card(who.sheet) : null;
      const rules = await loadRules(ctx, root);
      const labels = labelsOf(lang, rules);
      // The vitals the combatant itself carries; the sheet's own lines for them are dropped only then.
      const pushed = new Set<VitalId>();
      if (who.hp !== undefined) {
        pushed.add('hp');
        lines.push({ label: labels.hp, value: who.hpMax !== undefined ? `${who.hp}/${who.hpMax}` : String(who.hp) });
      }
      if (who.ac !== undefined) {
        pushed.add('ac');
        lines.push({ label: labels.ac, value: String(who.ac) });
      }
      if (who.conditions.length > 0) {
        lines.push({ label: labels.conditions, value: who.conditions.map((condition) => condition.id).join(', ') });
      }
      let sheetLines: CombatantStats['lines'] = [];
      let actions: CombatantStats['actions'] = [];
      let image: string | undefined;
      if (who.sheet && isCampaignRef(who.sheet)) {
        const text = await fs.readFile(path.join(root, who.sheet), 'utf8').catch(() => null);
        if (text !== null) {
          const visible = publicPartOf(text);
          image = imageOf(who.sheet, visible);
          if (rules.statSummary) {
            const summary = rules.statSummary(rules.adapter, visible);
            const index = vitalIndex(rules);
            sheetLines = summary.lines
              .filter((line) => {
                const vital = vitalIdOf(line, index);
                return vital === undefined || !pushed.has(vital);
              })
              .map(({ label, value }) => ({ label, value }));
            actions = summary.actions.map((action) => actionOf(lang, rules, action));
          }
        }
      }
      return {
        lines: [...lines, ...sheetLines],
        actions,
        ...(image ? { image } : {}),
        ...(card ? { card, source: 'agent' as const } : { source: 'parser' as const }),
      };
    },

    async cardSource(sheet) {
      if (!isCampaignRef(sheet)) return null;
      const raw = await fs.readFile(path.join(root, sheet), 'utf8').catch(() => null);
      if (raw === null) return null;
      const text = publicPartOf(raw);
      return { text, hash: hashOf(text) };
    },

    async card(sheet) {
      const sessionId = await activeSession();
      if (sessionId === null) return null;
      const stored = (await serialize(() => readCards(sessionId)))[sheet];
      if (!stored) return null;
      const source = await host.cardSource(sheet);
      if (!source || source.hash !== stored.sheetHash) return null;
      return stored;
    },

    async setCard(sheet, input) {
      const sessionId = await activeSession();
      if (sessionId === null) throw new BattleError('No session is open right now. Open one first.', 409);
      const checked = cardInputSchema.safeParse(input);
      if (!checked.success) throw new BattleError('The action card is not valid. Check it and try again.', 400);
      const body = checked.data;
      return serialize(async () => {
        const source = await host.cardSource(sheet);
        if (!source) throw new BattleError('The card must belong to a sheet of the campaign.', 400);
        const card: ActionCard = {
          sheet,
          sheetHash: source.hash,
          actions: body.actions,
          ...(body.traits ? { traits: body.traits } : {}),
          at: new Date().toISOString(),
        };
        const cards = await readCards(sessionId);
        cards[sheet] = card;
        const kept = Object.fromEntries(
          Object.entries(cards)
            .sort(([, a], [, b]) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
            .slice(0, MAX_CARDS),
        );
        await writeAtomic(cardsFile(sessionId), `${JSON.stringify({ cards: kept }, null, 2)}\n`);
        return card;
      });
    },

    async vitals(sheet) {
      if (!isCampaignRef(sheet)) return null;
      const text = await fs.readFile(path.join(root, sheet), 'utf8').catch(() => null);
      if (text === null) return null;
      const rules = await loadRules(ctx, root);
      if (!rules.adapter || !rules.statSummary) return null;
      const lines = rules.statSummary(rules.adapter, publicPartOf(text)).lines;
      const index = vitalIndex(rules);
      const vitals: { hp?: number; ac?: number } = {};
      for (const id of ['hp', 'ac'] as const) {
        const line = lines.find((item) => vitalIdOf(item, index) === id);
        const first = line ? /\d+/.exec(line.value) : null;
        if (first) vitals[id] = Number(first[0]);
      }
      return vitals;
    },

    async rules() {
      const lang = campaignLanguage(root);
      const { adapter } = await loadRules(ctx, root);
      if (!adapter) return { conditions: [], durations: [], turnOrder: 'initiative' };
      const named = (ids: unknown, labels: Record<string, LabelRow> | undefined) =>
        (Array.isArray(ids) ? ids : []).flatMap((id) =>
          typeof id === 'string' ? [{ id, label: labelIn(lang, rowOf(labels, id), id) }] : [],
        );
      return {
        conditions: named(adapter.conditions, adapter.condition_labels),
        durations: named(adapter.condition_durations, adapter.duration_labels),
        turnOrder: adapter.turn_order === 'alternating-sides' ? 'alternating-sides' : 'initiative',
      };
    },
  };
  return host;
}

