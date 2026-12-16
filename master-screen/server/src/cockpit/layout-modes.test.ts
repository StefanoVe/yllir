import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  alignTo,
  column,
  distribute,
  extentOf,
  flow,
  grid,
  offset,
  row,
  sizeFor,
  tree,
  type Box,
  type Placed,
} from "./layout-modes.js";

const ORIGIN = { x: 10, y: 20 };

describe("row", () => {
  test("places items left to right with gap 0", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 80, h: 50 },
    ];
    const pos = row(items, ORIGIN, 0, "start");
    assert.deepEqual(pos.get("a"), { x: 10, y: 20 });
    assert.deepEqual(pos.get("b"), { x: 110, y: 20 });
  });

  test("places items with gap 24", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 80, h: 50 },
    ];
    const pos = row(items, ORIGIN, 24, "start");
    assert.deepEqual(pos.get("b"), { x: 134, y: 20 });
  });

  test("align start puts the short item at the top", () => {
    const items: Box[] = [
      { id: "tall", w: 100, h: 200 },
      { id: "short", w: 100, h: 100 },
    ];
    const pos = row(items, ORIGIN, 0, "start");
    assert.equal(pos.get("short")!.y, 20);
  });

  test("align center offsets the short item by half the difference", () => {
    const items: Box[] = [
      { id: "tall", w: 100, h: 200 },
      { id: "short", w: 100, h: 100 },
    ];
    const pos = row(items, ORIGIN, 0, "center");
    assert.equal(pos.get("tall")!.y, 20);
    assert.equal(pos.get("short")!.y, 70);
  });

  test("align end puts the short item at the bottom", () => {
    const items: Box[] = [
      { id: "tall", w: 100, h: 200 },
      { id: "short", w: 100, h: 100 },
    ];
    const pos = row(items, ORIGIN, 0, "end");
    assert.equal(pos.get("short")!.y, 120);
  });
});

describe("column", () => {
  test("stacks items top to bottom with gap 0 and 24", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 60 },
    ];
    assert.deepEqual(column(items, ORIGIN, 0, "start").get("b"), {
      x: 10,
      y: 70,
    });
    assert.deepEqual(column(items, ORIGIN, 24, "start").get("b"), {
      x: 10,
      y: 94,
    });
  });

  test("align end puts the narrow item on the right", () => {
    const items: Box[] = [
      { id: "wide", w: 200, h: 50 },
      { id: "narrow", w: 100, h: 50 },
    ];
    const pos = column(items, ORIGIN, 0, "end");
    assert.equal(pos.get("narrow")!.x, 110);
  });
});

describe("grid", () => {
  test("5 items in 2 columns make 3 rows, row-major", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
      { id: "c", w: 100, h: 50 },
      { id: "d", w: 100, h: 50 },
      { id: "e", w: 100, h: 50 },
    ];
    const pos = grid(items, ORIGIN, 0, "start", 2);
    assert.deepEqual(pos.get("a"), { x: 10, y: 20 });
    assert.deepEqual(pos.get("b"), { x: 110, y: 20 });
    assert.deepEqual(pos.get("c"), { x: 10, y: 70 });
    assert.deepEqual(pos.get("d"), { x: 110, y: 70 });
    assert.deepEqual(pos.get("e"), { x: 10, y: 120 });
    const rows = new Set([...pos.values()].map((p) => p.y));
    assert.equal(rows.size, 3);
  });

  test("row height is the tallest item of that row", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 90 },
      { id: "c", w: 100, h: 40 },
    ];
    const pos = grid(items, ORIGIN, 10, "start", 2);
    assert.equal(pos.get("c")!.y, 20 + 90 + 10);
  });

  test("align center centers inside the cell", () => {
    const items: Box[] = [
      { id: "wide", w: 200, h: 50 },
      { id: "narrow", w: 100, h: 50 },
    ];
    const pos = grid(items, ORIGIN, 0, "center", 2);
    assert.equal(pos.get("narrow")!.x, 10 + 200 + 0 + 50);
  });

  test("cols below 1 is treated as 1", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
    ];
    const pos = grid(items, ORIGIN, 0, "start", 0);
    assert.equal(pos.get("b")!.y, 70);
  });
});

