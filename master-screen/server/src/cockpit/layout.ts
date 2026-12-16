/**
 * Pure geometry for the cockpit board: placement of cards and frames,
 * frame fitting and the automatic layout. The model never computes pixels.
 */
import dagre from "@dagrejs/dagre";
import type {
  Board,
  BoardModule,
  Frame,
  ModuleKind,
  NearSide,
  PlacementAlign,
  Rect,
} from "../../../shared/src/cockpit-types.js";

export const GAP = 24;
export const FRAME_PAD = 24;
export const FRAME_HEADER = 48;
export const FRAME_COLUMNS = 3;
export const MIN_FRAME = { w: 320, h: 200 };
/** Largest width or height of a frame in board units; cards stay capped at 4000. */
export const MAX_FRAME_SIZE = 20000;

/**
 * Width a frame needs so its title fits on one line at TITLE_FONT canvas px
 * (the canvas enlarges titles when zoomed out; this size keeps them whole and
 * readable down to about 30% zoom). Average glyph ≈ 0.56 em.
 */
const TITLE_FONT = 30;
export function titleWidth(title: string): number {
  return Math.round(
    FRAME_PAD * 2 + [...(title ?? "")].length * TITLE_FONT * 0.56,
  );
}

/** Minimum width of a frame: MIN_FRAME or what its title needs. */
export function minFrameWidth(title: string): number {
  return Math.max(MIN_FRAME.w, titleWidth(title));
}

const ARRANGE_COLUMNS = 6;
const NEAR_STEPS = 200;
/** Isolated frames wrap at this width when the connected graph is narrower. */
const ROW_WIDTH = 2400;
const BOARD_FLOW = { nodesep: 48, ranksep: 120 };

type Size = { w: number; h: number };
type Pos = { x: number; y: number };
/** Positions keyed by item id. */
type Slots = Map<string, Pos>;
/** Anything with an id and a size that dagre or a grid can place. */
type Item = Size & { id: string };
/** Top-level node: a frame (`f:` key) or a loose card (`c:` key), with its previous position. */
type TopNode = Item & Pos;
type Edge = [string, string];
type FrameLayout = { frame: Frame; slots: Slots };

/** Default card size for a module kind. */
export function defaultSize(kind: ModuleKind): Size {
  switch (kind) {
    case "map":
    case "battlemap":
    case "image":
      return { w: 380, h: 260 };
    case "music":
      return { w: 260, h: 96 };
    case "note":
      return { w: 240, h: 150 };
    case "item":
      // Printed item cards are 585×720: keep their proportions.
      return { w: 240, h: 290 };
    default:
      return { w: 260, h: 180 };
  }
}

/** True when `a`, grown by `gap` on every side, intersects `b`. */
export function overlaps(a: Rect, b: Rect, gap?: number): boolean;
/** Id pairs of cards and frames whose rectangles intersect. A card inside its own frame does not count. */
export function overlaps(board: Board): Array<[string, string]>;
export function overlaps(
  a: Rect | Board,
  b?: Rect,
  gap = 0,
): boolean | Array<[string, string]> {
  if ("modules" in a) return overlappingPairs(a);
  const r = b!;
  return (
    a.x - gap < r.x + r.w &&
    a.x + a.w + gap > r.x &&
    a.y - gap < r.y + r.h &&
    a.y + a.h + gap > r.y
  );
}

/** Bounding box of all cards and frames, or null for an empty board. */
export function boardBounds(board: Board): Rect | null {
  const rects: Rect[] = [...board.modules, ...board.frames];
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.w));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Position for a new card of `size`, inside a frame (at slot `index` when given), near a
 * target (on `side` first when given) or to the right of the board.
 */
export function placeCard(
  board: Board,
  size: Size,
  opts: { frameId?: string; near?: string; side?: NearSide; index?: number } = {},
): { x: number; y: number } {
  const frame = opts.frameId ? findFrame(board, opts.frameId) : undefined;
  if (frame) return placeInFrame(board, frame, size, opts.index);
  const target = opts.near ? findRect(board, opts.near) : undefined;
  if (target) return placeNear(board, target, size, opts.side);
  return placeRightOfBoard(board, size);
}

/** Position for a new frame of `size`, near a target (on `side` first when given) or to the right of the board. */
export function placeFrame(
  board: Board,
  size: Size,
  opts: { near?: string; side?: NearSide } = {},
): { x: number; y: number } {
  const target = opts.near ? findRect(board, opts.near) : undefined;
  if (target) return placeNear(board, target, size, opts.side);
  return placeRightOfBoard(board, size);
}

