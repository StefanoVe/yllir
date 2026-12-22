import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CockpitStore } from "./store.js";
import { CockpitBus } from "./bus.js";
import {
  COCKPIT_TOOL_NAMES,
  apply,
  createCockpitTools,
  tool,
  withResult,
  type ToolContext,
} from "./tools.js";
import { boardTools } from "./board-tools.js";
import { LayoutsStore } from "./layouts-store.js";
import { CockpitLive } from "./live.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { fakeKindOf } from "./fake-ports.js";
import { createResolver } from "./resolvers.js";
import { FRAME_HEADER, FRAME_PAD, GAP, slotOrder } from "./layout.js";
import type { Board, BoardModule, Frame } from "../../../shared/src/cockpit-types.js";
import type { Detail } from "./ports.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

const MIXED = "Disponi carte oppure riquadri, non entrambi";

/** A store with one session, a fake archive and the cockpit tools bound to them. */
async function setup(docs: Map<string, Detail> = new Map()) {
  root = await mkdtemp(path.join(tmpdir(), "board-tools-"));
  const store = new CockpitStore(root);
  const session = await store.create({
    title: "Test",
    provider: "claude",
    model: "fake",
  });
  const fake = createFakeFramework();
  const live = new CockpitLive(store, fake.framework);
  await live.ensure(session.id);
  const categories = {
    kindOf: fakeKindOf,
    folderFor: (kind: "npc" | "enemy" | "item" | "location") =>
      ({ npc: "NPCs", enemy: "Enemies", item: "Items", location: "World" })[kind],
    playersFolder: () => "Players",
  };
  const tracks = new Map();
  const resolve = createResolver({
    archive: { docs },
    maps: () => [],
    tracks,
  });
  const bus = new CockpitBus(1000);
  const deps = {
    store,
    archive: { docs, search: () => ({ hits: [], total: 0 }) },
    maps: () => [],
    tracks,
    getPlotGraph: () => ({
      source: "",
      nodes: [],
      groups: [],
      edges: [],
      unresolved: [],
    }),
    resolve,
    bus,
    categories,
    live,
    music: {
      search: async () => [],
      request: async () => ({ ok: true }),
    } as never,
  };
  const tools = createCockpitTools(deps);
  const context: ToolContext = {
    sessionId: session.id,
    turnId: "turn-1",
    tools: COCKPIT_TOOL_NAMES,
    onActivity: () => {},
    setGroupId(id) {
      context.groupId = id;
    },
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    const found = tools.find((item) => item.name === name)!;
    return found.handler(args, context);
  };
  /** Parses the JSON text of a successful tool result. */
  const json = (result: { content: { text: string }[] }) =>
    JSON.parse(result.content[0]!.text);
  const board = async (): Promise<Board> =>
    (await store.get(session.id)).state.board;
  return {
    store,
    session,
    deps,
    context,
    call,
    json,
    board,
    async close() {
      bus.close();
      await store.close();
    },
  };
}

type Harness = Awaited<ReturnType<typeof setup>>;

/** Creates a frame with the given title and returns its id. */
async function makeFrame(h: Harness, title: string): Promise<string> {
  return h.json(await h.call("board_frame", { title })).items[0].id as string;
}

/** Places note cards (optionally in a frame, with a width, pinned) and returns their ids in order. */
async function notes(
  h: Harness,
  items: { text: string; frame?: string; w?: number; h?: number; pinned?: boolean }[],
): Promise<string[]> {
  const placed = h.json(
    await h.call("board_place", {
      cards: items.map((item) => ({
        kind: "note",
        text: item.text,
        reason: "test",
        ...(item.frame ? { frame: item.frame } : {}),
        ...(item.w !== undefined ? { w: item.w } : {}),
        ...(item.h !== undefined ? { h: item.h } : {}),
        ...(item.pinned ? { pinned: true } : {}),
      })),
    }),
  ).items;
  return placed.map((entry: { id: string }) => entry.id);
}

const cardOf = (board: Board, id: string): BoardModule => board.modules.find((m) => m.id === id)!;
const frameOf = (board: Board, id: string): Frame => board.frames.find((f) => f.id === id)!;

test("board_layout di un riquadro in riga: le carte stanno su una riga dentro il riquadro, che cresce", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Taverna");
  const ids = await notes(h, [1, 2, 3, 4].map((n) => ({ text: `Carta ${n}`, frame })));
  const before = frameOf(await h.board(), frame);
  const result = await h.call("board_layout", { frame, mode: "row" });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const after = frameOf(board, frame);
  const cards = ids.map((id) => cardOf(board, id));
  expect(new Set(cards.map((c) => c.y)).size).toBe(1);
  expect(after.w > before.w).toBe(true);
  for (const card of cards) {
    expect(card.x + card.w + FRAME_PAD <= after.x + after.w).toBe(true);
    expect(card.y >= after.y + FRAME_HEADER).toBe(true);
  }
  await h.close();
});

