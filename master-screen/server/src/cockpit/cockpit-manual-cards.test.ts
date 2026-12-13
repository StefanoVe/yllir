// SC-003: a card placed by the master (module.show through the actions route) and a card
// placed by the agent (board_place) get the same kind and the same reference.
import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CockpitStore } from "./store.js";
import { CockpitBus } from "./bus.js";
import { CockpitLive } from "./live.js";
import { createCockpitTools, COCKPIT_TOOL_NAMES, type ToolContext } from "./tools.js";
import { cockpitApi } from "./api.js";
import { createResolver } from "./resolvers.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { fakeKindOf } from "./fake-ports.js";
import type { Detail, MapAsset } from "./ports.js";
import type { TurnManager } from "./turns.js";
import type { BoardModule } from "../../../shared/src/cockpit-types.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const SCENE_BLOCK = "un corvo osserva.";
const docs = (): Map<string, Detail> => {
  const plot: Detail = {
    path: "Plot/Atto.md",
    title: "Atto",
    category: "Plot",
    area: "Shuren",
    scope: "Campagna",
    master: false,
    raw: "# Atto\n\n## Scena\n\nIl cancello è chiuso a chiave.\n\nUn corvo osserva.\n",
    html: "",
    headings: [{ id: "scena", title: "Scena", line: 3 }],
    blocks: [
      { anchor: "scena", n: 0, text: "il cancello e chiuso a chiave.", kind: "paragraph", part: "public" },
      { anchor: "scena", n: 1, text: SCENE_BLOCK, kind: "paragraph", part: "public" },
    ],
  };
  const creature: Detail = {
    path: "Enemies/Morso.md",
    title: "Morso",
    category: "Enemies",
    area: "Shuren",
    scope: "Campagna",
    master: false,
    raw: "# Morso\n\nUn lupo delle paludi.\n",
    html: "",
    headings: [{ id: "morso", title: "Morso", line: 1 }],
    blocks: [],
  };
  return new Map([
    [plot.path, plot],
    [creature.path, creature],
  ]);
};
const BATTLEMAP: MapAsset = {
  path: "Mappe/Cripta.png",
  src: "Mappe/Cripta.png",
  title: "Cripta",
  area: "Shuren",
  category: "Battlemap",
  format: "png",
};

/** One session with the cockpit tools and the actions route, over the same fake archive. */
async function harness() {
  const archive = docs();
  const maps: MapAsset[] = [BATTLEMAP];
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-manual-"));
  roots.push(root);
  const store = new CockpitStore(root);
  const session = await store.create({ title: "Test", provider: "claude", model: "fake" });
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
  const resolve = createResolver({ archive: { docs: archive }, maps: () => maps, tracks });
  const bus = new CockpitBus(1000);
  const tools = createCockpitTools({
    store,
    archive: { docs: archive, search: () => ({ hits: [], total: 0 }) },
    maps: () => maps,
    tracks,
    getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
    resolve,
    bus,
    categories,
    live,
    music: { search: async () => [], request: async () => ({ ok: true }) } as never,
  });
  const context: ToolContext = {
    sessionId: session.id,
    turnId: "turn-1",
    tools: COCKPIT_TOOL_NAMES,
    onActivity: () => {},
    setGroupId(id) {
      context.groupId = id;
    },
  };
  const api = cockpitApi({
    store,
    turns: {} as TurnManager,
    bus,
    resolve,
    live,
    provider: "claude",
    categories,
    maps: () => maps,
    archive: { docs: archive },
  });
  const call = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(
      (await tools.find((item) => item.name === name)!.handler(args, context)).content[0]!.text,
    );
  /** Posts module.show actions through the actions route of the master. */
  const manual = async (actions: unknown[]) => {
    const response = await api(
      new Request(`http://localhost/api/cockpit/sessions/${session.id}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ actions }),
      }),
    );
    expect(response!.status).toBe(200);
  };
  /** Kind and reference of every card, in a fixed order. */
  const cards = async () =>
    (await store.get(session.id)).state.board.modules
      .map((module: BoardModule) => ({ kind: module.kind, ref: module.ref }))
      .sort((a, b) => `${a.kind}${JSON.stringify(a.ref)}`.localeCompare(`${b.kind}${JSON.stringify(b.ref)}`));
  return { call, manual, cards, store, session };
}

const show = (kind: string, ref: Record<string, unknown>) => ({
  type: "module.show",
  module: { kind, ref, reason: "serve ora" },
});

test("SC-003: le carte dell'utente e quelle dell'agente hanno lo stesso tipo e lo stesso riferimento", async () => {
  const manual = await harness();
  await manual.manual([
    show("plot", { type: "doc", path: "Plot/Atto.md", anchor: "scena", block: { n: 1, text: "" } }),
    show("map", { type: "asset", path: "Mappe/Cripta.png" }),
    show("plot", { type: "doc", path: "Enemies/Morso.md" }),
  ]);
  const byAgent = await harness();
  await byAgent.call("board_place", {
    cards: [
      { kind: "plot", path: "Plot/Atto.md", anchor: "scena", quote: "Un corvo osserva", reason: "serve ora" },
      { kind: "battlemap", path: "Mappe/Cripta.png", reason: "serve ora" },
      { kind: "enemy", path: "Enemies/Morso.md", reason: "serve ora" },
    ],
  });

  const fromMaster = await manual.cards();
  const fromAgent = await byAgent.cards();
  expect(fromMaster).toEqual(fromAgent);

  // The kind is the one of the card, whatever the master or the agent asked for.
  const enemy = fromMaster.find((card) => card.ref.type === "doc" && card.ref.path === "Enemies/Morso.md");
  expect(enemy?.kind).toBe("enemy");
  const battle = fromMaster.find((card) => card.ref.type === "asset");
  expect(battle?.kind).toBe("battlemap");
  expect(fromMaster.find((card) => card.ref.type === "doc" && card.ref.anchor === "scena")?.ref).toEqual({
    type: "doc",
    path: "Plot/Atto.md",
    anchor: "scena",
    block: { n: 1, text: SCENE_BLOCK },
  });
});
