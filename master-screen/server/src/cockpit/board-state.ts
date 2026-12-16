/**
 * Pure read helpers for the cockpit board: element states for the agent's
 * answers, the set of elements a write changed, and the board filter of
 * `get_board`. No state is written here.
 */
import type {
  Board,
  BoardFilter,
  BoardModule,
  ElementState,
  Frame,
  Rect,
} from "../../../shared/src/cockpit-types.js";
import { overlaps, slotOrder } from "./layout.js";

/** A card or a frame seen as one rectangle, with the frame link needed for overlap rules. */
type Item = { id: string; rect: Rect; frameId?: string };

function itemsOf(board: Board): Item[] {
  return [
    ...board.modules.map((m) => ({ id: m.id, rect: rectOf(m), frameId: m.frameId })),
    ...board.frames.map((f) => ({ id: f.id, rect: rectOf(f) })),
  ];
}

function rectOf(r: Rect): Rect {
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/** Ids of every other element the item intersects. A card and its own frame do not count, nor a frame and its own cards. */
function overlapIds(board: Board, self: Item): string[] {
  const result: string[] = [];
  for (const other of itemsOf(board)) {
    if (other.id === self.id) continue;
    if (self.frameId === other.id || other.frameId === self.id) continue;
    if (overlaps(self.rect, other.rect)) result.push(other.id);
  }
  return result;
}

/** 0-based slot of a card inside its frame, or undefined when it has no existing frame. */
function slotOf(board: Board, card: BoardModule): number | undefined {
  if (!card.frameId) return undefined;
  if (!board.frames.some((f) => f.id === card.frameId)) return undefined;
  const index = slotOrder(board, card.frameId).indexOf(card.id);
  return index === -1 ? undefined : index;
}

/** The state of the given cards and frames, in the order of `ids`. Unknown ids are skipped. */
export function elementStates(
  board: Board,
  ids: string[],
  resolveTitle: (module: BoardModule) => string,
): ElementState[] {
  const states: ElementState[] = [];
  for (const id of ids) {
    const card = board.modules.find((m) => m.id === id);
    if (card) {
      const self: Item = { id: card.id, rect: rectOf(card), frameId: card.frameId };
      const state: ElementState = {
        id: card.id,
        type: "card",
        kind: card.kind,
        title: resolveTitle(card),
        x: Math.round(card.x),
        y: Math.round(card.y),
        w: Math.round(card.w),
        h: Math.round(card.h),
        overlaps: overlapIds(board, self),
      };
      if (card.frameId) state.frameId = card.frameId;
      const slot = slotOf(board, card);
      if (slot !== undefined) state.slot = slot;
      if (card.pinned) state.pinned = true;
      states.push(state);
      continue;
    }
    const frame = board.frames.find((f) => f.id === id);
    if (frame) {
      states.push({
        id: frame.id,
        type: "frame",
        title: frame.title,
        x: Math.round(frame.x),
        y: Math.round(frame.y),
        w: Math.round(frame.w),
        h: Math.round(frame.h),
        overlaps: overlapIds(board, { id: frame.id, rect: rectOf(frame) }),
        cardIds: slotOrder(board, frame.id),
      });
    }
  }
  return states;
}

/** Whether a card or frame id is in the board after the write but was changed by it (geometry, frame or slot). */
function changedBetween(before: Board, after: Board, id: string): boolean {
  const oldCard = before.modules.find((m) => m.id === id);
  const newCard = after.modules.find((m) => m.id === id);
  if (newCard) {
    if (!oldCard) return true;
    return (
      oldCard.x !== newCard.x ||
      oldCard.y !== newCard.y ||
      oldCard.w !== newCard.w ||
      oldCard.h !== newCard.h ||
      oldCard.frameId !== newCard.frameId ||
      slotOf(before, oldCard) !== slotOf(after, newCard)
    );
  }
  const oldFrame = before.frames.find((f) => f.id === id);
  const newFrame = after.frames.find((f) => f.id === id);
  if (!newFrame) return false;
  if (!oldFrame) return true;
  return (
    oldFrame.x !== newFrame.x ||
    oldFrame.y !== newFrame.y ||
    oldFrame.w !== newFrame.w ||
    oldFrame.h !== newFrame.h
  );
}

/**
 * Ids present in `after` that the call named, followed by every other card and
 * frame of `after` whose geometry, frame or slot differs from `before`.
 * Removed ids are left out; no id appears twice.
 */
export function diffChanged(before: Board, after: Board, named: string[]): string[] {
  const present = new Set<string>([
    ...after.modules.map((m) => m.id),
    ...after.frames.map((f) => f.id),
  ]);
  const result: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    result.push(id);
  };
  for (const id of named) {
    if (present.has(id)) push(id);
  }
  for (const card of after.modules) {
    if (changedBetween(before, after, card.id)) push(card.id);
  }
  for (const frame of after.frames) {
    if (changedBetween(before, after, frame.id)) push(frame.id);
  }
  return result;
}

/** Cards and frames of the board that match every given filter (AND). Unknown ids are reported in `unknown`. */
export function filterBoard(
  board: Board,
  filter: BoardFilter,
): { cardIds: string[]; frameIds: string[]; unknown: string[] } {
  if (filter.area && (filter.area.w <= 0 || filter.area.h <= 0)) {
    throw new Error("Area non valida: larghezza e altezza devono essere positive");
  }
  const unknown: string[] = [];
  let cards: BoardModule[] = [...board.modules];
  let frames: Frame[] = [...board.frames];

  if (filter.frames) {
    const wanted = new Set(filter.frames);
    for (const id of filter.frames) {
      if (!board.frames.some((f) => f.id === id)) unknown.push(id);
    }
    frames = frames.filter((f) => wanted.has(f.id));
    cards = cards.filter((c) => c.frameId !== undefined && wanted.has(c.frameId));
  }

  if (filter.ids) {
    const wanted = new Set(filter.ids);
    for (const id of filter.ids) {
      const known =
        board.modules.some((m) => m.id === id) || board.frames.some((f) => f.id === id);
      if (!known) unknown.push(id);
    }
    cards = cards.filter((c) => wanted.has(c.id));
    frames = frames.filter((f) => wanted.has(f.id));
  }

  if (filter.kind) {
    const wanted = new Set<string>(filter.kind);
    cards = cards.filter((c) => wanted.has(c.kind));
    // Frames never match a kind filter.
    frames = [];
  }

  if (filter.area) {
    const area = filter.area;
    cards = cards.filter((c) => overlaps(rectOf(c), area));
    frames = frames.filter((f) => overlaps(rectOf(f), area));
  }

  return {
    cardIds: cards.map((c) => c.id),
    frameIds: frames.map((f) => f.id),
    unknown,
  };
}