test("board_layout grid con cols 2 su 5 carte: tre righe, ordine mantenuto", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Scena");
  const ids = await notes(h, [1, 2, 3, 4, 5].map((n) => ({ text: `N${n}`, frame })));
  const order = slotOrder(await h.board(), frame);
  const result = await h.call("board_layout", { frame, mode: "grid", cols: 2 });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const cards = order.map((id) => cardOf(board, id));
  expect(new Set(cards.map((c) => c.y)).size).toBe(3);
  expect(cards[0]!.y).toBe(cards[1]!.y);
  expect(cards[2]!.x).toBe(cards[0]!.x);
  expect(cards[4]!.x).toBe(cards[0]!.x);
  expect(cards[1]!.x > cards[0]!.x).toBe(true);
  expect(cards.every((c, index) => ids.includes(c.id) && c.id === order[index])).toBe(true);
  await h.close();
});

test("board_layout frame: grid con cols 2 riduce il riquadro a quanto serve alle sue carte (FR-014)", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Locanda");
  const ids = await notes(h, [1, 2, 3, 4].map((n) => ({ text: `L${n}`, frame })));
  // One row of 3 plus 1: the frame grows to hold three columns.
  await h.call("board_layout", { frame, mode: "grid", cols: 3 });
  const result = await h.call("board_layout", { frame, mode: "grid", cols: 2 });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const after = frameOf(board, frame);
  const order = slotOrder(board, frame);
  const cards = order.map((id) => cardOf(board, id));
  expect(ids.every((id) => order.includes(id))).toBe(true);
  // Two columns: the frame is the padding, two card widths, the gap and the padding.
  expect(after.w).toBe(FRAME_PAD + cards[0]!.w + GAP + cards[1]!.w + FRAME_PAD);
  // Two rows of four cards: header, the two row heights, the gap and the bottom padding.
  expect(after.h).toBe(FRAME_HEADER + cards[0]!.h + GAP + cards[2]!.h + FRAME_PAD);
  expect(after.x).toBe(frameOf(await h.board(), frame).x);
  expect(after.y).toBe(frameOf(await h.board(), frame).y);
  await h.close();
});

test("board_layout frame: row di un riquadro con quattro carte lo allarga a quattro colonne", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Mercato");
  await notes(h, [1, 2, 3, 4].map((n) => ({ text: `M${n}`, frame })));
  await h.call("board_layout", { frame, mode: "grid", cols: 2 });
  const result = await h.call("board_layout", { frame, mode: "row" });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const after = frameOf(board, frame);
  const cards = slotOrder(board, frame).map((id) => cardOf(board, id));
  expect(new Set(cards.map((c) => c.y)).size).toBe(1);
  expect(after.w).toBe(FRAME_PAD + cards.reduce((sum, c) => sum + c.w, 0) + GAP * 3 + FRAME_PAD);
  expect(after.h).toBe(FRAME_HEADER + Math.max(...cards.map((c) => c.h)) + FRAME_PAD);
  await h.close();
});

test("board_layout ids: il primo id va nel posto d'origine del riquadro e l'ordine è quello dato", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Ordine");
  const ids = await notes(h, [1, 2, 3].map((n) => ({ text: `O${n}`, frame })));
  const wanted = [...ids].reverse();
  const current = frameOf(await h.board(), frame);
  const result = await h.call("board_layout", {
    frame,
    mode: "row",
    ids: wanted,
  });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const first = cardOf(board, wanted[0]!);
  expect(first.x).toBe(current.x + FRAME_PAD);
  expect(first.y).toBe(current.y + FRAME_HEADER);
  expect(cardOf(board, wanted[1]!).x > first.x).toBe(true);
  expect(cardOf(board, wanted[2]!).x > cardOf(board, wanted[1]!).x).toBe(true);
  await h.close();
});

test("board_layout flow va a capo oltre width", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Flusso");
  const ids = await notes(h, [1, 2, 3, 4, 5].map((n) => ({ text: `F${n}`, frame, w: 300, h: 120 })));
  const width = 2 * 300 + GAP + 1;
  const result = await h.call("board_layout", { frame, mode: "flow", width });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const ys = new Set(ids.map((id) => cardOf(board, id).y));
  expect(ys.size).toBe(3);
  await h.close();
});

test("board_layout column con align center centra le carte più strette", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Colonna");
  const [wide, narrow, wide2] = await notes(h, [
    { text: "Larga", frame, w: 400, h: 120 },
    { text: "Stretta", frame, w: 240, h: 120 },
    { text: "Larga due", frame, w: 400, h: 120 },
  ]);
  const result = await h.call("board_layout", {
    frame,
    mode: "column",
    align: "center",
  });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const left = cardOf(board, wide!).x;
  expect(cardOf(board, wide2!).x).toBe(left);
  expect(cardOf(board, narrow!).x).toBe(left + (400 - 240) / 2);
  expect(cardOf(board, narrow!).y > cardOf(board, wide!).y).toBe(true);
  await h.close();
});

test("board_layout con cards: le carte di due riquadri in riga mantengono ciascuna il proprio riquadro", async () => {
  const h = await setup();
  const frameA = await makeFrame(h, "Riquadro A");
  const frameB = await makeFrame(h, "Riquadro B");
  const [a1, a2] = await notes(h, [
    { text: "A1", frame: frameA },
    { text: "A2", frame: frameA },
  ]);
  const [b1] = await notes(h, [{ text: "B1", frame: frameB }]);
  const result = await h.call("board_layout", {
    cards: [a1, b1, a2],
    mode: "row",
  });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  expect(cardOf(board, a1!).frameId).toBe(frameA);
  expect(cardOf(board, a2!).frameId).toBe(frameA);
  expect(cardOf(board, b1!).frameId).toBe(frameB);
  const xs = [a1!, b1!, a2!].map((id) => cardOf(board, id).x);
  expect(xs[0]! < xs[1]! && xs[1]! < xs[2]!).toBe(true);
  await h.close();
});