/**
 * Position for an element of `size` that touches `target` on `side` at GAP. `align` sets the
 * cross-axis position: start (top or left edges equal), center, or end (bottom or right edges equal).
 */
export function placeNearExact(
  target: Rect,
  size: Size,
  side: NearSide,
  align: PlacementAlign = "start",
): { x: number; y: number } {
  const horizontal = side === "left" || side === "right";
  const along =
    side === "right"
      ? target.x + target.w + GAP
      : side === "left"
        ? target.x - size.w - GAP
        : side === "below"
          ? target.y + target.h + GAP
          : target.y - size.h - GAP;
  const cross = horizontal
    ? alignAcross(target.y, target.h, size.h, align)
    : alignAcross(target.x, target.w, size.w, align);
  return horizontal
    ? { x: Math.round(along), y: Math.round(cross) }
    : { x: Math.round(cross), y: Math.round(along) };
}

/** Offset of an element of `size` inside a span of `span` for the given alignment. */
function alignAcross(
  start: number,
  span: number,
  size: number,
  align: PlacementAlign,
): number {
  if (align === "center") return start + (span - size) / 2;
  if (align === "end") return start + span - size;
  return start;
}

/**
 * Moves every top-level element (a frame, or a card outside any frame) that overlaps `placed`
 * away along `side` until a GAP separates them. Elements the moved ones then hit are pushed the
 * same way, in rounds, bounded by the number of cards and frames. Frames move with their cards.
 * Ids in `excludeIds` stay put, and so does the frame of an excluded card. Returns the new board
 * and the ids pushed, each once, in push order.
 */
export function pushAway(
  board: Board,
  placed: Rect,
  side: NearSide,
  excludeIds: string[],
): { board: Board; pushed: string[] } {
  const excluded = new Set(excludeIds);
  const pinnedFrames = new Set<string>();
  for (const m of board.modules) {
    if (excluded.has(m.id) && m.frameId) pinnedFrames.add(m.frameId);
  }
  let current = board;
  const pushed: string[] = [];
  // Elements that moved in the previous round (or the placed rect); `id` is undefined for `placed`.
  let frontier: Array<{ id?: string; rect: Rect }> = [{ rect: placed }];
  const rounds = board.modules.length + board.frames.length;
  for (let round = 0; round < rounds && frontier.length > 0; round++) {
    const next: Array<{ id?: string; rect: Rect }> = [];
    for (const id of movableTopIds(current, excluded, pinnedFrames)) {
      const rect = topRect(current, id);
      if (!rect) continue;
      const hit = frontier.find(
        (o) => o.id !== id && overlaps(rect, o.rect),
      );
      if (!hit) continue;
      const to = pushTarget(rect, hit.rect, side);
      current = moveTop(current, id, to.x, to.y);
      if (!pushed.includes(id)) pushed.push(id);
      next.push({ id, rect: topRect(current, id)! });
    }
    frontier = next;
  }
  return { board: current, pushed };
}

/** Ids of the top-level elements that pushAway may move: frames and loose cards, not excluded. */
function movableTopIds(
  board: Board,
  excluded: Set<string>,
  pinnedFrames: Set<string>,
): string[] {
  const frames = board.frames
    .map((f) => f.id)
    .filter((id) => !excluded.has(id) && !pinnedFrames.has(id));
  const cards = board.modules
    .filter((m) => !frameExists(board, m.frameId) && !excluded.has(m.id))
    .map((m) => m.id);
  return [...frames, ...cards];
}

/** Rectangle of a top-level element by id (a frame or a loose card), or undefined. */
function topRect(board: Board, id: string): Rect | undefined {
  const frame = findFrame(board, id);
  if (frame) return rectOf(frame);
  const card = board.modules.find((m) => m.id === id);
  return card ? rectOf(card) : undefined;
}

/** Moves a top-level element to (x, y): a frame with its cards, a loose card alone. */
function moveTop(board: Board, id: string, x: number, y: number): Board {
  if (findFrame(board, id)) return moveFrame(board, id, x, y);
  return {
    ...board,
    modules: board.modules.map((m) =>
      m.id === id ? { ...m, x: Math.round(x), y: Math.round(y) } : m,
    ),
  };
}