describe("flow", () => {
  test("wraps at width 500 with items of w 200 and gap 24 (two per line)", () => {
    const items: Box[] = [
      { id: "a", w: 200, h: 100 },
      { id: "b", w: 200, h: 100 },
      { id: "c", w: 200, h: 100 },
      { id: "d", w: 200, h: 100 },
      { id: "e", w: 200, h: 100 },
    ];
    const pos = flow(items, ORIGIN, 24, "start", 500);
    assert.deepEqual(pos.get("a"), { x: 10, y: 20 });
    assert.deepEqual(pos.get("b"), { x: 234, y: 20 });
    assert.deepEqual(pos.get("c"), { x: 10, y: 144 });
    assert.deepEqual(pos.get("d"), { x: 234, y: 144 });
    assert.deepEqual(pos.get("e"), { x: 10, y: 268 });
  });

  test("each line is as tall as its tallest item", () => {
    const items: Box[] = [
      { id: "a", w: 200, h: 100 },
      { id: "b", w: 200, h: 150 },
      { id: "c", w: 200, h: 80 },
    ];
    const pos = flow(items, ORIGIN, 0, "start", 400);
    assert.equal(pos.get("c")!.y, 20 + 150);
  });

  test("an item wider than width goes alone on its line", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "wide", w: 900, h: 50 },
      { id: "b", w: 100, h: 50 },
    ];
    const pos = flow(items, ORIGIN, 0, "start", 500);
    assert.equal(pos.get("wide")!.x, 10);
    assert.equal(pos.get("wide")!.y, 70);
    assert.equal(pos.get("b")!.y, 70 + 50);
  });
});

describe("tree", () => {
  test("a→b and a→c put b and c below a", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
      { id: "c", w: 100, h: 50 },
    ];
    const { positions, noLinks } = tree(
      items,
      [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
      ],
      ORIGIN,
      24,
    );
    assert.equal(noLinks, false);
    const a = positions.get("a")!;
    const b = positions.get("b")!;
    const c = positions.get("c")!;
    assert.ok(b.y > a.y, "b is below a");
    assert.ok(c.y > a.y, "c is below a");
  });

  test("a loop a→b, b→a terminates and places both items", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
    ];
    const { positions, noLinks } = tree(
      items,
      [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ],
      ORIGIN,
      24,
    );
    assert.equal(noLinks, false);
    assert.equal(positions.size, 2);
  });

  test("no edges returns row positions and noLinks true", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
    ];
    const result = tree(items, [], ORIGIN, 24);
    assert.equal(result.noLinks, true);
    assert.deepEqual(
      result.positions,
      row(items, ORIGIN, 24, "start"),
    );
  });

  test("edges to unknown ids are ignored and count as no links", () => {
    const items: Box[] = [{ id: "a", w: 100, h: 50 }];
    const result = tree(items, [{ from: "a", to: "ghost" }], ORIGIN, 24);
    assert.equal(result.noLinks, true);
  });

  test("an unlinked item goes below the tree", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 100, h: 50 },
      { id: "lone", w: 100, h: 50 },
    ];
    const { positions, noLinks } = tree(
      items,
      [{ from: "a", to: "b" }],
      ORIGIN,
      24,
    );
    assert.equal(noLinks, false);
    const treeBottom = Math.max(
      positions.get("a")!.y + 50,
      positions.get("b")!.y + 50,
    );
    assert.ok(positions.get("lone")!.y >= treeBottom + 24);
  });
});

describe("sizeFor", () => {
  test("uniform gives every item the largest w and h", () => {
    const out = sizeFor("uniform", [
      { id: "a", w: 100, h: 300 },
      { id: "b", w: 250, h: 120 },
    ]);
    assert.deepEqual(out, [
      { id: "a", w: 250, h: 300 },
      { id: "b", w: 250, h: 300 },
    ]);
  });

  test("keep leaves sizes unchanged", () => {
    const out = sizeFor("keep", [{ id: "a", w: 100, h: 300, kind: "note" }]);
    assert.deepEqual(out, [{ id: "a", w: 100, h: 300 }]);
  });

  test("fit uses the kind default size, or keeps the size without a kind", () => {
    const out = sizeFor("fit", [
      { id: "n", w: 1, h: 1, kind: "note" },
      { id: "x", w: 77, h: 88 },
    ]);
    assert.deepEqual(out, [
      { id: "n", w: 240, h: 150 },
      { id: "x", w: 77, h: 88 },
    ]);
  });
});

describe("extentOf", () => {
  test("bounding box of the placed items", () => {
    const items: Box[] = [
      { id: "a", w: 100, h: 50 },
      { id: "b", w: 40, h: 200 },
    ];
    const positions = new Map([
      ["a", { x: 10, y: 20 }],
      ["b", { x: 150, y: 5 }],
    ]);
    assert.deepEqual(extentOf(items, positions), {
      x: 10,
      y: 5,
      w: 180,
      h: 200,
    });
  });

  test("no placed items gives a zero box", () => {
    assert.deepEqual(extentOf([], new Map()), { x: 0, y: 0, w: 0, h: 0 });
  });
});

const PLACED: Placed[] = [
  { id: "a", x: 0, y: 0, w: 100, h: 50 },
  { id: "b", x: 50, y: 100, w: 40, h: 80 },
  { id: "c", x: 200, y: 10, w: 60, h: 20 },
];

describe("offset", () => {
  test("moves every item by dx and dy", () => {
    const pos = offset(PLACED, 5, -3);
    assert.deepEqual(pos.get("a"), { x: 5, y: -3 });
    assert.deepEqual(pos.get("b"), { x: 55, y: 97 });
    assert.deepEqual(pos.get("c"), { x: 205, y: 7 });
    assert.equal(pos.size, 3);
  });
});