test("board_layout con frames: column impila i riquadri e sposta le carte di ciascuno con lo stesso delta", async () => {
  const h = await setup();
  const frameA = await makeFrame(h, "Primo");
  const frameB = await makeFrame(h, "Secondo");
  const [a1, a2] = await notes(h, [
    { text: "P1", frame: frameA },
    { text: "P2", frame: frameA },
  ]);
  const [b1] = await notes(h, [{ text: "S1", frame: frameB }]);
  const relBefore = async () => {
    const board = await h.board();
    const rel = (cardId: string, frameId: string) => ({
      dx: cardOf(board, cardId).x - frameOf(board, frameId).x,
      dy: cardOf(board, cardId).y - frameOf(board, frameId).y,
    });
    return [rel(a1!, frameA), rel(a2!, frameA), rel(b1!, frameB)];
  };
  const relativeBefore = await relBefore();
  const firstBefore = frameOf(await h.board(), frameA);
  const result = await h.call("board_layout", {
    frames: [frameA, frameB],
    mode: "column",
  });
  expect(result.isError).toBeUndefined();
  const board = await h.board();
  const a = frameOf(board, frameA);
  const b = frameOf(board, frameB);
  expect(a.x).toBe(firstBefore.x);
  expect(a.y).toBe(firstBefore.y);
  expect(b.x).toBe(a.x);
  expect(b.y).toBe(a.y + a.h + GAP);
  expect(await relBefore()).toEqual(relativeBefore);
  await h.close();
});

test("board_layout tree: con collegamenti a→b e a→c, b e c stanno sotto a", async () => {
  const h = await setup();
  const [a, b, c] = await notes(h, [
    { text: "Radice" },
    { text: "Ramo uno" },
    { text: "Ramo due" },
  ]);
  await h.call("board_link", { links: [{ from: a, to: b }, { from: a, to: c }] });
  const result = await h.call("board_layout", {
    cards: [b, c, a],
    mode: "tree",
  });
  expect(result.isError).toBeUndefined();
  expect(result.content[0]!.text.includes("Nessun collegamento")).toBe(false);
  const board = await h.board();
  expect(cardOf(board, b!).y > cardOf(board, a!).y).toBe(true);
  expect(cardOf(board, c!).y > cardOf(board, a!).y).toBe(true);
  expect(cardOf(board, b!).y).toBe(cardOf(board, c!).y);
  await h.close();
});

test("board_layout tree senza collegamenti risponde con la nota e dispone in riga", async () => {
  const h = await setup();
  const [x, y] = await notes(h, [{ text: "Uno" }, { text: "Due" }]);
  const result = await h.json(
    await h.call("board_layout", { cards: [x, y], mode: "tree" }),
  );
  expect(result.note).toBe("Nessun collegamento tra questi elementi: disposti in riga");
  const board = await h.board();
  expect(cardOf(board, x!).y).toBe(cardOf(board, y!).y);
  await h.close();
});

test("board_layout non sposta le carte fissate e le elenca in skipped", async () => {
  const h = await setup();
  const [fixed, other, third] = await notes(h, [
    { text: "Fissa", pinned: true, w: 240, h: 120 },
    { text: "Libera" },
    { text: "Terza" },
  ]);
  const before = cardOf(await h.board(), fixed!);
  const result = await h.json(
    await h.call("board_layout", {
      cards: [fixed, other, third],
      mode: "row",
      origin: { x: before.x + 1000, y: before.y + 1000 },
    }),
  );
  expect(result.skipped).toEqual([{ id: fixed, reason: "pinned" }]);
  const after = cardOf(await h.board(), fixed!);
  expect(after.x).toBe(before.x);
  expect(after.y).toBe(before.y);
  expect(cardOf(await h.board(), other!).x).toBe(before.x + 1000);
  await h.close();
});

test("board_layout rifiuta carte e riquadri insieme", async () => {
  const h = await setup();
  const frame = await makeFrame(h, "Misto");
  const [card] = await notes(h, [{ text: "Carta" }]);
  const before = JSON.stringify(await h.board());
  const cardsWithFrame = await h.call("board_layout", {
    cards: [card, frame],
    mode: "row",
  });
  expect(cardsWithFrame.isError).toBe(true);
  expect(cardsWithFrame.content[0]!.text).toContain(MIXED);
  const framesWithCard = await h.call("board_layout", {
    frames: [frame, card],
    mode: "row",
  });
  expect(framesWithCard.isError).toBe(true);
  expect(framesWithCard.content[0]!.text).toContain(MIXED);
  expect(JSON.stringify(await h.board())).toBe(before);
  await h.close();
});

test("board_layout con un risultato più grande del limite viene rifiutato senza toccare la scrivania", async () => {
  const h = await setup();
  const ids = await notes(h, [1, 2, 3, 4, 5, 6].map((n) => ({ text: `Alta ${n}`, w: 300, h: 4000 })));
  const before = JSON.stringify(await h.board());
  const result = await h.call("board_layout", {
    cards: ids,
    mode: "grid",
    cols: 1,
  });
  expect(result.isError).toBe(true);
  expect(result.content[0]!.text).toContain("20000");
  expect(result.content[0]!.text).toContain("cardSize");
  expect(JSON.stringify(await h.board())).toBe(before);
  await h.close();
});

