/**
 * Pure layout modes for the cockpit board: row, column, grid, flow and tree
 * placement of a set of boxes, plus card sizing and the extent of a placement.
 * No board access: callers pass sizes and receive positions.
 */
import dagre from "@dagrejs/dagre";
import { defaultSize } from "./layout.js";
import type { ModuleKind } from "../../../shared/src/cockpit-types.js";

export type Box = { id: string; w: number; h: number };
export type Pos = { x: number; y: number };
export type Align = "start" | "center" | "end";

/** Offset of a box of size `size` inside a slot of size `slot` on one axis. */
function alignOffset(slot: number, size: number, align: Align): number {
  if (align === "center") return (slot - size) / 2;
  if (align === "end") return slot - size;
  return 0;
}

function round(pos: Pos): Pos {
  return { x: Math.round(pos.x), y: Math.round(pos.y) };
}

/** Items left to right in the given order, aligned on the vertical axis to the tallest. */
export function row(
  items: Box[],
  origin: Pos,
  gap: number,
  align: Align,
): Map<string, Pos> {
  const out = new Map<string, Pos>();
  const maxH = Math.max(0, ...items.map((i) => i.h));
  let x = origin.x;
  for (const item of items) {
    const y = origin.y + alignOffset(maxH, item.h, align);
    out.set(item.id, round({ x, y }));
    x += item.w + gap;
  }
  return out;
}

/** Items top to bottom in the given order, aligned on the horizontal axis to the widest. */
export function column(
  items: Box[],
  origin: Pos,
  gap: number,
  align: Align,
): Map<string, Pos> {
  const out = new Map<string, Pos>();
  const maxW = Math.max(0, ...items.map((i) => i.w));
  let y = origin.y;
  for (const item of items) {
    const x = origin.x + alignOffset(maxW, item.w, align);
    out.set(item.id, round({ x, y }));
    y += item.h + gap;
  }
  return out;
}

/**
 * Row-major grid of `cols` columns. Cells are as wide as the widest item and
 * each row is as tall as its tallest item; items are aligned inside their cell.
 */
export function grid(
  items: Box[],
  origin: Pos,
  gap: number,
  align: Align,
  cols: number,
): Map<string, Pos> {
  const out = new Map<string, Pos>();
  if (items.length === 0) return out;
  const columns = Math.max(1, Math.floor(cols));
  const cellW = Math.max(...items.map((i) => i.w));
  let rowTop = origin.y;
  for (let start = 0; start < items.length; start += columns) {
    const line = items.slice(start, start + columns);
    const cellH = Math.max(...line.map((i) => i.h));
    line.forEach((item, col) => {
      const cellX = origin.x + col * (cellW + gap);
      out.set(
        item.id,
        round({
          x: cellX + alignOffset(cellW, item.w, align),
          y: rowTop + alignOffset(cellH, item.h, align),
        }),
      );
    });
    rowTop += cellH + gap;
  }
  return out;
}

/**
 * Like row, but wraps to a new line when the next item's right edge would pass
 * origin.x + width. Each line is as tall as its tallest item. An item wider
 * than width sits alone on its line.
 */
export function flow(
  items: Box[],
  origin: Pos,
  gap: number,
  align: Align,
  width: number,
): Map<string, Pos> {
  const out = new Map<string, Pos>();
  const lines: Box[][] = [];
  let current: Box[] = [];
  let cursorX = origin.x;
  for (const item of items) {
    if (current.length > 0 && cursorX + item.w > origin.x + width) {
      lines.push(current);
      current = [];
      cursorX = origin.x;
    }
    current.push(item);
    cursorX += item.w + gap;
  }
  if (current.length > 0) lines.push(current);

  let lineTop = origin.y;
  for (const line of lines) {
    const lineH = Math.max(...line.map((i) => i.h));
    let x = origin.x;
    for (const item of line) {
      const y = lineTop + alignOffset(lineH, item.h, align);
      out.set(item.id, round({ x, y }));
      x += item.w + gap;
    }
    lineTop += lineH + gap;
  }
  return out;
}

/**
 * Ranks the linked items top to bottom with dagre, with `gap` as the spacing
 * between nodes and ranks. Items without links go in a row below the tree.
 * With no usable edge, every item goes in a row and `noLinks` is true.
 * Loops are broken by dagre's acyclic pass, so they do not hang the layout.
 */
