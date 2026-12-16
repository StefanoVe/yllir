import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Board, ModuleRef } from "../../../shared/src/cockpit-types.js";

const MAX_LAYOUTS = 50;
const MAX_NAME_LENGTH = 80;
const FILE_NAME = "layouts.json";

export interface NamedLayout {
  name: string;
  savedAt: string;
  sessionId: string;
  frames: {
    id: string;
    title: string;
    x: number;
    y: number;
    w: number;
    h: number;
    color?: string;
  }[];
  cards: {
    id: string;
    source: string;
    x: number;
    y: number;
    w: number;
    h: number;
    frameTitle?: string;
  }[];
}

interface LayoutsFile {
  version: 1;
  layouts: NamedLayout[];
}

export interface SaveResult {
  name: string;
  savedAt: string;
  cards: number;
  frames: number;
  notesSkipped: number;
  dropped?: string;
}

export interface MatchResult {
  items: { id: string; x: number; y: number; w: number; h: number }[];
  frameOf: { cardId: string; frameId: string | null }[];
  missing: { frames: string[]; cards: string[] };
}

/**
 * Canonical key of a card's source. Notes have no stable source and return null.
 * A block is keyed by a short hash of its fingerprint, so no document text is stored.
 */
export function sourceKey(ref: ModuleRef): string | null {
  switch (ref.type) {
    case "doc":
      return `doc:${ref.path}#${ref.anchor ?? ""}${ref.block ? "@" + blockHash(ref.block) : ""}`;
    case "asset":
      return `asset:${ref.path}`;
    case "track":
      return `track:${ref.trackId}`;
    case "image":
      return `image:${ref.path}`;
    case "note":
      return null;
  }
}