test("board_layout non cambia la marca della carta di un documento riservato al master", async () => {
  const doc: Detail = {
    path: "NPCs/Segreto.md",
    title: "Segreto",
    category: "NPCs",
    area: "Shuren",
    scope: "Campagna",
    master: true,
    raw: "# Segreto\n\nTesto riservato.",
    html: "",
    headings: [],
  };
  const h = await setup(new Map([[doc.path, doc]]));
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: doc.path, reason: "test" },
        { kind: "note", text: "Accanto", reason: "test" },
      ],
    }),
  ).items;
  const secret = placed[0].id as string;
  const other = placed[1].id as string;
  const refBefore = cardOf(await h.board(), secret).ref;
  const result = await h.call("board_layout", {
    cards: [secret, other],
    mode: "row",
  });
  expect(result.isError).toBeUndefined();
  expect(cardOf(await h.board(), secret).ref).toEqual(refBefore);
  await h.close();
});

test("board_layout: changed coincide con get_board per gli id toccati", async () => {
  const h = await setup();
  const ids = await notes(h, [{ text: "Uno" }, { text: "Due" }, { text: "Tre" }]);
  const result = h.json(
    await h.call("board_layout", { cards: ids, mode: "row", gap: 40 }),
  );
  const read = h.json(await h.call("get_board", { ids }));
  expect(result.changed.length).toBe(ids.length);
  for (const state of result.changed) {
    expect(read.cards).toContainEqual(state);
  }
  await h.close();
});

/** Calls one of the group tools (board_offset, board_align, board_distribute) from boardTools directly. */
async function group(h: Harness, name: string, args: Record<string, unknown>) {
  const found = boardTools(h.deps, { tool, apply, withResult }).find(
    (item) => item.name === name,
  )!;
  return found.handler(args, h.context);
}

/** Creates a frame at an exact place and returns its id. */
async function frameAt(h: Harness, title: string, x: number, y: number): Promise<string> {
  const created = h.json(await h.call("board_frame", { title, x, y, w: 320, h: 240 }));
  return created.items[0].id as string;
}

test("board_offset sposta carte sciolte e un riquadro, e le carte del riquadro vanno con lui", async () => {
  const h = await setup();
  const frame = await frameAt(h, "Taverna", 100, 100);
  const [inside, a, b] = await notes(h, [
    { text: "Dentro", frame },
    { text: "A" },
    { text: "B" },
  ]);
  const before = await h.board();
  const result = h.json(
    await group(h, "board_offset", { ids: [a, b, frame], dx: 120, dy: -30 }),
  );
  expect(result.failed).toEqual([]);
  const after = await h.board();
  expect(frameOf(after, frame!).x).toBe(frameOf(before, frame!).x + 120);
  expect(frameOf(after, frame!).y).toBe(frameOf(before, frame!).y - 30);
  expect(cardOf(after, inside!).x).toBe(cardOf(before, inside!).x + 120);
  expect(cardOf(after, inside!).y).toBe(cardOf(before, inside!).y - 30);
  expect(cardOf(after, a!).x).toBe(cardOf(before, a!).x + 120);
  expect(cardOf(after, b!).y).toBe(cardOf(before, b!).y - 30);
  await h.close();
});

test("board_offset: una carta spostata oltre il bordo del riquadro resta nel riquadro, che si allarga", async () => {
  const h = await setup();
  const frame = await frameAt(h, "Scena", 100, 100);
  const [card] = await notes(h, [{ text: "Dentro", frame }]);
  const beforeBoard = await h.board();
  const cardBefore = cardOf(beforeBoard, card!);
  const frameBefore = frameOf(beforeBoard, frame!);
  const result = h.json(await group(h, "board_offset", { ids: [card], dx: 900, dy: 0 }));
  expect(result.changed.map((state: { id: string }) => state.id)).toContain(frame);
  const after = await h.board();
  const moved = cardOf(after, card!);
  expect(moved.frameId).toBe(frame);
  expect(moved.x).toBe(cardBefore.x + 900);
  const grown = frameOf(after, frame!);
  expect(grown.w).toBeGreaterThan(frameBefore.w);
  expect(grown.x + grown.w).toBeGreaterThanOrEqual(moved.x + moved.w);
  await h.close();
});

test("board_align left: tre riquadri vanno sul bordo sinistro del gruppo", async () => {
  const h = await setup();
  const a = await frameAt(h, "A", 100, 100);
  const b = await frameAt(h, "B", 400, 300);
  const c = await frameAt(h, "C", 250, 600);
  const before = await h.board();
  const leftmost = Math.min(...[a, b, c].map((id) => frameOf(before, id!).x));
  const result = h.json(await group(h, "board_align", { ids: [a, b, c], edge: "left" }));
  expect(result.failed).toEqual([]);
  const after = await h.board();
  for (const id of [a, b, c]) expect(frameOf(after, id!).x).toBe(leftmost);
  await h.close();
});