export function tree(
  items: Box[],
  edges: { from: string; to: string }[],
  origin: Pos,
  gap: number,
): { positions: Map<string, Pos>; noLinks: boolean } {
  const ids = new Set(items.map((i) => i.id));
  const usable = edges.filter(
    (e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to,
  );
  if (usable.length === 0) {
    return {
      positions: row(items, origin, gap, "start"),
      noLinks: true,
    };
  }

  const linked = new Set(usable.flatMap((e) => [e.from, e.to]));
  const treeItems = items.filter((i) => linked.has(i.id));
  const loose = items.filter((i) => !linked.has(i.id));

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "TB", nodesep: gap, ranksep: gap });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const item of treeItems) {
    graph.setNode(item.id, { width: item.w, height: item.h });
  }
  for (const e of usable) graph.setEdge(e.from, e.to);
  dagre.layout(graph);

  const tops = treeItems.map((item) => {
    const node = graph.node(item.id) as { x: number; y: number };
    return {
      id: item.id,
      w: item.w,
      h: item.h,
      x: node.x - item.w / 2,
      y: node.y - item.h / 2,
    };
  });
  const minX = Math.min(...tops.map((t) => t.x));
  const minY = Math.min(...tops.map((t) => t.y));
  const maxBottom = Math.max(...tops.map((t) => t.y - minY + t.h));

  const positions = new Map<string, Pos>();
  for (const t of tops) {
    positions.set(
      t.id,
      round({ x: origin.x + (t.x - minX), y: origin.y + (t.y - minY) }),
    );
  }
  const looseTop = { x: origin.x, y: origin.y + maxBottom + gap };
  for (const [id, pos] of row(loose, looseTop, gap, "start")) {
    positions.set(id, pos);
  }
  return { positions, noLinks: false };
}

/** Sizes to use for a set of cards: unchanged, the largest size, or each kind's default. */
export function sizeFor(
  cardSize: "keep" | "uniform" | "fit",
  items: (Box & { kind?: string })[],
): Box[] {
  if (cardSize === "uniform") {
    const w = Math.max(0, ...items.map((i) => i.w));
    const h = Math.max(0, ...items.map((i) => i.h));
    return items.map((i) => ({ id: i.id, w, h }));
  }
  if (cardSize === "fit") {
    return items.map((i) => {
      if (!i.kind) return { id: i.id, w: i.w, h: i.h };
      const size = defaultSize(i.kind as ModuleKind);
      return { id: i.id, w: size.w, h: size.h };
    });
  }
  return items.map((i) => ({ id: i.id, w: i.w, h: i.h }));
}

/** Bounding box of the placed items (items without a position are skipped). */
export function extentOf(
  items: Box[],
  positions: Map<string, Pos>,
): { x: number; y: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of items) {
    const pos = positions.get(item.id);
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + item.w);
    maxY = Math.max(maxY, pos.y + item.h);
  }
  if (minX === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
  return {
    x: Math.round(minX),
    y: Math.round(minY),
    w: Math.round(maxX - minX),
    h: Math.round(maxY - minY),
  };
}

/** A placed rectangle: a box with its position on the board. */
export type Placed = { id: string; x: number; y: number; w: number; h: number };
export type Edge = "left" | "center" | "right" | "top" | "middle" | "bottom";

/** Moves every item by dx, dy. */
export function offset(items: Placed[], dx: number, dy: number): Map<string, Pos> {
  const out = new Map<string, Pos>();
  for (const item of items) {
    out.set(item.id, round({ x: item.x + dx, y: item.y + dy }));
  }
  return out;
}

/**
 * Aligns every item to an edge or center of the bounding box of the set. The
 * coordinate on the other axis is kept.
 */
export function alignTo(items: Placed[], edge: Edge): Map<string, Pos> {
  const out = new Map<string, Pos>();
  if (items.length === 0) return out;
  const minX = Math.min(...items.map((i) => i.x));
  const maxX = Math.max(...items.map((i) => i.x + i.w));
  const minY = Math.min(...items.map((i) => i.y));
  const maxY = Math.max(...items.map((i) => i.y + i.h));
  for (const item of items) {
    let x = item.x;
    let y = item.y;
    if (edge === "left") x = minX;
    else if (edge === "right") x = maxX - item.w;
    else if (edge === "center") x = (minX + maxX) / 2 - item.w / 2;
    else if (edge === "top") y = minY;
    else if (edge === "bottom") y = maxY - item.h;
    else y = (minY + maxY) / 2 - item.h / 2;
    out.set(item.id, round({ x, y }));
  }
  return out;
}

/**
 * Spreads at least three items so that the gaps between neighbours are equal.
 * The first and last items (by position on the axis) keep their place; the
 * middle items keep their order. Overlapping items give negative gaps.
 */
export function distribute(
  items: Placed[],
  axis: "horizontal" | "vertical",
): Map<string, Pos> {
  if (items.length < 3) {
    throw new Error("Servono almeno tre elementi per distribuire");
  }
  const horizontal = axis === "horizontal";
  const start = (i: Placed) => (horizontal ? i.x : i.y);
  const size = (i: Placed) => (horizontal ? i.w : i.h);
  const sorted = [...items].sort((a, b) => start(a) - start(b));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const middle = sorted.slice(1, -1);

  const free =
    start(last) -
    (start(first) + size(first)) -
    middle.reduce((sum, i) => sum + size(i), 0);
  const gap = free / (sorted.length - 1);

  const out = new Map<string, Pos>();
  const place = (item: Placed, at: number) => {
    out.set(
      item.id,
      round(horizontal ? { x: at, y: item.y } : { x: item.x, y: at }),
    );
  };
  place(first, start(first));
  let cursor = start(first) + size(first);
  for (const item of middle) {
    cursor += gap;
    place(item, cursor);
    cursor += size(item);
  }
  place(last, start(last));
  return out;
}