describe("alignTo", () => {
  // Bounding box of PLACED: x 0..260 (center 130), y 0..180 (middle 90).
  test("left sets every x to the box left and keeps y", () => {
    const pos = alignTo(PLACED, "left");
    assert.deepEqual(pos.get("a"), { x: 0, y: 0 });
    assert.deepEqual(pos.get("b"), { x: 0, y: 100 });
    assert.deepEqual(pos.get("c"), { x: 0, y: 10 });
  });

  test("right sets x to box right minus width and keeps y", () => {
    const pos = alignTo(PLACED, "right");
    assert.deepEqual(pos.get("a"), { x: 160, y: 0 });
    assert.deepEqual(pos.get("b"), { x: 220, y: 100 });
    assert.deepEqual(pos.get("c"), { x: 200, y: 10 });
  });

  test("center puts horizontal centers on the box center and keeps y", () => {
    const pos = alignTo(PLACED, "center");
    assert.deepEqual(pos.get("a"), { x: 80, y: 0 });
    assert.deepEqual(pos.get("b"), { x: 110, y: 100 });
    assert.deepEqual(pos.get("c"), { x: 100, y: 10 });
  });

  test("top sets every y to the box top and keeps x", () => {
    const pos = alignTo(PLACED, "top");
    assert.deepEqual(pos.get("a"), { x: 0, y: 0 });
    assert.deepEqual(pos.get("b"), { x: 50, y: 0 });
    assert.deepEqual(pos.get("c"), { x: 200, y: 0 });
  });

  test("middle puts vertical centers on the box middle and keeps x", () => {
    const pos = alignTo(PLACED, "middle");
    assert.deepEqual(pos.get("a"), { x: 0, y: 65 });
    assert.deepEqual(pos.get("b"), { x: 50, y: 50 });
    assert.deepEqual(pos.get("c"), { x: 200, y: 80 });
  });

  test("bottom sets y to box bottom minus height and keeps x", () => {
    const pos = alignTo(PLACED, "bottom");
    assert.deepEqual(pos.get("a"), { x: 0, y: 130 });
    assert.deepEqual(pos.get("b"), { x: 50, y: 100 });
    assert.deepEqual(pos.get("c"), { x: 200, y: 160 });
  });
});

describe("distribute", () => {
  test("horizontal: 4 items with uneven gaps get equal gaps, ends fixed", () => {
    // Given in a shuffled order; sorted by x they are a, b, c, d.
    const items: Placed[] = [
      { id: "c", x: 40, y: 7, w: 20, h: 30 },
      { id: "a", x: 0, y: 3, w: 10, h: 30 },
      { id: "d", x: 190, y: 9, w: 10, h: 30 },
      { id: "b", x: 15, y: 5, w: 10, h: 30 },
    ];
    const pos = distribute(items, "horizontal");
    // free space = 190 - 10 - (10 + 20) = 150, so each gap is 50.
    assert.deepEqual(pos.get("a"), { x: 0, y: 3 });
    assert.deepEqual(pos.get("b"), { x: 60, y: 5 });
    assert.deepEqual(pos.get("c"), { x: 120, y: 7 });
    assert.deepEqual(pos.get("d"), { x: 190, y: 9 });
    assert.equal(pos.size, 4);

    const sorted = ["a", "b", "c", "d"].map((id) => ({
      ...pos.get(id)!,
      w: items.find((i) => i.id === id)!.w,
    }));
    assert.equal(sorted[3].x - sorted[0].x, 190);
    const gaps = [0, 1, 2].map(
      (i) => sorted[i + 1].x - (sorted[i].x + sorted[i].w),
    );
    assert.deepEqual(gaps, [50, 50, 50]);
  });

  test("vertical: 4 items with uneven gaps get equal gaps, x kept", () => {
    const items: Placed[] = [
      { id: "a", x: 3, y: 0, w: 30, h: 10 },
      { id: "c", x: 7, y: 40, w: 30, h: 20 },
      { id: "b", x: 5, y: 15, w: 30, h: 10 },
      { id: "d", x: 9, y: 190, w: 30, h: 10 },
    ];
    const pos = distribute(items, "vertical");
    assert.deepEqual(pos.get("a"), { x: 3, y: 0 });
    assert.deepEqual(pos.get("b"), { x: 5, y: 60 });
    assert.deepEqual(pos.get("c"), { x: 7, y: 120 });
    assert.deepEqual(pos.get("d"), { x: 9, y: 190 });
  });

  test("fewer than three items throws", () => {
    assert.throws(
      () =>
        distribute(
          [
            { id: "a", x: 0, y: 0, w: 10, h: 10 },
            { id: "b", x: 50, y: 0, w: 10, h: 10 },
          ],
          "horizontal",
        ),
      { message: "Servono almeno tre elementi per distribuire" },
    );
  });
});