test("board_align middle: le carte di altezza diversa hanno lo stesso centro verticale", async () => {
  const h = await setup();
  const ids = await notes(h, [
    { text: "Alta", h: 120 },
    { text: "Bassa", h: 200 },
    { text: "Media", h: 160 },
  ]);
  const before = await h.board();
  const tops = ids.map((id) => cardOf(before, id!));
  const center = (Math.min(...tops.map((c) => c.y)) + Math.max(...tops.map((c) => c.y + c.h))) / 2;
  const result = h.json(await group(h, "board_align", { ids, edge: "middle" }));
  expect(result.failed).toEqual([]);
  const after = await h.board();
  for (const id of ids) {
    const card = cardOf(after, id!);
    expect(Math.abs(card.y + card.h / 2 - center)).toBeLessThanOrEqual(1);
    expect(card.h).toBe(cardOf(before, id!).h);
  }
  await h.close();
});

test("board_distribute vertical di 4 carte: gli spazi tra le carte diventano uguali", async () => {
  const h = await setup();
  const ids = await notes(h, [
    { text: "Uno", h: 120 },
    { text: "Due", h: 160 },
    { text: "Tre", h: 100 },
    { text: "Quattro", h: 140 },
  ]);
  const before = await h.board();
  const sorted = ids.map((id) => cardOf(before, id!)).sort((p, q) => p.y - q.y);
  const result = h.json(await group(h, "board_distribute", { ids, axis: "vertical" }));
  expect(result.failed).toEqual([]);
  const after = await h.board();
  const placed = sorted.map((c) => cardOf(after, c.id));
  expect(placed[0]!.y).toBe(sorted[0]!.y);
  expect(placed[3]!.y).toBe(sorted[3]!.y);
  const gaps = [0, 1, 2].map((i) => placed[i + 1]!.y - (placed[i]!.y + placed[i]!.h));
  expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
  await h.close();
});

test("board_distribute con due id è rifiutato dallo schema", async () => {
  const h = await setup();
  const [a, b] = await notes(h, [{ text: "A" }, { text: "B" }]);
  const result = await group(h, "board_distribute", { ids: [a, b], axis: "horizontal" });
  expect(result.isError).toBe(true);
  await h.close();
});

test("board_distribute con tre id di cui una fissata: il minimo di tre si controlla dopo aver tolto le fissate", async () => {
  const h = await setup();
  const [a, pinned, c] = await notes(h, [
    { text: "A" },
    { text: "Fissa", pinned: true },
    { text: "C" },
  ]);
  const before = JSON.stringify(await h.board());
  const result = await group(h, "board_distribute", { ids: [a, pinned, c], axis: "vertical" });
  expect(result.isError).toBe(true);
  expect(result.content[0]!.text).toContain("Servono almeno tre elementi per distribuire");
  expect(JSON.stringify(await h.board())).toBe(before);
  await h.close();
});

test("board_offset non sposta le carte fissate e le elenca in skipped", async () => {
  const h = await setup();
  const [fixed, other] = await notes(h, [
    { text: "Fissa", pinned: true, w: 240, h: 120 },
    { text: "Libera" },
  ]);
  const before = await h.board();
  const result = h.json(await group(h, "board_offset", { ids: [fixed, other], dx: 50, dy: 0 }));
  expect(result.skipped).toEqual([{ id: fixed, reason: "pinned" }]);
  const after = await h.board();
  expect(cardOf(after, fixed!).x).toBe(cardOf(before, fixed!).x);
  expect(cardOf(after, other!).x).toBe(cardOf(before, other!).x + 50);
  await h.close();
});

test("i tre strumenti di gruppo rifiutano id sconosciuti, ripetuti e spostamenti nulli", async () => {
  const h = await setup();
  const [a, b] = await notes(h, [{ text: "A" }, { text: "B" }]);
  const unknown = await group(h, "board_offset", { ids: ["nope"], dx: 10, dy: 0 });
  expect(unknown.isError).toBe(true);
  expect(unknown.content[0]!.text).toContain("Elemento non trovato: nope");
  const repeated = await group(h, "board_align", { ids: [a, a], edge: "top" });
  expect(repeated.isError).toBe(true);
  expect(repeated.content[0]!.text).toContain(`Elemento ripetuto: ${a}`);
  const still = await group(h, "board_offset", { ids: [b], dx: 0, dy: 0 });
  expect(still.isError).toBe(true);
  expect(still.content[0]!.text).toContain("Indica dx o dy");
  await h.close();
});

test("board_offset non cambia la marca della carta di un documento riservato al master", async () => {
  const doc: Detail = {
    path: "NPCs/Segreto.md",
    title: "Segreto",
    category: "NPCs",
    area: "Shuren",
    scope: "Campagna",
    master: true,
    raw: "# Segreto\n\nTesto riservato.",
    html: "",
    headings: [],
  };
  const h = await setup(new Map([[doc.path, doc]]));
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: doc.path, reason: "test" },
        { kind: "note", text: "Accanto", reason: "test" },
      ],
    }),
  ).items;
  const secret = placed[0].id as string;
  const other = placed[1].id as string;
  const refBefore = cardOf(await h.board(), secret).ref;
  const result = await group(h, "board_offset", { ids: [secret, other], dx: 30, dy: 30 });
  expect(result.isError).toBeUndefined();
  expect(cardOf(await h.board(), secret).ref).toEqual(refBefore);
  await h.close();
});

