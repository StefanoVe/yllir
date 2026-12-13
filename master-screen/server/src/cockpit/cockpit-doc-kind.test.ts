import { describe, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import type { CockpitKind } from "./ports.js";
import type { ModuleKind, ModuleRef } from "../../../shared/src/cockpit-types.js";
import { cardKindFor } from "./doc-kind.js";

/** Fake categories: kindOf returns the given kind for every path. */
const categoriesOf = (kind: CockpitKind) => ({ kindOf: () => kind });
const noMaps = () => [];
const maps = () => [
  { path: "Maps/Cave.png", src: "", title: "Cave", area: "", category: "Battlemap" as const, format: "png" },
  { path: "Maps/World.png", src: "", title: "World", area: "", category: "Mappa" as const, format: "png" },
];

const docRef = (path: string): ModuleRef => ({ type: "doc", path });

describe("cardKindFor: doc refs", () => {
  const rows: [CockpitKind, ModuleKind][] = [
    ["npc", "npc"],
    ["enemy", "enemy"],
    ["item", "item"],
    ["location", "location"],
    ["lore", "lore"],
    ["pc", "pc"],
    ["plot", "plot"],
    ["session", "plot"],
    ["other", "plot"],
  ];
  for (const [categoryKind, expected] of rows) {
    test(`kindOf ${categoryKind} maps to card kind ${expected}`, () => {
      const deps = { categories: categoriesOf(categoryKind), maps: noMaps };
      expect(cardKindFor("note", docRef("Npcs/Someone.md"), deps)).toBe(expected);
    });
  }
});

describe("cardKindFor: asset refs", () => {
  test("a battlemap asset gives battlemap", () => {
    const deps = { categories: categoriesOf("other"), maps };
    expect(cardKindFor("map", { type: "asset", path: "Maps/Cave.png" }, deps)).toBe("battlemap");
  });

  test("a map asset of category Mappa gives map", () => {
    const deps = { categories: categoriesOf("other"), maps };
    expect(cardKindFor("battlemap", { type: "asset", path: "Maps/World.png" }, deps)).toBe("map");
  });

  test("an unknown asset path gives map", () => {
    const deps = { categories: categoriesOf("other"), maps };
    expect(cardKindFor("battlemap", { type: "asset", path: "Maps/Unknown.png" }, deps)).toBe("map");
  });
});

describe("cardKindFor: other ref types", () => {
  test("a track ref keeps music", () => {
    const deps = { categories: categoriesOf("other"), maps: noMaps };
    expect(cardKindFor("music", { type: "track", trackId: "t1" }, deps)).toBe("music");
  });

  test("a note ref keeps note", () => {
    const deps = { categories: categoriesOf("other"), maps: noMaps };
    expect(cardKindFor("note", { type: "note", text: "hi" }, deps)).toBe("note");
  });
});
