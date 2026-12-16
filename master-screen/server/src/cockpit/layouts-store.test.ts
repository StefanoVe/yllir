import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { LayoutsStore, sourceKey, type NamedLayout } from "./layouts-store.js";
import type {
  Board,
  BoardModule,
  Frame,
  ModuleRef,
} from "../../../shared/src/cockpit-types.js";

let roots: string[] = [];
async function makeStore() {
  const root = await mkdtemp(path.join(tmpdir(), "layouts-"));
  roots.push(root);
  return { root, store: new LayoutsStore(root) };
}
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

const layoutFile = (root: string) =>
  path.join(root, ".campaign", "state", "live", "cockpit", "layouts.json");

const docRef = (p: string): ModuleRef => ({ type: "doc", path: p });
const card = (id: string, ref: ModuleRef, extra: Partial<BoardModule> = {}): BoardModule => ({
  id,
  kind: "npc",
  ref,
  x: 10,
  y: 20,
  w: 100,
  h: 50,
  pinned: false,
  reason: "r",
  addedBy: "dm",
  addedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});
const frame = (id: string, title: string, extra: Partial<Frame> = {}): Frame => ({
  id,
  title,
  x: 0,
  y: 0,
  w: 300,
  h: 200,
  addedBy: "dm",
  addedAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...extra,
});
const board = (modules: BoardModule[], frames: Frame[] = []): Board => ({
  modules,
  frames,
  links: [],
  highlightId: null,
});
const at = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000);

test("sourceKey covers each reference kind and returns null for notes", () => {
  expect(sourceKey({ type: "doc", path: "a.md" })).toBe("doc:a.md#");
  expect(sourceKey({ type: "doc", path: "a.md", anchor: "Sec" })).toBe("doc:a.md#Sec");
  const blockKey = createHash("sha256")
    .update(JSON.stringify({ n: 2, text: "t" }))
    .digest("hex")
    .slice(0, 16);
  expect(
    sourceKey({ type: "doc", path: "a.md", anchor: "Sec", block: { n: 2, text: "t" } }),
  ).toBe(`doc:a.md#Sec@${blockKey}`);
  expect(sourceKey({ type: "asset", path: "x.png" })).toBe("asset:x.png");
  expect(sourceKey({ type: "track", trackId: "tr1" })).toBe("track:tr1");
  expect(sourceKey({ type: "image", path: "img.png" })).toBe("image:img.png");
  expect(sourceKey({ type: "note", text: "secret" })).toBe(null);
});

test("save, list and get; list is newest first and get ignores case", async () => {
  const { store } = await makeStore();
  const b = board(
    [card("c1", docRef("a.md"), { frameId: "f1" }), card("c2", { type: "asset", path: "x.png" })],
    [frame("f1", "Scena 1")],
  );
  const saved = await store.save("  Ingresso  ", b, "s1", at(1));
  expect(saved).toEqual({
    name: "Ingresso",
    savedAt: at(1).toISOString(),
    cards: 2,
    frames: 1,
    notesSkipped: 0,
  });
  await store.save("Altra", board([]), "s1", at(5));
  expect(await store.list()).toEqual([
    { name: "Altra", savedAt: at(5).toISOString(), cards: 0, frames: 0 },
    { name: "Ingresso", savedAt: at(1).toISOString(), cards: 2, frames: 1 },
  ]);
  const got = await store.get("INGRESSO");
  expect(got?.name).toBe("Ingresso");
  expect(got?.sessionId).toBe("s1");
  expect(got?.cards[0]).toEqual({
    id: "c1",
    source: "doc:a.md#",
    x: 10,
    y: 20,
    w: 100,
    h: 50,
    frameTitle: "Scena 1",
  });
  expect(await store.get("missing")).toBeUndefined();
});

test("saving the same name in another case replaces the layout and keeps the new spelling", async () => {
  const { store } = await makeStore();
  await store.save("Scontri", board([card("c1", docRef("a.md"))]), "s1", at(1));
  await store.save("scontri", board([]), "s2", at(2));
  const list = await store.list();
  expect(list).toHaveLength(1);
  expect(list[0].name).toBe("scontri");
  expect(list[0].cards).toBe(0);
  expect((await store.get("SCONTRI"))?.sessionId).toBe("s2");
});