test("board_offset: changed coincide con get_board per gli id toccati", async () => {
  const h = await setup();
  const ids = await notes(h, [{ text: "Uno" }, { text: "Due" }, { text: "Tre" }]);
  const result = h.json(await group(h, "board_offset", { ids, dx: 40, dy: 10 }));
  const read = h.json(await h.call("get_board", { ids }));
  expect(result.changed.length).toBe(ids.length);
  for (const state of result.changed) {
    expect(read.cards).toContainEqual(state);
  }
  await h.close();
});

/** Calls a layout tool with the saved layouts of the test campaign (same folder as the test store). */
function withSavedLayouts(h: Harness, name: string, args: Record<string, unknown>) {
  const layouts = new LayoutsStore(root);
  const found = boardTools(h.deps, { tool, apply, withResult, layouts }).find(
    (item) => item.name === name,
  )!;
  return found.handler(args, h.context);
}

/** Starts a new turn: the next write opens its own undo step, and board_undo is allowed. */
function newTurn(h: Harness, turnId: string) {
  h.context.turnId = turnId;
  delete h.context.groupId;
}

function plainDoc(docPath: string): Detail {
  return {
    path: docPath,
    title: docPath,
    category: "NPCs",
    area: "Shuren",
    scope: "Campagna",
    master: false,
    raw: "",
    html: "",
    headings: [],
  };
}

test("board_undo annulla una modifica dell'agente di un turno precedente", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  const before = cardOf(await h.board(), a!);
  newTurn(h, "turn-2");
  await group(h, "board_offset", { ids: [a], dx: 200, dy: 0 });
  expect(cardOf(await h.board(), a!).x).toBe(before.x + 200);
  newTurn(h, "turn-3");
  const result = h.json(await group(h, "board_undo", {}));
  expect(result.undone.origin).toBe("agent");
  expect(result.undone.labels.length).toBeGreaterThan(0);
  expect(cardOf(await h.board(), a!).x).toBe(before.x);
  expect(result.changed.map((s: { id: string }) => s.id)).toContain(a);
  await h.close();
});

test("board_undo annulla uno spostamento a mano del master (origine dm)", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  const before = cardOf(await h.board(), a!);
  await h.deps.store.layout(h.session.id, [{ id: a!, x: before.x + 300, y: before.y }]);
  expect(cardOf(await h.board(), a!).x).toBe(before.x + 300);
  newTurn(h, "turn-2");
  const result = h.json(await group(h, "board_undo", {}));
  expect(result.undone.origin).toBe("dm");
  expect(cardOf(await h.board(), a!).x).toBe(before.x);
  await h.close();
});

test("board_undo chiamato due volte torna indietro un passo alla volta", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  const x0 = cardOf(await h.board(), a!).x;
  const y0 = cardOf(await h.board(), a!).y;
  await h.deps.store.layout(h.session.id, [{ id: a!, x: x0 + 300, y: y0 }]);
  newTurn(h, "turn-2");
  await group(h, "board_offset", { ids: [a], dx: 100, dy: 0 });
  expect(cardOf(await h.board(), a!).x).toBe(x0 + 400);
  newTurn(h, "turn-3");
  const first = h.json(await group(h, "board_undo", {}));
  expect(first.undone.origin).toBe("agent");
  expect(cardOf(await h.board(), a!).x).toBe(x0 + 300);
  newTurn(h, "turn-4");
  const second = h.json(await group(h, "board_undo", {}));
  expect(second.undone.origin).toBe("dm");
  expect(cardOf(await h.board(), a!).x).toBe(x0);
  await h.close();
});

test("board_undo rifiuta se il turno ha già modificato la scrivania, o se non c'è niente da annullare", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  // The turn already changed the board (groupId set by the notes call): refused.
  const refused = await group(h, "board_undo", {});
  expect(refused.isError).toBe(true);
  expect(refused.content[0]!.text).toBe(
    "board_undo va chiamato prima di altre modifiche della scrivania in questo turno",
  );
  await h.close();

  const empty = await setup();
  const none = await group(empty, "board_undo", {});
  expect(none.isError).toBe(true);
  expect(none.content[0]!.text).toBe("Niente da annullare");
  await empty.close();
  expect(a).toBeDefined();
});

test("board_undo non cambia la carta di un documento riservato al master", async () => {
  const doc: Detail = {
    ...plainDoc("NPCs/Segreto.md"),
    master: true,
    raw: "# Segreto\n\nTesto riservato.",
  };
  const h = await setup(new Map([[doc.path, doc]]));
  const [secret] = h.json(
    await h.call("board_place", {
      cards: [{ kind: "npc", path: doc.path, reason: "test" }],
    }),
  ).items.map((item: { id: string }) => item.id);
  const refBefore = cardOf(await h.board(), secret).ref;
  newTurn(h, "turn-2");
  await group(h, "board_offset", { ids: [secret], dx: 150, dy: 0 });
  newTurn(h, "turn-3");
  await group(h, "board_undo", {});
  expect(cardOf(await h.board(), secret).ref).toEqual(refBefore);
  await h.close();
});

test("board_layout_save e board_layout_list: la disposizione salvata compare nell'elenco", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  newTurn(h, "turn-2");
  const saved = h.json(await withSavedLayouts(h, "board_layout_save", { name: "Serata" }));
  expect(saved.name).toBe("Serata");
  expect(saved.cards).toBe(0);
  const listed = h.json(await withSavedLayouts(h, "board_layout_list", {}));
  expect(listed.layouts.map((l: { name: string }) => l.name)).toContain("Serata");
  expect(a).toBeDefined();
  await h.close();
});