/** Where `rect` must go to clear `obstacle` on the push side at GAP. */
function pushTarget(
  rect: Rect,
  obstacle: Rect,
  side: NearSide,
): { x: number; y: number } {
  switch (side) {
    case "right":
      return { x: obstacle.x + obstacle.w + GAP, y: rect.y };
    case "left":
      return { x: obstacle.x - rect.w - GAP, y: rect.y };
    case "below":
      return { x: rect.x, y: obstacle.y + obstacle.h + GAP };
    case "above":
      return { x: rect.x, y: obstacle.y - rect.h - GAP };
  }
}

/**
 * Where the next card of the frame would land: the first free grid slot, row-major.
 * Unknown frame: the origin.
 */
export function freeSlot(board: Board, frameId: string): { x: number; y: number } {
  const frame = findFrame(board, frameId);
  if (!frame) return { x: 0, y: 0 };
  return placeInFrame(board, frame, { w: 0, h: 0 });
}

/**
 * The card ids of a frame in slot order: reading order (rows top to bottom with a ROW_TOLERANCE,
 * left to right). The one definition of "slot" for reads, write answers and the digest.
 */
export function slotOrder(board: Board, frameId: string): string[] {
  return sortByReadingOrder(cardsIn(board, frameId)).map((c) => c.id);
}

/**
 * Re-flows the frame's cards into the grid in the given id order. Ids that are not cards of
 * the frame are ignored; the frame's other cards follow in their current slot order. The
 * frame is then fitted to its cards. Unknown frame: the board is returned unchanged.
 */
export function reorderFrame(board: Board, frameId: string, ids: string[]): Board {
  return flowFrame(board, frameId, ids);
}

/**
 * Stores the card `cardId` (already in the board with `frameId`) at slot `index` of the frame
 * and re-flows the frame: the cards from that slot on shift one slot later. The index is
 * clamped to the end of the frame's cards.
 */
export function insertInFrame(
  board: Board,
  frameId: string,
  cardId: string,
  index: number,
): Board {
  const others = sortByPosition(
    cardsIn(board, frameId).filter((c) => c.id !== cardId),
  ).map((c) => c.id);
  const at = Math.min(Math.max(Math.trunc(index), 0), others.length);
  others.splice(at, 0, cardId);
  return flowFrame(board, frameId, others);
}

/** Grows a frame so it contains all its cards plus padding; never shrinks it. */
export function fitFrame(board: Board, frameId: string): Board {
  const frame = findFrame(board, frameId);
  if (!frame) return board;
  const cards = cardsIn(board, frameId);
  const fitted = growToContain(frame, cards);
  return {
    ...board,
    frames: board.frames.map((f) => (f.id === frameId ? fitted : f)),
  };
}

/** Moves a frame to (x, y) and translates its cards by the same delta. */
export function moveFrame(
  board: Board,
  frameId: string,
  x: number,
  y: number,
): Board {
  const frame = findFrame(board, frameId);
  if (!frame) return board;
  const newX = Math.round(x);
  const newY = Math.round(y);
  const dx = newX - frame.x;
  const dy = newY - frame.y;
  return {
    ...board,
    frames: board.frames.map((f) =>
      f.id === frameId ? { ...f, x: newX, y: newY } : f,
    ),
    modules: board.modules.map((m) =>
      m.frameId === frameId ? shiftCard(m, dx, dy) : m,
    ),
  };
}

/** Full automatic layout: each frame's linked cards flow inside it, then frames and loose cards flow by their links. */
export function arrange(board: Board): Board {
  const layouts = board.frames.map((frame) => layoutFrame(board, frame));
  const frameNodes = layouts.map(({ frame }) =>
    topNode(frameKey(frame.id), frame),
  );
  const looseNodes = board.modules
    .filter((m) => !frameExists(board, m.frameId))
    .map((card) => topNode(cardKey(card.id), card));
  const positions = placeTopLevel(
    [...frameNodes, ...looseNodes],
    topEdges(board),
  );
  return applyLayout(board, layouts, positions);
}

/**
 * Re-flows only the cards of one frame: they get new positions inside it, the frame
 * keeps its x,y and is resized to fit them. If the new size overlaps another frame or
 * a loose card, the frame (with its cards) moves to the first free spot near its old
 * position. Other cards and frames are not touched.
 */