function blockHash(block: { n: number; text: string }): string {
  return createHash("sha256").update(JSON.stringify(block)).digest("hex").slice(0, 16);
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Named board layouts of the campaign, kept at campaign level in
 * `<container>/layouts.json`. Stores positions, sizes, frame membership,
 * frame titles and card source keys only: never note text or document content
 * other than the source keys themselves.
 */
export class LayoutsStore {
  private root: string;
  private sessionsRoot?: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(root: string, options: { sessionsRoot?: string } = {}) {
    this.root = path.resolve(root);
    this.sessionsRoot = options.sessionsRoot
      ? path.resolve(options.sessionsRoot)
      : undefined;
  }

  /** Same safety checks as CockpitStore: no symlinks, the folder must resolve inside its parent. */
  private async safeContainer(): Promise<string> {
    await mkdir(this.root, { recursive: true });
    const root = await realpath(this.root);
    const requested =
      this.sessionsRoot ||
      path.join(root, ".campaign", "state", "live", "cockpit");
    await mkdir(path.dirname(requested), { recursive: true });
    const parent = await realpath(path.dirname(requested));
    const target = path.join(parent, path.basename(requested));
    const stat = await lstat(target).catch(() => null);
    if (stat?.isSymbolicLink() || (stat && !stat.isDirectory()))
      throw new Error("Cartella delle sessioni non sicura");
    if (!stat)
      await mkdir(target, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    const current = await lstat(target);
    if (current.isSymbolicLink() || !current.isDirectory())
      throw new Error("Cartella delle sessioni non sicura");
    const resolved = await realpath(target);
    if (resolved !== target) throw new Error("Cartella delle sessioni fuori radice");
    return resolved;
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.catch(() => {}).then(fn);
    this.queue = next.catch(() => {});
    return next;
  }

  private async read(container: string): Promise<LayoutsFile> {
    const file = path.join(container, FILE_NAME);
    const stat = await lstat(file).catch(() => null);
    if (!stat) return { version: 1, layouts: [] };
    if (stat.isSymbolicLink() || !stat.isFile())
      throw new Error("File delle disposizioni non sicuro");
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(file, "utf8"));
    } catch {
      throw new Error("File delle disposizioni illeggibile: layouts.json non è JSON valido");
    }
    const data = parsed as Partial<LayoutsFile> | null;
    if (!data || data.version !== 1 || !Array.isArray(data.layouts))
      throw new Error("File delle disposizioni illeggibile: formato non riconosciuto");
    return { version: 1, layouts: data.layouts };
  }

  private async write(container: string, data: LayoutsFile): Promise<void> {
    const tmp = path.join(container, `.layouts-${randomUUID()}.tmp`);
    await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
    await rename(tmp, path.join(container, FILE_NAME));
  }

  /** Saves the board under a name; an existing layout with the same name (any case) is replaced. */
  save(
    name: string,
    board: Board,
    sessionId: string,
    now: Date = new Date(),
  ): Promise<SaveResult> {
    const trimmed = name.trim();
    if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH)
      return Promise.reject(
        new Error("Nome della disposizione non valido (1–80 caratteri)"),
      );
    return this.serial(async () => {
      const container = await this.safeContainer();
      const data = await this.read(container);
      const savedAt = now.toISOString();
      const frameTitles = new Map(board.frames.map((f) => [f.id, f.title]));
      const cards: NamedLayout["cards"] = [];
      let notesSkipped = 0;
      for (const m of board.modules) {
        const source = sourceKey(m.ref);
        if (source === null) {
          notesSkipped++;
          continue;
        }
        const frameTitle = m.frameId ? frameTitles.get(m.frameId) : undefined;
        cards.push({
          id: m.id,
          source,
          x: m.x,
          y: m.y,
          w: m.w,
          h: m.h,
          ...(frameTitle !== undefined ? { frameTitle } : {}),
        });
      }
      const frames: NamedLayout["frames"] = board.frames.map((f) => ({
        id: f.id,
        title: f.title,
        x: f.x,
        y: f.y,
        w: f.w,
        h: f.h,
        ...(f.color ? { color: f.color } : {}),
      }));
      const layout: NamedLayout = {
        name: trimmed,
        savedAt,
        sessionId,
        frames,
        cards,
      };
      const kept = data.layouts.filter((l) => !sameName(l.name, trimmed));
      kept.push(layout);
      let dropped: string | undefined;
      if (kept.length > MAX_LAYOUTS) {
        let oldest = 0;
        for (let i = 1; i < kept.length; i++)
          if (Date.parse(kept[i].savedAt) < Date.parse(kept[oldest].savedAt))
            oldest = i;
        dropped = kept[oldest].name;
        kept.splice(oldest, 1);
      }
      await this.write(container, { version: 1, layouts: kept });
      const result: SaveResult = {
        name: trimmed,
        savedAt,
        cards: cards.length,
        frames: frames.length,
        notesSkipped,
      };
      if (dropped !== undefined) result.dropped = dropped;
      return result;
    });
  }

  /** All layouts, newest first. */
  list(): Promise<{ name: string; savedAt: string; cards: number; frames: number }[]> {
    return this.serial(async () => {
      const container = await this.safeContainer();
      const { layouts } = await this.read(container);
      return layouts
        .map((l) => ({
          name: l.name,
          savedAt: l.savedAt,
          cards: l.cards.length,
          frames: l.frames.length,
        }))
        .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
    });
  }

  /** One layout by name, case-insensitive. */
  get(name: string): Promise<NamedLayout | undefined> {
    return this.serial(async () => {
      const container = await this.safeContainer();
      const { layouts } = await this.read(container);
      return layouts.find((l) => sameName(l.name, name));
    });
  }

  /**
   * Maps a layout onto the current board. Same session: elements match by id first.
   * Otherwise (or when the id is gone): frames by title, cards by source key.
   * Each current element is matched at most once.
   */
  static match(layout: NamedLayout, board: Board, sessionId: string): MatchResult {
    const sameSession = layout.sessionId === sessionId;
    const usedFrames = new Set<string>();
    const usedCards = new Set<string>();
    const items: MatchResult["items"] = [];
    const missing: MatchResult["missing"] = { frames: [], cards: [] };

    // layout frame id -> current frame id, for the matched frames only.
    const frameIdOf = new Map<string, string>();
    for (const lf of layout.frames) {
      const available = board.frames.filter((f) => !usedFrames.has(f.id));
      const byId = sameSession
        ? available.find((f) => f.id === lf.id)
        : undefined;
      const frame = byId ?? available.find((f) => f.title === lf.title);
      if (!frame) {
        missing.frames.push(lf.title);
        continue;
      }
      usedFrames.add(frame.id);
      frameIdOf.set(lf.id, frame.id);
      items.push({ id: frame.id, x: lf.x, y: lf.y, w: lf.w, h: lf.h });
    }

    const frameOf: MatchResult["frameOf"] = [];
    for (const lc of layout.cards) {
      const available = board.modules.filter((m) => !usedCards.has(m.id));
      const byId = sameSession
        ? available.find((m) => m.id === lc.id)
        : undefined;
      const card =
        byId ?? available.find((m) => sourceKey(m.ref) === lc.source);
      if (!card) {
        missing.cards.push(lc.source);
        continue;
      }
      usedCards.add(card.id);
      items.push({ id: card.id, x: lc.x, y: lc.y, w: lc.w, h: lc.h });
      let frameId: string | null = null;
      if (lc.frameTitle !== undefined) {
        const savedFrame = layout.frames.find(
          (f) => f.title === lc.frameTitle && frameIdOf.has(f.id),
        );
        frameId = savedFrame ? (frameIdOf.get(savedFrame.id) ?? null) : null;
      }
      frameOf.push({ cardId: card.id, frameId });
    }

    return { items, frameOf, missing };
  }
}