test("board_layout_restore riporta le carte nelle posizioni salvate e lascia intatte le carte aggiunte dopo", async () => {
  const docs = new Map(
    ["NPCs/Alfa.md", "NPCs/Beta.md", "NPCs/Gamma.md"].map((p) => [p, plainDoc(p)] as const),
  );
  const h = await setup(docs);
  const frame = await frameAt(h, "Taverna", 100, 100);
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Alfa.md", reason: "test", frame },
        { kind: "npc", path: "NPCs/Beta.md", reason: "test" },
      ],
    }),
  ).items as { id: string }[];
  const [alfa, beta] = placed.map((p) => p.id);
  newTurn(h, "turn-2");
  const saved = h.json(await withSavedLayouts(h, "board_layout_save", { name: "Serata" }));
  expect(saved.cards).toBe(2);
  expect(saved.frames).toBe(1);
  const savedBoard = await h.board();

  newTurn(h, "turn-3");
  await group(h, "board_offset", { ids: [frame, beta], dx: 300, dy: 200 });
  await apply(h.deps, { type: "module.update", id: alfa!, patch: { frameId: null } }, h.context);
  const placedLater = h.json(
    await h.call("board_place", {
      cards: [{ kind: "npc", path: "NPCs/Gamma.md", reason: "test" }],
    }),
  ).items as { id: string }[];
  const gamma = placedLater[0]!.id;
  const beforeRestore = await h.board();
  expect(cardOf(beforeRestore, beta!).x).toBe(cardOf(savedBoard, beta!).x + 300);

  newTurn(h, "turn-4");
  const restored = h.json(await withSavedLayouts(h, "board_layout_restore", { name: "serata" }));
  expect(restored.failed).toEqual([]);
  expect(restored.missing).toEqual({ frames: [], cards: [] });
  const changedIds = restored.changed.map((s: { id: string }) => s.id);
  expect(changedIds).toContain(alfa);
  expect(changedIds).toContain(beta);
  const after = await h.board();
  expect(cardOf(after, alfa!).x).toBe(cardOf(savedBoard, alfa!).x);
  expect(cardOf(after, alfa!).y).toBe(cardOf(savedBoard, alfa!).y);
  expect(cardOf(after, alfa!).frameId).toBe(frame);
  expect(cardOf(after, beta!).x).toBe(cardOf(savedBoard, beta!).x);
  expect(cardOf(after, beta!).y).toBe(cardOf(savedBoard, beta!).y);
  expect(frameOf(after, frame!).x).toBe(frameOf(savedBoard, frame!).x);
  expect(frameOf(after, frame!).y).toBe(frameOf(savedBoard, frame!).y);
  // A card added after the save is not touched.
  expect(cardOf(after, gamma!).x).toBe(cardOf(beforeRestore, gamma!).x);
  expect(cardOf(after, gamma!).y).toBe(cardOf(beforeRestore, gamma!).y);
  await h.close();
});

test("board_layout_restore elenca in missing le carte salvate non più sulla scrivania", async () => {
  const docs = new Map(
    ["NPCs/Alfa.md", "NPCs/Beta.md"].map((p) => [p, plainDoc(p)] as const),
  );
  const h = await setup(docs);
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Alfa.md", reason: "test" },
        { kind: "npc", path: "NPCs/Beta.md", reason: "test" },
      ],
    }),
  ).items as { id: string }[];
  const [alfa, beta] = placed.map((p) => p.id);
  newTurn(h, "turn-2");
  await withSavedLayouts(h, "board_layout_save", { name: "Due" });
  newTurn(h, "turn-3");
  await h.call("board_remove", { ids: [beta] });
  newTurn(h, "turn-4");
  const restored = h.json(await withSavedLayouts(h, "board_layout_restore", { name: "Due" }));
  expect(restored.missing.frames).toEqual([]);
  expect(restored.missing.cards.length).toBe(1);
  expect(restored.missing.cards[0]).toContain("NPCs/Beta.md");
  expect(cardOf(await h.board(), alfa!)).toBeDefined();
  await h.close();
});

test("board_layout_restore salta le carte fissate e le elenca in skipped", async () => {
  const docs = new Map(
    ["NPCs/Alfa.md", "NPCs/Beta.md"].map((p) => [p, plainDoc(p)] as const),
  );
  const h = await setup(docs);
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Alfa.md", reason: "test" },
        { kind: "npc", path: "NPCs/Beta.md", reason: "test" },
      ],
    }),
  ).items as { id: string }[];
  const [alfa, beta] = placed.map((p) => p.id);
  newTurn(h, "turn-2");
  await withSavedLayouts(h, "board_layout_save", { name: "Due" });
  newTurn(h, "turn-3");
  await group(h, "board_offset", { ids: [alfa, beta], dx: 250, dy: 0 });
  await apply(h.deps, { type: "module.pin", id: beta!, pinned: true }, h.context);
  const pinnedX = cardOf(await h.board(), beta!).x;
  newTurn(h, "turn-4");
  const restored = h.json(await withSavedLayouts(h, "board_layout_restore", { name: "Due" }));
  expect(restored.skipped).toContainEqual({ id: beta, reason: "pinned" });
  expect(cardOf(await h.board(), beta!).x).toBe(pinnedX);
  expect(cardOf(await h.board(), alfa!).x).not.toBe(pinnedX);
  await h.close();
});