export function arrangeFrame(board: Board, frameId: string): Board {
  const frame = findFrame(board, frameId);
  if (!frame) return board;
  const { frame: sized, slots } = layoutFrame(board, frame);
  const modules = board.modules.map((card) => {
    if (card.frameId !== frameId) return card;
    const slot = slots.get(card.id) ?? { x: 0, y: 0 };
    return {
      ...card,
      x: Math.round(frame.x + slot.x),
      y: Math.round(frame.y + slot.y),
    };
  });
  const resized: Board = {
    ...board,
    frames: board.frames.map((f) => (f.id === frameId ? sized : f)),
    modules,
  };
  const obstacles: Rect[] = [
    ...board.frames.filter((f) => f.id !== frameId),
    ...modules.filter((m) => !frameExists(board, m.frameId)),
  ];
  const rect: Rect = { x: sized.x, y: sized.y, w: sized.w, h: sized.h };
  if (!obstacles.some((o) => overlaps(rect, o, GAP))) return resized;
  const size = { w: sized.w, h: sized.h };
  const spot =
    firstFreeAmong(nearCandidates(rect, size), obstacles, size) ??
    placeRightOfBoard(resized, size);
  return moveFrame(resized, frameId, spot.x, spot.y);
}

// ───────────────────────────── helpers ─────────────────────────────

function findFrame(board: Board, id: string): Frame | undefined {
  return board.frames.find((f) => f.id === id);
}

function frameExists(board: Board, frameId: string | undefined): boolean {
  return frameId !== undefined && findFrame(board, frameId) !== undefined;
}

/** Looks up a card or a frame by id. */
function findRect(board: Board, id: string): Rect | undefined {
  return board.modules.find((m) => m.id === id) ?? findFrame(board, id);
}

function cardsIn(board: Board, frameId: string): BoardModule[] {
  return board.modules.filter((m) => m.frameId === frameId);
}

function shiftCard(card: BoardModule, dx: number, dy: number): BoardModule {
  return { ...card, x: Math.round(card.x + dx), y: Math.round(card.y + dy) };
}

function growToContain(frame: Frame, cards: BoardModule[]): Frame {
  const left = Math.min(frame.x, ...cards.map((c) => c.x));
  const top = Math.min(frame.y, ...cards.map((c) => c.y - FRAME_HEADER));
  const right = Math.max(
    frame.x + frame.w,
    ...cards.map((c) => c.x + c.w + FRAME_PAD),
  );
  const bottom = Math.max(
    frame.y + frame.h,
    ...cards.map((c) => c.y + c.h + FRAME_PAD),
  );
  return {
    ...frame,
    x: Math.round(left),
    y: Math.round(top),
    w: Math.round(Math.max(right - left, minFrameWidth(frame.title))),
    h: Math.round(Math.max(bottom - top, MIN_FRAME.h)),
  };
}

/**
 * Grid slot for a new card: the given `index` (clamped to the end of the frame's cards), or
 * else the first slot, row-major, that no existing card occupies. An explicit index does not
 * move the other cards; `insertInFrame` re-flows them.
 */
function placeInFrame(
  board: Board,
  frame: Frame,
  size: Size,
  index?: number,
): { x: number; y: number } {
  const cards = cardsIn(board, frame.id);
  const cellW = Math.max(size.w, ...cards.map((c) => c.w));
  const cellH = Math.max(size.h, ...cards.map((c) => c.h));
  const slotAt = (i: number): Rect => {
    const col = i % FRAME_COLUMNS;
    const row = Math.floor(i / FRAME_COLUMNS);
    return {
      x: frame.x + FRAME_PAD + col * (cellW + GAP),
      y: frame.y + FRAME_HEADER + row * (cellH + GAP),
      w: cellW,
      h: cellH,
    };
  };
  if (index !== undefined) {
    const slot = slotAt(Math.min(Math.max(Math.trunc(index), 0), cards.length));
    return { x: Math.round(slot.x), y: Math.round(slot.y) };
  }
  for (let i = 0; ; i++) {
    const slot = slotAt(i);
    if (!cards.some((c) => overlaps(slot, c))) {
      return { x: Math.round(slot.x), y: Math.round(slot.y) };
    }
  }
}

function placeNear(
  board: Board,
  target: Rect,
  size: Size,
  side?: NearSide,
): { x: number; y: number } {
  const candidates =
    side === undefined
      ? nearCandidates(target, size)
      : [...sideCandidates(target, size, side), ...nearCandidates(target, size)];
  return (
    firstFree(candidates, board, size) ?? placeRightOfBoard(board, size)
  );
}