test("a name longer than 80 characters or empty is refused", async () => {
  const { store } = await makeStore();
  await expect(store.save("x".repeat(81), board([]), "s1", at(1))).rejects.toThrow(
    "Nome della disposizione non valido (1–80 caratteri)",
  );
  await expect(store.save("   ", board([]), "s1", at(1))).rejects.toThrow(
    "Nome della disposizione non valido (1–80 caratteri)",
  );
  await store.save("x".repeat(80), board([]), "s1", at(1));
  expect(await store.list()).toHaveLength(1);
});

test("notes are skipped and counted, and their text never reaches the file", async () => {
  const { root, store } = await makeStore();
  const b = board([
    card("c1", docRef("a.md")),
    card("n1", { type: "note", text: "SEGRETO-NOTA-XYZ" }),
    card("n2", { type: "note", text: "altra nota privata" }),
  ]);
  const saved = await store.save("Con note", b, "s1", at(1));
  expect(saved.cards).toBe(1);
  expect(saved.notesSkipped).toBe(2);
  const raw = await readFile(layoutFile(root), "utf8");
  expect(raw).not.toContain("SEGRETO-NOTA-XYZ");
  expect(raw).not.toContain("altra nota privata");
  const parsed = JSON.parse(raw);
  expect(parsed.version).toBe(1);
  expect(parsed.layouts[0].cards.map((c: { id: string }) => c.id)).toEqual(["c1"]);
});

test("the 51st layout drops the oldest by savedAt and returns its name", async () => {
  const { root, store } = await makeStore();
  for (let i = 0; i < 50; i++) await store.save(`L${i}`, board([]), "s1", at(i));
  const result = await store.save("L50", board([]), "s1", at(50));
  expect(result.dropped).toBe("L0");
  const list = await store.list();
  expect(list).toHaveLength(50);
  expect(list.some((l) => l.name === "L0")).toBe(false);
  expect(list[0].name).toBe("L50");
  const first = await store.save("L51", board([]), "s1", at(51));
  expect(first.dropped).toBe("L1");
  const parsed = JSON.parse(await readFile(layoutFile(root), "utf8"));
  expect(parsed.layouts).toHaveLength(50);
});

test("a corrupted file throws a clear error", async () => {
  const { root, store } = await makeStore();
  await store.save("Ok", board([]), "s1", at(1));
  await writeFile(layoutFile(root), "{ non json", "utf8");
  await expect(store.list()).rejects.toThrow("File delle disposizioni illeggibile");
});

test("a missing file means no layouts", async () => {
  const { store } = await makeStore();
  expect(await store.list()).toEqual([]);
  expect(await store.get("anything")).toBeUndefined();
});

const savedLayout = (): NamedLayout => ({
  name: "Ingresso",
  savedAt: at(1).toISOString(),
  sessionId: "s1",
  frames: [{ id: "f1", title: "Scena 1", x: 0, y: 0, w: 400, h: 300 }],
  cards: [
    { id: "c1", source: "doc:a.md#", x: 10, y: 20, w: 100, h: 50, frameTitle: "Scena 1" },
    { id: "c2", source: "asset:x.png", x: 500, y: 20, w: 80, h: 80 },
  ],
});

test("match on the same session maps by id", () => {
  const b = board(
    [card("c1", docRef("a.md"), { frameId: "f1" }), card("c2", { type: "asset", path: "x.png" })],
    [frame("f1", "Scena 1")],
  );
  const result = LayoutsStore.match(savedLayout(), b, "s1");
  expect(result.items).toEqual([
    { id: "f1", x: 0, y: 0, w: 400, h: 300 },
    { id: "c1", x: 10, y: 20, w: 100, h: 50 },
    { id: "c2", x: 500, y: 20, w: 80, h: 80 },
  ]);
  expect(result.frameOf).toEqual([
    { cardId: "c1", frameId: "f1" },
    { cardId: "c2", frameId: null },
  ]);
  expect(result.missing).toEqual({ frames: [], cards: [] });
});