test("board_layout_restore si annulla con board_undo in una chiamata successiva", async () => {
  const docs = new Map([["NPCs/Alfa.md", plainDoc("NPCs/Alfa.md")]]);
  const h = await setup(docs);
  const placed = h.json(
    await h.call("board_place", {
      cards: [{ kind: "npc", path: "NPCs/Alfa.md", reason: "test" }],
    }),
  ).items as { id: string }[];
  const alfa = placed[0]!.id;
  newTurn(h, "turn-2");
  await withSavedLayouts(h, "board_layout_save", { name: "Uno" });
  newTurn(h, "turn-3");
  await group(h, "board_offset", { ids: [alfa], dx: 400, dy: 0 });
  const moved = cardOf(await h.board(), alfa!).x;
  newTurn(h, "turn-4");
  await withSavedLayouts(h, "board_layout_restore", { name: "Uno" });
  newTurn(h, "turn-5");
  const undone = h.json(await group(h, "board_undo", {}));
  expect(undone.undone.origin).toBe("agent");
  expect(cardOf(await h.board(), alfa!).x).toBe(moved);
  await h.close();
});

test("board_layout_restore lascia dove sono le carte il cui riquadro salvato non c'è più, e le elenca in skipped", async () => {
  const docs = new Map(
    ["NPCs/Alfa.md", "NPCs/Beta.md"].map((p) => [p, plainDoc(p)] as const),
  );
  const h = await setup(docs);
  const frame = await frameAt(h, "Taverna", 100, 100);
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Alfa.md", reason: "test", frame },
        { kind: "npc", path: "NPCs/Beta.md", reason: "test" },
      ],
    }),
  ).items as { id: string }[];
  const [alfa, beta] = placed.map((p) => p.id);
  newTurn(h, "turn-2");
  await withSavedLayouts(h, "board_layout_save", { name: "Serata" });
  const savedBoard = await h.board();

  newTurn(h, "turn-3");
  await apply(h.deps, { type: "frame.remove", id: frame, withCards: false }, h.context);
  await group(h, "board_offset", { ids: [alfa, beta], dx: 300, dy: 200 });
  const other = await frameAt(h, "Mercato", 600, 600);
  await apply(h.deps, { type: "module.update", id: alfa!, patch: { frameId: other } }, h.context);
  const before = await h.board();
  const alfaBefore = cardOf(before, alfa!);
  expect(alfaBefore.frameId).toBe(other);

  newTurn(h, "turn-4");
  const restored = h.json(await withSavedLayouts(h, "board_layout_restore", { name: "Serata" }));
  expect(restored.skipped).toContainEqual({ id: alfa, reason: "riquadro mancante" });
  expect(restored.missing.frames).toEqual(["Taverna"]);
  const after = await h.board();
  expect(cardOf(after, alfa!).x).toBe(alfaBefore.x);
  expect(cardOf(after, alfa!).y).toBe(alfaBefore.y);
  expect(cardOf(after, alfa!).frameId).toBe(other);
  expect(cardOf(after, beta!).x).toBe(cardOf(savedBoard, beta!).x);
  expect(cardOf(after, beta!).y).toBe(cardOf(savedBoard, beta!).y);
  await h.close();
});

test("i tool delle disposizioni senza il servizio danno errore", async () => {
  const h = await setup();
  for (const [name, args] of [
    ["board_layout_save", { name: "X" }],
    ["board_layout_list", {}],
    ["board_layout_restore", { name: "X" }],
  ] as const) {
    const result = await group(h, name, args as Record<string, unknown>);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toBe("Disposizioni salvate non disponibili");
  }
  await h.close();
});

test("board_undo è rifiutato se l'ultima modifica è di una risposta ancora in corso in un'altra conversazione", async () => {
  const h = await setup();
  const [a] = await notes(h, [{ text: "A" }]);
  const before = cardOf(await h.board(), a!);
  newTurn(h, "turn-2");
  await group(h, "board_offset", { ids: [a], dx: 200, dy: 0 });
  newTurn(h, "turn-3");
  // turn-2 is still running: its step must not be undone under it.
  h.context.isTurnRunning = (turnId) => turnId === "turn-2";
  const refused = await group(h, "board_undo", {});
  expect(refused.isError).toBe(true);
  expect(refused.content[0]!.text).toBe(
    "L'ultima modifica è di una risposta ancora in corso in un'altra conversazione: aspetta che finisca, poi riprova",
  );
  expect(cardOf(await h.board(), a!).x).toBe(before.x + 200);
  // Once turn-2 has finished, the same undo is allowed.
  h.context.isTurnRunning = () => false;
  const allowed = h.json(await group(h, "board_undo", {}));
  expect(allowed.undone.origin).toBe("agent");
  expect(cardOf(await h.board(), a!).x).toBe(before.x);
  // Without the check (no isTurnRunning in the context) the undo is allowed as before.
  newTurn(h, "turn-4");
  await group(h, "board_offset", { ids: [a], dx: 50, dy: 0 });
  newTurn(h, "turn-5");
  delete h.context.isTurnRunning;
  const unchecked = await group(h, "board_undo", {});
  expect(unchecked.isError).toBeUndefined();
  await h.close();
});