/** Positions along one side of the target, stepping away from its first corner; the first touches it at GAP. */
function sideCandidates(
  target: Rect,
  size: Size,
  side: NearSide,
): { x: number; y: number }[] {
  const candidates: { x: number; y: number }[] = [];
  for (let step = 0; step < NEAR_STEPS; step++) {
    switch (side) {
      case "right":
        candidates.push({
          x: target.x + target.w + GAP,
          y: target.y + step * (size.h + GAP),
        });
        break;
      case "left":
        candidates.push({
          x: target.x - size.w - GAP,
          y: target.y + step * (size.h + GAP),
        });
        break;
      case "below":
        candidates.push({
          x: target.x + step * (size.w + GAP),
          y: target.y + target.h + GAP,
        });
        break;
      case "above":
        candidates.push({
          x: target.x + step * (size.w + GAP),
          y: target.y - size.h - GAP,
        });
        break;
    }
  }
  return candidates;
}

/** Id pairs of intersecting cards and frames, in board order (cards first). A card inside its own frame is skipped. */
function overlappingPairs(board: Board): Array<[string, string]> {
  const items: { id: string; rect: Rect; frameId?: string }[] = [
    ...board.modules.map((m) => ({
      id: m.id,
      rect: rectOf(m),
      frameId: m.frameId,
    })),
    ...board.frames.map((f) => ({ id: f.id, rect: rectOf(f) })),
  ];
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      if (a.frameId === b.id || b.frameId === a.id) continue;
      if (overlaps(a.rect, b.rect)) pairs.push([a.id, b.id]);
    }
  }
  return pairs;
}

