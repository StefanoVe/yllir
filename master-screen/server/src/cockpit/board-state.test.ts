import { describe, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import type {
  Board,
  BoardModule,
  Frame,
  ModuleKind,
  Rect,
} from "../../../shared/src/cockpit-types.js";
import { diffChanged, elementStates, filterBoard } from "./board-state.js";

const STAMP = "2026-01-01T00:00:00.000Z";

function card(
  id: string,
  x: number,
  y: number,
  opts: { kind?: ModuleKind; frameId?: string; pinned?: boolean; w?: number; h?: number } = {},
): BoardModule {
  return {
    id,
    kind: opts.kind ?? "npc",
    ref: { type: "note", text: id },
    x,
    y,
    w: opts.w ?? 260,
    h: opts.h ?? 180,
    frameId: opts.frameId,
    pinned: opts.pinned ?? false,
    reason: "test",
    addedBy: "agent",
    addedAt: STAMP,
    updatedAt: STAMP,
  };
}

function frame(id: string, title: string, x: number, y: number, w: number, h: number): Frame {
  return { id, title, x, y, w, h, addedBy: "agent", addedAt: STAMP, updatedAt: STAMP };
}

function board(modules: BoardModule[], frames: Frame[] = []): Board {
  return { modules, frames, links: [], highlightId: null };
}

const title = (m: BoardModule) => `T:${m.id}`;

/** Two frames: f1 holds c1 and c2 (c2 is above-left of c1 in reading order), f2 holds c3 (npc); loose c4 (item). */
function sample(): Board {
  return board(
    [
      card("c1", 300, 100, { frameId: "f1", kind: "npc" }),
      card("c2", 40, 100, { frameId: "f1", kind: "npc" }),
      card("c3", 40, 500, { frameId: "f2", kind: "enemy" }),
      card("c4", 2000, 2000, { kind: "item" }),
    ],
    [
      frame("f1", "Scena uno", 0, 0, 800, 400),
      frame("f2", "Scena due", 0, 450, 800, 300),
    ],
  );
}

describe("filterBoard", () => {
  test("an empty filter returns everything in board order", () => {
    const result = filterBoard(sample(), {});
    expect(result).toEqual({
      cardIds: ["c1", "c2", "c3", "c4"],
      frameIds: ["f1", "f2"],
      unknown: [],
    });
  });

  test("frames filter returns the frames and the cards inside them", () => {
    const result = filterBoard(sample(), { frames: ["f2"] });
    expect(result).toEqual({ cardIds: ["c3"], frameIds: ["f2"], unknown: [] });
  });

  test("ids filter returns cards and frames by id", () => {
    const result = filterBoard(sample(), { ids: ["c4", "f1"] });
    expect(result).toEqual({ cardIds: ["c4"], frameIds: ["f1"], unknown: [] });
  });

  test("kind filter returns cards of those kinds and no frames", () => {
    const result = filterBoard(sample(), { kind: ["npc"] });
    expect(result).toEqual({ cardIds: ["c1", "c2"], frameIds: [], unknown: [] });
  });

  test("area filter returns the elements whose rect intersects the area", () => {
    const area: Rect = { x: 0, y: 0, w: 100, h: 150 };
    const result = filterBoard(sample(), { area });
    // c2 (40,100) and frame f1 (0,0,800,400) intersect; c3 starts at y=500, f2 at y=450.
    expect(result).toEqual({ cardIds: ["c2"], frameIds: ["f1"], unknown: [] });
  });

  test("frames and kind combined: only the cards of kind inside those frames, no frames", () => {
    const result = filterBoard(sample(), { frames: ["f1", "f2"], kind: ["enemy"] });
    expect(result).toEqual({ cardIds: ["c3"], frameIds: [], unknown: [] });
  });

  test("filters combine with AND", () => {
    const result = filterBoard(sample(), { frames: ["f1"], ids: ["c2", "c3"] });
    expect(result).toEqual({ cardIds: ["c2"], frameIds: [], unknown: [] });
  });

  test("unknown frame and element ids are reported", () => {
    const result = filterBoard(sample(), { frames: ["nope"], ids: ["c1", "ghost"] });
    expect(result).toEqual({ cardIds: [], frameIds: [], unknown: ["nope", "ghost"] });
  });

  test("a zero-width or zero-height area throws", () => {
    const message = "Area non valida: larghezza e altezza devono essere positive";
    expect(() => filterBoard(sample(), { area: { x: 0, y: 0, w: 0, h: 10 } })).toThrow(message);
    expect(() => filterBoard(sample(), { area: { x: 0, y: 0, w: 10, h: 0 } })).toThrow(message);
  });
});

describe("elementStates", () => {
  test("cards get slot in reading order and frames get cardIds in the same order", () => {
    const states = elementStates(sample(), ["c1", "c2", "f1"], title);
    expect(states[0]).toEqual({
      id: "c1",
      type: "card",
      kind: "npc",
      title: "T:c1",
      x: 300,
      y: 100,
      w: 260,
      h: 180,
      frameId: "f1",
      slot: 1,
      overlaps: [],
    });
    expect(states[1]).toEqual({
      id: "c2",
      type: "card",
      kind: "npc",
      title: "T:c2",
      x: 40,
      y: 100,
      w: 260,
      h: 180,
      frameId: "f1",
      slot: 0,
      overlaps: [],
    });
    expect(states[2]).toMatchObject({
      id: "f1",
      type: "frame",
      title: "Scena uno",
      cardIds: ["c2", "c1"],
    });
  });

  test("returns states in the order of ids and skips unknown ids", () => {
    const states = elementStates(sample(), ["c4", "ghost", "f2"], title);
    expect(states.map((s) => s.id)).toEqual(["c4", "f2"]);
  });

  test("pinned appears only when true", () => {
    const b = board([card("a", 0, 0, { pinned: true }), card("b", 500, 0)]);
    const [a, bState] = elementStates(b, ["a", "b"], title);
    expect(a).toMatchObject({ pinned: true });
    expect(Object.prototype.hasOwnProperty.call(bState, "pinned")).toBe(false);
  });

  test("a card inside its frame does not list that frame in overlaps", () => {
    const b = board(
      [card("c", 40, 80, { frameId: "f" })],
      [frame("f", "Scena", 0, 0, 800, 400)],
    );
    const [cardState, frameState] = elementStates(b, ["c", "f"], title);
    expect(cardState.overlaps).toEqual([]);
    expect(frameState.overlaps).toEqual([]);
  });

  test("two overlapping loose cards list each other", () => {
    const b = board([card("a", 0, 0), card("b", 100, 50)]);
    const [a, bState] = elementStates(b, ["a", "b"], title);
    expect(a.overlaps).toEqual(["b"]);
    expect(bState.overlaps).toEqual(["a"]);
  });

  test("a frame lists a loose card that intersects it, but not its own cards", () => {
    const b = board(
      [card("own", 40, 80, { frameId: "f" }), card("loose", 700, 300)],
      [frame("f", "Scena", 0, 0, 800, 400)],
    );
    const [frameState] = elementStates(b, ["f"], title);
    expect(frameState.overlaps).toEqual(["loose"]);
  });
});

describe("diffChanged", () => {
  test("includes a frame that grew even when not named", () => {
    const before = board([], [frame("f", "Scena", 0, 0, 800, 400)]);
    const after = board([], [frame("f", "Scena", 0, 0, 800, 600)]);
    expect(diffChanged(before, after, [])).toEqual(["f"]);
  });

  test("includes named ids that are present in after, first and in named order", () => {
    const before = board([card("a", 0, 0), card("b", 500, 0)]);
    const after = board([card("a", 0, 0), card("b", 500, 0)]);
    expect(diffChanged(before, after, ["b", "a", "ghost"])).toEqual(["b", "a"]);
  });

  test("includes both cards when their slots swap inside a frame", () => {
    const before = board(
      [card("c1", 40, 80, { frameId: "f" }), card("c2", 340, 80, { frameId: "f" })],
      [frame("f", "Scena", 0, 0, 800, 400)],
    );
    // c2 moves left of c1: same geometry set, different slot order.
    const after = board(
      [card("c1", 340, 80, { frameId: "f" }), card("c2", 40, 80, { frameId: "f" })],
      [frame("f", "Scena", 0, 0, 800, 400)],
    );
    expect(diffChanged(before, after, [])).toEqual(["c1", "c2"]);
  });

  test("a new element counts as changed", () => {
    const before = board([card("a", 0, 0)]);
    const after = board([card("a", 0, 0), card("new", 500, 500)]);
    expect(diffChanged(before, after, [])).toEqual(["new"]);
  });

  test("excludes unchanged and removed ids", () => {
    const before = board([card("a", 0, 0), card("gone", 500, 0)]);
    const after = board([card("a", 0, 0)]);
    expect(diffChanged(before, after, [])).toEqual([]);
  });

  test("a named id appears once even when it also changed", () => {
    const before = board([card("a", 0, 0)]);
    const after = board([card("a", 10, 0)]);
    expect(diffChanged(before, after, ["a", "a"])).toEqual(["a"]);
  });
});