test("match on another session maps by frame title and source, with new ids", () => {
  const b = board(
    [
      card("k9", docRef("a.md"), { frameId: "g7" }),
      card("k8", { type: "asset", path: "x.png" }),
    ],
    [frame("g7", "Scena 1")],
  );
  const result = LayoutsStore.match(savedLayout(), b, "s2");
  expect(result.items).toEqual([
    { id: "g7", x: 0, y: 0, w: 400, h: 300 },
    { id: "k9", x: 10, y: 20, w: 100, h: 50 },
    { id: "k8", x: 500, y: 20, w: 80, h: 80 },
  ]);
  expect(result.frameOf).toEqual([
    { cardId: "k9", frameId: "g7" },
    { cardId: "k8", frameId: null },
  ]);
  expect(result.missing).toEqual({ frames: [], cards: [] });
});

test("a missing frame is listed and its cards get frameOf null", () => {
  const b = board([card("k9", docRef("a.md")), card("k8", { type: "asset", path: "x.png" })]);
  const result = LayoutsStore.match(savedLayout(), b, "s2");
  expect(result.missing.frames).toEqual(["Scena 1"]);
  expect(result.missing.cards).toEqual([]);
  expect(result.frameOf).toEqual([
    { cardId: "k9", frameId: null },
    { cardId: "k8", frameId: null },
  ]);
  expect(result.items.map((i) => i.id)).toEqual(["k9", "k8"]);
});

test("a missing card is listed by its source", () => {
  const b = board([card("k8", { type: "asset", path: "x.png" })]);
  const result = LayoutsStore.match(savedLayout(), b, "s2");
  expect(result.missing.cards).toEqual(["doc:a.md#"]);
  expect(result.missing.frames).toEqual(["Scena 1"]);
  expect(result.frameOf).toEqual([{ cardId: "k8", frameId: null }]);
});

test("a card on the board but not in the layout is not in items", () => {
  const b = board([
    card("c1", docRef("a.md")),
    card("c2", { type: "asset", path: "x.png" }),
    card("extra", { type: "track", trackId: "tr9" }),
  ]);
  const result = LayoutsStore.match(savedLayout(), b, "s1");
  expect(result.items.map((i) => i.id)).toEqual(["c1", "c2"]);
  expect(result.items.some((i) => i.id === "extra")).toBe(false);
});

test("each current element is matched at most once", () => {
  const layout: NamedLayout = {
    name: "Doppi",
    savedAt: at(1).toISOString(),
    sessionId: "old",
    frames: [],
    cards: [
      { id: "a", source: "doc:a.md#", x: 1, y: 1, w: 10, h: 10 },
      { id: "b", source: "doc:a.md#", x: 2, y: 2, w: 10, h: 10 },
    ],
  };
  const b = board([card("only", docRef("a.md"))]);
  const result = LayoutsStore.match(layout, b, "new");
  expect(result.items).toEqual([{ id: "only", x: 1, y: 1, w: 10, h: 10 }]);
  expect(result.missing.cards).toEqual(["doc:a.md#"]);
});

test("a block-anchored doc card is saved by hash: no block text in the file, and it matches on another session", async () => {
  const { root, store } = await makeStore();
  const blockText = "FRASE-DEL-DOCUMENTO-UNICA-42";
  const ref: ModuleRef = {
    type: "doc",
    path: "Lore/a.md",
    anchor: "Sec",
    block: { n: 3, text: blockText },
  };
  await store.save("Blocco", board([card("c1", ref)]), "s1", at(1));
  const raw = await readFile(layoutFile(root), "utf8");
  expect(raw).not.toContain(blockText);
  const saved = JSON.parse(raw).layouts[0].cards[0].source as string;
  expect(saved).toBe(sourceKey(ref));
  expect(saved.startsWith("doc:Lore/a.md#Sec@")).toBe(true);
  const layout = await store.get("Blocco");
  expect(layout).toBeDefined();
  const other = board([card("k9", ref)]);
  const result = LayoutsStore.match(layout as NamedLayout, other, "s2");
  expect(result.items).toEqual([{ id: "k9", x: 10, y: 20, w: 100, h: 50 }]);
  expect(result.missing.cards).toEqual([]);
});