function rectOf(item: Rect): Rect {
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

/**
 * Places the frame's cards in grid slots in the given order, then fits the frame. The cell
 * size is the largest card of the frame, as in `placeInFrame`.
 */
function flowFrame(board: Board, frameId: string, orderedIds: string[]): Board {
  const frame = findFrame(board, frameId);
  if (!frame) return board;
  const cards = cardsIn(board, frameId);
  const byId = new Set(cards.map((c) => c.id));
  const listed = [...new Set(orderedIds)].filter((id) => byId.has(id));
  const listedSet = new Set(listed);
  const order = [
    ...listed,
    ...sortByPosition(cards)
      .map((c) => c.id)
      .filter((id) => !listedSet.has(id)),
  ];
  const cellW = Math.max(0, ...cards.map((c) => c.w));
  const cellH = Math.max(0, ...cards.map((c) => c.h));
  const slots = new Map<string, Pos>(
    order.map((id, index): [string, Pos] => {
      const col = index % FRAME_COLUMNS;
      const row = Math.floor(index / FRAME_COLUMNS);
      return [
        id,
        {
          x: Math.round(frame.x + FRAME_PAD + col * (cellW + GAP)),
          y: Math.round(frame.y + FRAME_HEADER + row * (cellH + GAP)),
        },
      ];
    }),
  );
  const modules = board.modules.map((m) => {
    const pos = m.frameId === frameId ? slots.get(m.id) : undefined;
    return pos ? { ...m, x: pos.x, y: pos.y } : m;
  });
  return fitFrame({ ...board, modules }, frameId);
}

/** Right and below the target, then further in steps; alternates right and below. */
function nearCandidates(target: Rect, size: Size): { x: number; y: number }[] {
  const candidates: { x: number; y: number }[] = [];
  for (let step = 0; step < NEAR_STEPS; step++) {
    candidates.push({
      x: target.x + target.w + GAP,
      y: target.y + step * (size.h + GAP),
    });
    candidates.push({
      x: target.x + step * (size.w + GAP),
      y: target.y + target.h + GAP,
    });
  }
  return candidates;
}

function placeRightOfBoard(board: Board, size: Size): { x: number; y: number } {
  const bounds = boardBounds(board);
  if (!bounds) return { x: 0, y: 0 };
  const startX = bounds.x + bounds.w + GAP * 2;
  const candidates = Array.from({ length: NEAR_STEPS }, (_, step) => ({
    x: startX + step * (size.w + GAP),
    y: bounds.y,
  }));
  return firstFree(candidates, board, size) ?? candidates[0];
}

/** First candidate that overlaps no frame and no card (with GAP spacing), rounded. */
function firstFree(
  candidates: { x: number; y: number }[],
  board: Board,
  size: Size,
): { x: number; y: number } | undefined {
  return firstFreeAmong(candidates, [...board.frames, ...board.modules], size);
}

function firstFreeAmong(
  candidates: { x: number; y: number }[],
  obstacles: Rect[],
  size: Size,
): { x: number; y: number } | undefined {
  for (const c of candidates) {
    const rect = { x: c.x, y: c.y, w: size.w, h: size.h };
    if (!obstacles.some((o) => overlaps(rect, o, GAP))) {
      return { x: Math.round(c.x), y: Math.round(c.y) };
    }
  }
  return undefined;
}

function sortByPosition<T extends Pos>(items: T[]): T[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Cards whose y differs by at most this many px count as one row when reading a frame. */
const ROW_TOLERANCE = 24;

/**
 * Reading order by current position: rows top to bottom (a card starts a new row when it is
 * more than ROW_TOLERANCE below the row's first card), then left to right inside a row.
 */
function sortByReadingOrder<T extends Pos>(items: T[]): T[] {
  const byY = sortByPosition(items);
  const rows: T[][] = [];
  let rowTop = 0;
  for (const item of byY) {
    if (rows.length === 0 || item.y - rowTop > ROW_TOLERANCE) {
      rows.push([]);
      rowTop = item.y;
    }
    rows[rows.length - 1]!.push(item);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y));
}

// ─────────────────────────── frame content ───────────────────────────

/** Lays out one frame's cards relative to the frame origin and sizes the frame to fit them. */
function layoutFrame(board: Board, frame: Frame): FrameLayout {
  const cards = sortByReadingOrder(cardsIn(board, frame.id));
  if (cards.length === 0) {
    return {
      frame: { ...frame, ...MIN_FRAME, w: minFrameWidth(frame.title) },
      slots: new Map(),
    };
  }
  // Links never decide slots inside a frame: the cards keep the order the master placed them in.
  const content = gridSlots(cards, 0, FRAME_COLUMNS);
  const size = extentOf(cards, content);
  const slots: Slots = new Map(
    [...content].map(([id, p]): [string, Pos] => [
      id,
      { x: p.x + FRAME_PAD, y: p.y + FRAME_HEADER },
    ]),
  );
  return {
    frame: {
      ...frame,
      w: Math.round(
        Math.max(size.w + FRAME_PAD * 2, minFrameWidth(frame.title)),
      ),
      h: Math.round(Math.max(size.h + FRAME_HEADER + FRAME_PAD, MIN_FRAME.h)),
    },
    slots,
  };
}

// ─────────────────────────── board level ───────────────────────────

function frameKey(id: string): string {
  return `f:${id}`;
}

function cardKey(id: string): string {
  return `c:${id}`;
}

function topNode(id: string, rect: Rect): TopNode {
  return { id, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

/** Node a link endpoint maps to at board level: its frame when the card sits in one. */
function topKey(board: Board, id: string): string | undefined {
  if (findFrame(board, id)) return frameKey(id);
  const card = board.modules.find((m) => m.id === id);
  if (!card) return undefined;
  const frameId = card.frameId;
  return frameId && frameExists(board, frameId)
    ? frameKey(frameId)
    : cardKey(id);
}

/** Deduplicated board-level edges between frames and loose cards, without self-loops. */
function topEdges(board: Board): Edge[] {
  const seen = new Set<string>();
  const edges: Edge[] = [];
  for (const link of board.links) {
    const from = topKey(board, link.from);
    const to = topKey(board, link.to);
    if (!from || !to || from === to) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push([from, to]);
  }
  return edges;
}

/** Linked nodes by dagre, then isolated frames in rows, then isolated cards in a grid. */
function placeTopLevel(nodes: TopNode[], edges: Edge[]): Slots {
  const linked = new Set(edges.flat());
  const connected = nodes.filter((n) => linked.has(n.id));
  const isolated = nodes.filter((n) => !linked.has(n.id));
  const positions = runDagre(connected, edges, BOARD_FLOW);
  const graph = extentOf(connected, positions);
  const frames = isolated.filter((n) => n.id.startsWith("f:"));
  const cards = isolated.filter((n) => n.id.startsWith("c:"));
  let bottom: number | null = connected.length > 0 ? graph.h : null;
  const rows = rowSlots(
    frames,
    startBelow(bottom),
    Math.max(graph.w, ROW_WIDTH),
  );
  if (frames.length > 0) bottom = extentOf(frames, rows).h;
  const grid = gridSlots(cards, startBelow(bottom), ARRANGE_COLUMNS);
  return new Map([...positions, ...rows, ...grid]);
}

/** Y where a new block starts: three gaps below the previous content, or 0 when there is none. */
function startBelow(bottom: number | null): number {
  return bottom === null ? 0 : bottom + GAP * 3;
}

/** Places items left to right, wrapping at `wrap`, keeping their previous order (y, then x). */
function rowSlots(items: TopNode[], top: number, wrap: number): Slots {
  const slots: Slots = new Map();
  let x = 0;
  let y = top;
  let rowH = 0;
  for (const item of sortByPosition(items)) {
    if (x > 0 && x + item.w > wrap) {
      x = 0;
      y += rowH + GAP;
      rowH = 0;
    }
    slots.set(item.id, { x: Math.round(x), y: Math.round(y) });
    x += item.w + GAP;
    rowH = Math.max(rowH, item.h);
  }
  return slots;
}

// ─────────────────────────── shared geometry ───────────────────────────

/** Grid of `columns` columns, cells sized to the largest item, starting at (0, top). */
function gridSlots<T extends Item>(
  items: T[],
  top: number,
  columns: number,
): Slots {
  const slots: Slots = new Map();
  if (items.length === 0) return slots;
  const cellW = Math.max(...items.map((i) => i.w));
  const cellH = Math.max(...items.map((i) => i.h));
  items.forEach((item, index) => {
    slots.set(item.id, {
      x: Math.round((index % columns) * (cellW + GAP)),
      y: Math.round(top + Math.floor(index / columns) * (cellH + GAP)),
    });
  });
  return slots;
}

/** Lays items out with dagre (LR) and shifts the result so its top-left is the origin. */
export function runDagre<T extends Item>(
  items: T[],
  edges: Edge[],
  flow: { nodesep: number; ranksep: number },
): Slots {
  if (items.length === 0) return new Map();
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", ...flow });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const item of items) {
    graph.setNode(item.id, { width: item.w, height: item.h });
  }
  for (const [from, to] of edges) graph.setEdge(from, to);
  dagre.layout(graph);
  const tops = items.map((item) => {
    const node = graph.node(item.id) as { x: number; y: number };
    return { id: item.id, x: node.x - item.w / 2, y: node.y - item.h / 2 };
  });
  const minX = Math.min(...tops.map((t) => t.x));
  const minY = Math.min(...tops.map((t) => t.y));
  return new Map(
    tops.map((t): [string, Pos] => [
      t.id,
      { x: Math.round(t.x - minX), y: Math.round(t.y - minY) },
    ]),
  );
}

/** Width and height reached by the given items at their slots (origin 0). */
function extentOf(items: Item[], slots: Slots): Size {
  let w = 0;
  let h = 0;
  for (const item of items) {
    const p = slots.get(item.id);
    if (!p) continue;
    w = Math.max(w, p.x + item.w);
    h = Math.max(h, p.y + item.h);
  }
  return { w, h };
}

/** Writes each frame's and loose card's final position, moving frame cards with their frame. */
function applyLayout(
  board: Board,
  layouts: FrameLayout[],
  positions: Slots,
): Board {
  const layoutById = new Map(
    layouts.map((l): [string, FrameLayout] => [l.frame.id, l]),
  );
  const frames = layouts.map(({ frame }) => {
    const pos = positions.get(frameKey(frame.id)) ?? frame;
    return { ...frame, x: Math.round(pos.x), y: Math.round(pos.y) };
  });
  const modules = board.modules.map((card) => {
    const layout = card.frameId ? layoutById.get(card.frameId) : undefined;
    if (layout) {
      const origin = positions.get(frameKey(layout.frame.id)) ?? layout.frame;
      const slot = layout.slots.get(card.id) ?? { x: 0, y: 0 };
      return {
        ...card,
        x: Math.round(origin.x + slot.x),
        y: Math.round(origin.y + slot.y),
      };
    }
    const pos = positions.get(cardKey(card.id));
    return pos ? { ...card, x: Math.round(pos.x), y: Math.round(pos.y) } : card;
  });
  return { ...board, frames, modules };
}
