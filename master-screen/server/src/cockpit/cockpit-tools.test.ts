import { afterEach, describe, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CockpitStore } from "./store.js";
import { CockpitBus } from "./bus.js";
import { CARD_TOOL_NAMES, COCKPIT_TOOL_NAMES, COMBAT_TOOL_NAMES, TABLE_TOOL_NAMES, createCockpitTools, type ToolContext } from "./tools.js";
import { CockpitLive } from "./live.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { fakeKindOf } from "./fake-ports.js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createResolver } from "./resolvers.js";
import type {
  Board,
  BoardModule,
  ChatMessage,
  CockpitSession,
  Frame,
} from "../../../shared/src/cockpit-types.js";
import { buildUserPrompt } from "./prompt.js";
import { emptyState } from "./actions.js";
import { markdownFiles } from "./test-helpers/walk.js";
import type { CockpitArchive, CockpitBattle, Detail, Hit, MapAsset } from "./ports.js";
import { CampaignCategories, categoryEntries } from "../cockpit-host/categories.js";
import { slotOrder } from "./layout.js";

let root = "";
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});

/** Heading ids as the archive computes them: lowercase, without accents or punctuation. */
function headingsOf(raw: string): Detail["headings"] {
  const headings: Detail["headings"] = [];
  raw.split("\n").forEach((text, index) => {
    const match = text.match(/^#+ (.*)$/);
    if (!match) return;
    const id = match[1]!.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    headings.push({ id, title: match[1]!, line: index + 1 });
  });
  return headings;
}

const detail = (
  file: string,
  raw: string,
  headings: Detail["headings"] = headingsOf(raw),
  title = "Atto",
): Detail => ({
  path: file,
  title,
  category: file.split("/")[0] ?? "",
  area: "Shuren",
  scope: "Campagna",
  master: false,
  raw,
  html: "",
  headings,
});

const overlaps = (a: Frame | BoardModule, b: Frame | BoardModule) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** A store with one session, a fake archive and the cockpit tools bound to them. */
async function setup(
  docs: Map<string, Detail>,
  maps: MapAsset[] = [],
  battle?: CockpitBattle,
  options: { categories?: CampaignCategories; search?: CockpitArchive["search"] } = {},
) {
  root = await mkdtemp(path.join(tmpdir(), "cockpit-tools-"));
  const store = new CockpitStore(root);
  const session = await store.create({
    title: "Test",
    provider: "claude",
    model: "fake",
  });
  await store.appendMessage(session.id, {
    id: "dm-1",
    role: "dm",
    text: "La porta si apre",
    at: new Date().toISOString(),
    turnId: "turn-1",
    status: "complete",
  });
  const played: unknown[] = [];
  const fake = createFakeFramework();
  // The engine saves a batch by copying its draft into the campaign: the fake does the same.
  fake.engine = (args) => {
    if (args[0] === "commit") {
      const rel = args[args.indexOf("--files") + 1]!;
      const draft = path.join(root, ".campaign", "drafts", rel);
      mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeFileSync(path.join(root, rel), readFileSync(draft, "utf8"));
    }
    return { code: 0, json: { ok: true } };
  };
  const live = new CockpitLive(store, fake.framework);
  await live.ensure(session.id);
  const categories = options.categories ?? {
    kindOf: fakeKindOf,
    folderFor: (kind: "npc" | "enemy" | "item" | "location") =>
      ({ npc: "NPCs", enemy: "Enemies", item: "Items", location: "World" })[kind],
    playersFolder: () => "Players",
  };
  const tracks = new Map();
  const resolve = createResolver({
    archive: { docs },
    maps: () => maps,
    tracks,
  });
  const bus = new CockpitBus(1000);
  const tools = createCockpitTools({
    store,
    archive: { docs, search: options.search ?? (() => ({ hits: [], total: 0 })) },
    maps: () => maps,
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
    battle,
    // Written sheets enter the fake archive like a rescan would add them.
    sheets: (sessionId) => ({
      root,
      categories,
      framework: fake.framework,
      docs: () => docs,
      language: "it",
      async refresh() {
        for (const file of await markdownFiles(root, [
          "NPCs",
          "Enemies",
          "Items",
          "World",
        ])) {
          const raw = await readFile(path.join(root, file), "utf8");
          const title = raw.match(/^# (.*)$/m)?.[1] ?? file;
          docs.set(file, detail(file, raw, headingsOf(raw), title));
        }
      },
      async created() {
        return (await store.sideGet(sessionId)).sheets;
      },
      async remember(sheet) {
        await store.sideUpdate(sessionId, (side) => ({
          ...side,
          sheets: [...side.sheets, sheet],
        }));
      },
    }),
    music: {
      search: async () => [],
      request: async (value: unknown) => {
        played.push(value);
        return { ok: true };
      },
    } as never,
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
  const call = async (name: string, args: Record<string, unknown>) => {
    const found = tools.find((item) => item.name === name)!;
    return found.handler(args, context);
  };
  /** Parses the JSON text of a successful tool result. */
  const json = (result: { content: { text: string }[] }) =>
    JSON.parse(result.content[0]!.text);
  return {
    store,
    live,
    fake,
    session,
    context,
    call,
    json,
    played,
    tracks,
    tools,
    async close() {
      bus.close();
      await store.close();
    },
  };
}

test("lettura, scritture MCP, validazioni e raggruppamento delle azioni", async () => {
  const docs = new Map<string, Detail>();
  docs.set(
    "Plot/Atto.md",
    detail(
      "Plot/Atto.md",
      "# Atto\nApertura.\n\n## Scena\nSezione desiderata.\n\n## Chiusura\nFine.",
      [
        { id: "atto", title: "Atto", line: 1 },
        { id: "scena", title: "Scena", line: 4 },
        { id: "chiusura", title: "Chiusura", line: 7 },
      ],
    ),
  );
  docs.set(
    "Players/Vincent Voss/scheda.md",
    detail(
      "Players/Vincent Voss/scheda.md",
      "# Vincent Voss\nUditore.",
      [{ id: "vincent-voss", title: "Vincent Voss", line: 1 }],
      "Vincent Voss",
    ),
  );
  docs.set(
    "Plot/Doppia.md",
    detail("Plot/Doppia.md", "# Doppia\n## Café\nA\n## Caf-e\nB", [
      { id: "cafe", title: "Café", line: 2 },
      { id: "caf-e", title: "Caf-e", line: 4 },
    ]),
  );
  const maps: MapAsset[] = [
    {
      path: "World/Shuren/img/mappa.png",
      src: "/api/file?path=World%2FShuren%2Fimg%2Fmappa.png",
      title: "Mappa porto",
      area: "Shuren",
      category: "Mappa",
      format: "PNG",
    },
  ];
  const h = await setup(docs, maps);
  const { store, session, call, json } = h;

  const read = await call("read_doc", {
    path: "Plot/Atto.md",
    anchor: "scena",
  });
  expect(read.isError).toBeUndefined();
  expect(read.content[0]!.text).toContain("Sezione desiderata");
  expect(read.content[0]!.text).not.toContain("Apertura");
  expect((await call("read_doc", { path: "../secret.md" })).isError).toBe(true);

  // Per-card errors do not fail the call: each item gets its own result.
  const rejected = json(
    await call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Assente.md", reason: "x" },
        { kind: "plot", path: "Plot/Doppia.md", anchor: "café", reason: "x" },
        { kind: "npc", path: "Plot/Atto.md", reason: "x" },
      ],
    }),
  ).items;
  expect(rejected[0].error).toContain("Documento non trovato");
  expect(rejected[1].error).toContain("Ancora ambigua");
  // The error tells the model which kind fits the document's folder.
  expect(rejected[2].error).toContain("richiede un documento di tipo npc");

  const sheet = json(
    await call("board_place", {
      cards: [
        {
          kind: "pc",
          path: "Players/Vincent Voss/scheda.md",
          reason: "il giocatore chiede la sua scheda",
        },
      ],
    }),
  ).items;
  expect(sheet[0].id).toBeString();
  const sheetModule = (await store.get(session.id)).state.board.modules.find(
    (m) => m.kind === "pc",
  );
  expect(sheetModule?.ref).toEqual({
    type: "doc",
    path: "Players/Vincent Voss/scheda.md",
  });
  await call("board_remove", { ids: [sheetModule!.id] });

  const frame = json(await call("board_frame", { title: "Scena 1" })).items[0];
  const shown = json(
    await call("board_place", {
      cards: [
        {
          kind: "plot",
          path: "Plot/Atto.md",
          anchor: "scena",
          reason: "serve ora",
          frame: frame.id,
          pinned: true,
        },
      ],
    }),
  ).items;
  const moduleId = shown[0].id as string;
  expect((await store.get(session.id)).state.board.modules[0]!.frameId).toBe(
    frame.id,
  );
  await call("board_highlight", { id: moduleId });
  await call("scene_set", {
    path: "Plot/Atto.md",
    anchor: "scena",
    location: "Porto",
    moment: "sera",
    party: ["Ada"],
  });
  const ledger = await call("ledger_note", {
    kind: "decision",
    title: "Entrare",
    text: "Il gruppo entra",
    evidence: ["dm-1"],
    sources: [{ path: "Plot/Atto.md", anchor: "scena" }],
  });
  expect(ledger.isError).toBeUndefined();
  const hydrated = async () => (await h.live.hydrate(await store.get(session.id))).state;
  const entryId = (await hydrated()).ledger[0]!.id;
  const badEvidence = await call("ledger_update", {
    id: entryId,
    status: "resolved",
    addEvidence: ["sconosciuto"],
  });
  expect(badEvidence.isError).toBe(true);
  expect((await hydrated()).ledger[0]!.status).toBe("active");
  expect(
    (
      await call("ledger_note", {
        kind: "fact",
        title: "x",
        text: "y",
        evidence: ["no"],
      })
    ).isError,
  ).toBe(true);
  await call("ledger_update", { id: entryId, title: "Entrati" });
  await call("ledger_remove", { id: entryId });
  await call("combat_start", {
    title: "Scontro",
    participants: [{ name: "Custode", kind: "enemy", initiative: 12, hp: 20, maxHp: 20 }],
  });
  let after = await store.get(session.id);
  const combatantId = (await hydrated()).combat!.participants[0]!.id;
  await call("combat_add", {
    participant: { name: "Ada", kind: "pc", initiative: 10 },
  });
  await call("combat_update", { id: combatantId, patch: { hp: 12 } });
  await call("combat_turn", { activeId: combatantId });
  await call("combat_notes", { notes: "La porta è chiusa" });
  await call("combat_remove", { id: combatantId });
  await call("combat_end", {});
  await call("music_play", { trackId: "track" });
  await call("music_stop", {});
  await call("open_source", { path: "Plot/Atto.md", anchor: "scena" });
  await call("board_remove", { ids: [frame.id] });
  after = await store.get(session.id);
  expect(after.history).toHaveLength(1);
  expect(new Set(after.history.map((group) => group.id)).size).toBe(1);
  expect(h.played).toHaveLength(2);
  expect(after.state.position.location).toBe("Porto");
  expect(after.state.board.highlightId).toBe(moduleId);
  expect(after.state.board.frames).toHaveLength(0);
  expect((await call("get_board", {})).isError).toBeUndefined();
  await h.close();
});

test("board_place: più carte in una chiamata, con errori singoli e senza sovrapposizioni", async () => {
  const docs = new Map<string, Detail>([
    [
      "NPCs/Ada.md",
      detail("NPCs/Ada.md", "# Ada\nLocandiera.", undefined, "Ada"),
    ],
  ]);
  const h = await setup(docs);
  const results = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "npc", path: "NPCs/Ada.md", reason: "presente" },
        { kind: "note", text: "Porta chiusa", reason: "promemoria" },
        { kind: "npc", path: "NPCs/Nope.md", reason: "inesistente" },
      ],
    }),
  ).items;
  expect(results).toHaveLength(3);
  expect(results[0].id).toBeString();
  expect(results[1].id).toBeString();
  expect(results[2].error).toBeString();
  const modules = (await h.store.get(h.session.id)).state.board.modules;
  expect(modules).toHaveLength(2);
  expect(overlaps(modules[0]!, modules[1]!)).toBe(false);
  await h.close();
});

test("board_place colloca la carta nel riquadro indicato", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Taverna" })).items[0];
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Fuoco acceso", frame: frame.id, reason: "r" },
      ],
    }),
  ).items;
  const card = (await h.store.get(h.session.id)).state.board.modules.find(
    (module) => module.id === placed[0].id,
  );
  expect(card?.frameId).toBe(frame.id);
  await h.close();
});

test("board_remove su un riquadro ne toglie il contenuto e lascia le carte fuori", async () => {
  const h = await setup(new Map());
  const frame = h.json(
    await h.call("board_frame", { title: "Scena", color: "amber" }),
  ).items[0];
  const note = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Ricordo", reason: "r" }],
    }),
  ).items;
  await h.call("board_frame", { title: "Altra", cards: [note[0].id] });
  const framed = (await h.store.get(h.session.id)).state.board;
  expect(framed.frames).toHaveLength(2);
  const moved = framed.modules[0]!;
  expect(moved.frameId).toBeDefined();
  const removed = h.json(
    await h.call("board_remove", { ids: [moved.frameId!] }),
  );
  expect(removed[0].id).toBe(moved.frameId);
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames).toHaveLength(1);
  expect(board.modules).toHaveLength(1);
  expect(board.modules[0]!.frameId).toBeUndefined();
  expect(frame.id).toBeString();
  await h.close();
});

test("board_stage prepara una sessione: un riquadro per scena, un'unica carta per PNG condiviso, una freccia e un'evidenza", async () => {
  const session = detail(
    "Players/PG/Sessione 0.md",
    "# Sessione 0\n\n- [Scena A](Sessione%200/A.md)\n- [Scena B](Sessione%200/B.md)\n",
    undefined,
    "Sessione 0",
  );
  const sceneA = detail(
    "Players/PG/Sessione 0/A.md",
    "# Scena A\n\nAda parla: [Ada](../../../NPCs/Ada.md).\n",
    undefined,
    "Scena A",
  );
  const sceneB = detail(
    "Players/PG/Sessione 0/B.md",
    "# Scena B\n\nAda e il custode: [Ada](../../../NPCs/Ada.md) e [Custode](../../../Enemies/Porta/Custode.md).\n",
    undefined,
    "Scena B",
  );
  const docs = new Map<string, Detail>([
    [session.path, session],
    [sceneA.path, sceneA],
    [sceneB.path, sceneB],
    ["NPCs/Ada.md", detail("NPCs/Ada.md", "# Ada\n", undefined, "Ada")],
    [
      "Enemies/Porta/Custode.md",
      detail("Enemies/Porta/Custode.md", "# Custode\n", undefined, "Custode"),
    ],
  ]);
  const h = await setup(docs);

  const outline = h.json(
    await h.call("session_outline", { path: "Players/PG/Sessione 0.md" }),
  );
  expect(outline.scenes).toHaveLength(2);
  expect(outline.edges).toEqual([{ from: 0, to: 1 }]);

  const staged = h.json(
    await h.call("board_stage", { path: "Players/PG/Sessione 0.md" }),
  ).items[0];
  expect(staged.skipped).toEqual([]);
  expect(staged.links).toBe(1);
  expect(staged.frames.map((frame: { title: string }) => frame.title)).toEqual([
    expect.stringContaining("Scena A"),
    expect.stringContaining("Scena B"),
  ]);
  const [frameA, frameB] = staged.frames as { id: string }[];

  const board: Board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames).toHaveLength(2);
  const npcs = board.modules.filter(
    (module) => module.ref.type === "doc" && module.ref.path === "NPCs/Ada.md",
  );
  expect(npcs).toHaveLength(1);
  expect(npcs[0]!.frameId).toBe(frameA!.id);
  expect(
    board.modules.filter(
      (module) =>
        module.ref.type === "doc" &&
        module.ref.path === "Enemies/Porta/Custode.md",
    ),
  ).toHaveLength(1);
  expect(
    board.links.some(
      (link) => link.from === frameA!.id && link.to === frameB!.id,
    ),
  ).toBe(true);
  expect(board.highlightId).toBe(frameA!.id);
  expect(overlaps(board.frames[0]!, board.frames[1]!)).toBe(false);
  expect((await h.store.get(h.session.id)).history).toHaveLength(1);
  await h.close();
});

test("il digest elenca riquadri e carte, con evidenza e troncamento", () => {
  const titles: Record<string, string> = {
    m1: "Ada",
    m2: "Mappa del porto",
    m3: "Nota",
  };
  const board: Board = {
    frames: [
      {
        id: "f1",
        title: "1 · Porto",
        x: 0,
        y: 0,
        w: 300,
        h: 200,
        addedBy: "agent",
        addedAt: "",
        updatedAt: "",
      },
    ],
    modules: [
      card("m1", "npc", "f1"),
      card("m2", "map", undefined, true),
      card("m3", "note", undefined),
    ],
    links: [],
    highlightId: "f1",
  };
  const session = sessionWith(board);
  const message = currentMessage();
  const digest = buildUserPrompt(session, message, {
    resolve: (module) => ({ title: titles[module.id] ?? "modulo" }),
  });
  expect(digest).toContain("DESK: 3 cards, 1 frames, highlight: 1 · Porto");
  expect(digest).toContain("- f1 · frame «1 · Porto»: m1 Ada (npc)");
  expect(digest).toContain(
    "- outside frames: m2 Mappa del porto (map) (pinned), m3 Nota (note)",
  );
  expect(digest.length).toBeLessThanOrEqual(12000);

  const crowded: Board = {
    frames: [
      {
        id: "f1",
        title: "Tutto",
        x: 0,
        y: 0,
        w: 300,
        h: 200,
        addedBy: "agent",
        addedAt: "",
        updatedAt: "",
      },
    ],
    modules: Array.from({ length: 150 }, (_, index) =>
      card(`c${index}`, "note", "f1", false, "x".repeat(80)),
    ),
    links: [],
    highlightId: null,
  };
  const long = buildUserPrompt(sessionWith(crowded), message, {
    resolve: (module) => ({ title: `${module.id} ${"titolo ".repeat(10)}` }),
  });
  expect(long).toContain("more cards not shown");
  expect(long).toContain("highlight: none");
  expect(long).toContain("NEW MASTER MESSAGE (current-id)");
  expect(long.length).toBeLessThanOrEqual(12000);
});

function card(
  id: string,
  kind: BoardModule["kind"],
  frameId: string | undefined,
  pinned = false,
  text = "",
): BoardModule {
  return {
    id,
    kind,
    ref: { type: "note", text },
    ...(frameId ? { frameId } : {}),
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    pinned,
    reason: "r",
    addedBy: "agent",
    addedAt: "",
    updatedAt: "",
  };
}

function sessionWith(board: Board): CockpitSession {
  return {
    id: "s",
    title: "Test",
    provider: "claude",
    model: "m",
    createdAt: "",
    updatedAt: "",
    revision: 0,
    state: { ...emptyState(), board },
    history: [],
    messages: [],
    turns: [],
  };
}

function currentMessage(): ChatMessage {
  return {
    id: "current-id",
    role: "dm",
    text: "Si parte",
    at: "",
    turnId: "t",
    status: "complete",
  };
}

test("board_link accetta un elenco di collegamenti con esiti singoli e mantiene la forma singola", async () => {
  const h = await setup(new Map());
  const [a, b, c] = ["Alfa", "Beta", "Gamma"].map(async (title) =>
    h.json(await h.call("board_frame", { title })).items[0],
  );
  const [fa, fb, fc] = await Promise.all([a, b, c]);
  const single = h.json(
    await h.call("board_link", { from: fa.id, to: fb.id, label: "uno" }),
  );
  expect(single.id).toBeString();
  const batch = h.json(
    await h.call("board_link", {
      links: [
        { from: fb.id, to: fc.id },
        { from: fa.id, to: "inesistente" },
      ],
    }),
  );
  expect(batch).toHaveLength(2);
  expect(batch[0].id).toBeString();
  expect(batch[1].error).toBeString();
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.links).toHaveLength(2);
  const mixed = await h.call("board_link", {
    from: fa.id,
    to: fb.id,
    links: [{ from: fb.id, to: fc.id }],
  });
  expect(mixed.isError).toBe(true);
  await h.close();
});

test("board_frame con cards, after e before crea il riquadro, sposta le carte e aggiunge i due collegamenti", async () => {
  const h = await setup(new Map());
  const [prima, dopo] = [
    h.json(await h.call("board_frame", { title: "Prima" })).items[0],
    h.json(await h.call("board_frame", { title: "Dopo" })).items[0],
  ];
  const note = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Dettaglio", reason: "r" }],
    }),
  ).items;
  const frame = h.json(
    await h.call("board_frame", {
      title: "Ramo",
      cards: [note[0].id],
      after: [prima.id],
      before: [dopo.id],
    }),
  ).items[0];
  const board = (await h.store.get(h.session.id)).state.board;
  const moved = board.modules.find((module) => module.id === note[0].id)!;
  expect(moved.frameId).toBe(frame.id);
  expect(board.frames.some((item) => item.id === frame.id)).toBe(true);
  expect(board.links.map((link) => `${link.from}>${link.to}`).sort()).toEqual(
    [`${prima.id}>${frame.id}`, `${frame.id}>${dopo.id}`].sort(),
  );
  expect(frame.errors).toBeUndefined();
  await h.close();
});

test("board_move sposta carte dentro un riquadro e fuori con null", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Musiche" })).items[0];
  const note = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Brano", reason: "r" }],
    }),
  ).items;
  const cardId = note[0].id as string;
  const inside = h.json(
    await h.call("board_move", { ids: [cardId], frame: frame.id }),
  ).items;
  expect(inside[0].id).toBe(cardId);
  let board = (await h.store.get(h.session.id)).state.board;
  expect(board.modules[0]!.frameId).toBe(frame.id);
  await h.call("board_move", { ids: [cardId], frame: null });
  board = (await h.store.get(h.session.id)).state.board;
  expect(board.modules[0]!.frameId).toBeUndefined();
  const missing = await h.call("board_move", {
    ids: [cardId],
    frame: "non-esiste",
  });
  expect(missing.isError).toBe(true);
  await h.close();
});

test("board_position sposta un riquadro con le sue carte, dà errore per id ignoti e rifiuta un elemento senza coordinate", async () => {
  const h = await setup(new Map());
  const frame = h.json(
    await h.call("board_frame", {
      title: "Scena",
      cards: [],
    }),
  ).items[0];
  const note = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Dentro", reason: "r", frame: frame.id }],
    }),
  ).items;
  const cardId = note[0].id as string;
  let board = (await h.store.get(h.session.id)).state.board;
  const before = {
    frame: board.frames.find((item) => item.id === frame.id)!,
    card: board.modules.find((item) => item.id === cardId)!,
  };
  const moved = h.json(
    await h.call("board_position", {
      items: [{ id: frame.id, x: before.frame.x + 400, y: before.frame.y }],
    }),
  ).items;
  expect(moved[0].error).toBeUndefined();
  board = (await h.store.get(h.session.id)).state.board;
  const after = {
    frame: board.frames.find((item) => item.id === frame.id)!,
    card: board.modules.find((item) => item.id === cardId)!,
  };
  expect(after.frame.x).toBe(before.frame.x + 400);
  expect(after.card.x).toBe(before.card.x + 400);
  expect(after.card.y).toBe(before.card.y);

  const unknown = h.json(
    await h.call("board_position", {
      items: [
        { id: "non-esiste", x: 10 },
        { id: cardId, w: 300 },
      ],
    }),
  ).items;
  expect(unknown[0].id).toBe("non-esiste");
  expect(unknown[0].error).toBeDefined();
  expect(unknown[1].error).toBeUndefined();

  const rejected = await h.call("board_position", {
    items: [{ id: cardId }],
  });
  expect(rejected.isError).toBe(true);
  expect(rejected.content[0]!.text).toContain("almeno una tra x, y, w, h");
  await h.close();
});

test("board_arrange con frame riordina solo quel riquadro e rifiuta un riquadro ignoto", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Taverna" })).items[0];
  await h.call("board_place", {
    cards: [{ kind: "note", text: "Uno", reason: "r", frame: frame.id }],
  });
  const arranged = await h.call("board_arrange", { frame: frame.id });
  expect(arranged.isError).toBeUndefined();
  const missing = await h.call("board_arrange", { frame: "non-esiste" });
  expect(missing.isError).toBe(true);
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames.some((item) => item.id === frame.id)).toBe(true);
  await h.close();
});

test("board_frame con id rinomina e ricolora un riquadro esistente; senza id il titolo è obbligatorio", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Vecchio" })).items[0];
  const updated = h.json(
    await h.call("board_frame", { id: frame.id, title: "Nuovo", color: "blue" }),
  ).items[0];
  expect(updated.id).toBe(frame.id);
  expect(updated.title).toBe("Nuovo");
  let board = (await h.store.get(h.session.id)).state.board;
  const renamed = board.frames.find((item) => item.id === frame.id)!;
  expect(renamed.title).toBe("Nuovo");
  expect(renamed.color).toBe("blue");
  expect(board.frames).toHaveLength(1);

  const recolored = h.json(
    await h.call("board_frame", { id: frame.id, color: "red" }),
  ).items[0];
  expect(recolored.id).toBe(frame.id);
  board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames[0]!.title).toBe("Nuovo");
  expect(board.frames[0]!.color).toBe("red");

  const noTitle = await h.call("board_frame", { color: "green" });
  expect(noTitle.isError).toBe(true);
  expect(noTitle.content[0]!.text).toBe("Serve title per creare un riquadro");
  expect((await h.store.get(h.session.id)).state.board.frames).toHaveLength(1);
  await h.close();
});

test("board_place con musica senza trackId indica board_move", async () => {
  const h = await setup(new Map());
  const result = h.json(
    await h.call("board_place", {
      cards: [{ kind: "music", reason: "r" }],
    }),
  ).items;
  expect(result[0].error).toContain("board_move");
  await h.close();
});

test("board_place: una carta musica con trackId e path dice di tenere solo trackId, senza indicare board_move", async () => {
  const h = await setup(new Map());
  h.tracks.set("track-1", { id: "track-1", title: "BGM Grafreitur" } as never);
  const result = h.json(
    await h.call("board_place", {
      cards: [{ kind: "music", trackId: "track-1", path: "Music/bgm.md", reason: "r" }],
    }),
  ).items;
  expect(result[0].error).toContain("solo trackId");
  expect(result[0].error).toContain("path");
  expect(result[0].error).not.toContain("board_move");
  expect((await h.store.get(h.session.id)).state.board.modules).toHaveLength(0);
  await h.close();
});

test("board_place: una nota con path dice di tenere solo text", async () => {
  const h = await setup(new Map());
  const result = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Porta chiusa", path: "NPCs/Ada.md", reason: "r" }],
    }),
  ).items;
  expect(result[0].error).toContain("solo text");
  expect(result[0].error).toContain("path");
  expect((await h.store.get(h.session.id)).state.board.modules).toHaveLength(0);
  await h.close();
});

test("board_frame con cards che non sono carte della scrivania non lascia riquadri vuoti e indica board_place", async () => {
  const h = await setup(new Map());
  const result = await h.call("board_frame", { title: "Ramo", cards: ["track-1"] });
  expect(result.isError).toBe(true);
  const text = result.content[0]!.text;
  expect(text).toContain("board_place");
  expect(text).toContain("track-1");
  expect((await h.store.get(h.session.id)).state.board.frames).toHaveLength(0);
  await h.close();
});

test("get_board compact: solo id, tipo, titolo, provenienza e riquadri, senza coordinate né registro", async () => {
  const h = await setup(new Map());
  await h.call("board_place", {
    cards: [{ kind: "note", text: "Dettaglio", reason: "r" }],
  });
  const board = h.json(await h.call("get_board", { compact: true }));
  expect(board.cards).toHaveLength(1);
  expect(board.cards[0].source).toBe("nota");
  expect(board.cards[0].title).toBeString();
  expect(board.cards[0]).not.toHaveProperty("x");
  expect(board.cards[0]).not.toHaveProperty("y");
  expect(board).not.toHaveProperty("ledger");
  expect(board).not.toHaveProperty("party");
  expect(board).not.toHaveProperty("links");
  expect(board.frames).toEqual([]);
  expect(board.overlaps).toEqual([]);
  // The default output is unchanged: it still carries the ledger.
  const full = h.json(await h.call("get_board", {}));
  expect(full).toHaveProperty("ledger");
  await h.close();
});

test("get_board riporta la provenienza di ogni carta", async () => {
  const h = await setup(new Map());
  await h.call("board_place", {
    cards: [{ kind: "note", text: "Appunto", reason: "r" }],
  });
  const board = h.json(await h.call("get_board", {}));
  expect(board.cards[0].source).toBe("nota");
  await h.close();
});

test("ogni chiamata di strumento scrive una riga in tools.jsonl della sessione", async () => {
  const h = await setup(new Map());
  await h.call("board_place", {
    cards: [{ kind: "music", reason: "r" }],
  });
  const file = path.join(root, ".campaign", "state", "live", "cockpit", h.session.id, "tools.jsonl");
  const lines = (await readFile(file, "utf8")).trim().split("\n");
  expect(lines).toHaveLength(1);
  const entry = JSON.parse(lines[0]!);
  expect(entry.tool).toBe("board_place");
  expect(entry.turnId).toBe("turn-1");
  expect(entry.ok).toBe(true);
  expect(entry.args.length).toBeLessThanOrEqual(500);
  await h.close();
});

test("board_place: «@N» mette una carta accanto a una messa prima nella stessa chiamata", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Versione master", reason: "master" },
        { kind: "note", text: "Versione giocatori", near: "@1", reason: "pg" },
        { kind: "note", text: "Rotta", near: "@9", reason: "errore" },
      ],
    }),
  ).items;
  const board = (await h.store.get(h.session.id)).state.board;
  const first = board.modules.find((m) => m.id === placed[0].id)!;
  const second = board.modules.find((m) => m.id === placed[1].id)!;
  // Placed right of or below the first card, touching its edge (plus the gap).
  expect(
    second.x === first.x + first.w + 24 || second.y === first.y + first.h + 24,
  ).toBe(true);
  expect(placed[2].error).toContain("@9");
  await h.close();
});

test("board_remove toglie anche una singola freccia", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "A", reason: "a" },
        { kind: "note", text: "B", reason: "b" },
      ],
    }),
  ).items;
  await h.call("board_link", { from: placed[0].id, to: placed[1].id });
  const link = (await h.store.get(h.session.id)).state.board.links[0]!;
  const result = h.json(await h.call("board_remove", { ids: [link.id] }));
  expect(result[0].error).toBeUndefined();
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.links).toHaveLength(0);
  expect(board.modules).toHaveLength(2);
  await h.close();
});

test("board_place salva il titolo del brano nella carta musicale", async () => {
  const h = await setup(new Map());
  h.tracks.set("track-1", { id: "track-1", title: "BGM Grafreitur" } as never);
  await h.call("board_place", {
    cards: [{ kind: "music", trackId: "track-1", reason: "atmosfera" }],
  });
  const card = (await h.store.get(h.session.id)).state.board.modules[0]!;
  expect(card.ref).toEqual({
    type: "track",
    trackId: "track-1",
    title: "BGM Grafreitur",
  });
  // After a restart the cache is empty: the saved title still names the card.
  h.tracks.clear();
  const board = h.json(await h.call("get_board", {}));
  expect(board.cards[0].title).toBe("BGM Grafreitur");
  await h.close();
});

test("sheet_create scrive la scheda, la mostra e sheet_update la riscrive", async () => {
  const docs = new Map([
    [
      "NPCs/Shuren/Kaelen.md",
      detail(
        "NPCs/Shuren/Kaelen.md",
        "# Kaelen\n\nGuardia.",
        undefined,
        "Kaelen",
      ),
    ],
  ]);
  const h = await setup(docs);
  const created = h.json(
    await h.call("sheet_create", {
      kind: "npc",
      area: "Shuren",
      title: "Oste Lun",
      markdown: "Amico di Kaelen.",
      reason: "Improvvisato al tavolo",
    }),
  );
  expect(created.path).toBe("NPCs/Shuren/Oste Lun.md");
  // The draft went through check and commit of the engine, with the campaign's own message.
  expect(h.fake.engineCalls.map((call) => call[0])).toEqual(["check", "commit"]);
  expect(h.fake.engineCalls[1]).toEqual([
    "commit",
    "--files",
    "NPCs/Shuren/Oste Lun.md",
    "--message",
    "Scheda creata al tavolo: Oste Lun.",
  ]);
  expect(await readFile(path.join(root, created.path), "utf8")).not.toContain("<!-- cockpit");
  const { state } = await h.store.get(h.session.id);
  const card = state.board.modules.find((module) => module.id === created.id)!;
  expect(card.kind).toBe("npc");
  expect(card.ref).toEqual({ type: "doc", path: created.path });
  const again = await h.call("sheet_create", {
    kind: "npc",
    area: "Shuren",
    title: "Oste Lun",
    markdown: "x",
    reason: "doppione",
  });
  expect(again.isError).toBe(true);
  const updated = await h.call("sheet_update", {
    path: created.path,
    markdown: "Cugino di Kaelen.",
  });
  expect(updated.isError).toBeUndefined();
  expect(await readFile(path.join(root, created.path), "utf8")).toContain(
    "Cugino di Kaelen.",
  );
  const locked = await h.call("sheet_update", {
    path: "NPCs/Shuren/Kaelen.md",
    markdown: "x",
  });
  expect(locked.isError).toBe(true);
  await h.close();
});

test("combat_condition: il partecipante si trova per nome; ogni risultato di combattimento riporta solo gli avvisi nuovi", async () => {
  const h = await setup(new Map());
  await h.call("combat_start", {
    title: "Porto",
    participants: [
      { name: "Custode", kind: "enemy", initiative: 12, hp: 5, maxHp: 20 },
      { name: "Ada", kind: "pc", initiative: 10 },
    ],
  });
  const added = h.json(await h.call("combat_condition", { participant: "custode", condition: "prone" }));
  expect(added.participant.conditions).toEqual(["prone"]);
  expect(added.notices).toEqual([]);
  const id = added.participant.id as string;

  // Damage that takes the creature to 0 hp: the result carries the defeat, once.
  const hurt = h.json(await h.call("combat_update", { id, patch: { hp: 0 } }));
  expect(hurt.notices.map((n: { kind: string; name: string }) => [n.kind, n.name])).toEqual([["defeated", "Custode"]]);
  const turn = h.json(await h.call("combat_turn", { activeId: id }));
  expect(turn.notices).toEqual([]);

  const removed = h.json(await h.call("combat_condition", { participant: id, condition: "prone", remove: true }));
  expect(removed.participant.conditions).toEqual([]);
  expect(removed.notices).toEqual([]);

  expect((await h.call("combat_condition", { participant: "Ada", condition: "prone" })).isError).toBe(true);
  expect((await h.call("combat_condition", { participant: "Nessuno", condition: "prone" })).isError).toBe(true);
  expect((await h.call("combat_condition", { participant: id, condition: "prone", rounds: 2 })).isError).toBe(true);
  const ended = h.json(await h.call("combat_end", {}));
  expect(ended.notices).toEqual([]);
  await h.close();
});

test("combat_card_set passa l'input validato a setCard e rifiuta un'azione senza effetto", async () => {
  const calls: Array<{ sheet: string; input: unknown }> = [];
  const battle: CockpitBattle = {
    find: async () => [],
    setMap: async () => ({ map: null, positions: {}, revision: 0 }),
    move: async () => ({ map: null, positions: {}, revision: 0 }),
    setCard: async (sheet, input) => {
      calls.push({ sheet, input });
      return { sheet, sheetHash: "0123456789abcdef", actions: input.actions, at: "" };
    },
  };
  const h = await setup(new Map(), [], battle);
  const morso = {
    name: "Morso",
    timing: "own_turn",
    cost: "action",
    kind: "attack",
    toHit: 5,
    damage: [{ dice: "2d6+3", type: "perforante" }],
    effect: "Morde un bersaglio vicino.",
  };
  const traits = [{ name: "Calore", text: "Scalda chi la tocca." }];
  const ok = h.json(await h.call("combat_card_set", { sheet: "Creature/Verme.md", actions: [morso], traits }));
  expect(ok).toEqual({ sheet: "Creature/Verme.md", actions: 1 });
  expect(calls).toEqual([{ sheet: "Creature/Verme.md", input: { actions: [morso], traits } }]);

  const senza = {
    name: "Morso",
    timing: "own_turn",
    cost: "action",
    kind: "attack",
  };
  const bad = await h.call("combat_card_set", { sheet: "Creature/Verme.md", actions: [senza] });
  expect(bad.isError).toBe(true);
  expect(calls).toHaveLength(1);
  await h.close();
});

test("il tavolo ha solo combat_start tra gli strumenti di combattimento, e combat_start avvia lo scontro", async () => {
  const table: readonly string[] = TABLE_TOOL_NAMES;
  const combatOnly = ["combat_add", "combat_update", "combat_remove", "combat_turn", "combat_notes", "combat_end", "combat_condition", "find_battle_map", "battle_map_set", "battle_move", "combat_card_set"];
  expect(table).toContain("combat_start");
  for (const name of combatOnly) expect(table).not.toContain(name);
  expect(COMBAT_TOOL_NAMES).toContain("combat_start");
  for (const name of combatOnly.filter((name) => name !== "combat_card_set")) expect(COMBAT_TOOL_NAMES).toContain(name);
  expect(COMBAT_TOOL_NAMES).not.toContain("combat_card_set");

  const h = await setup(new Map());
  h.context.tools = TABLE_TOOL_NAMES;
  const started = h.json(
    await h.call("combat_start", {
      title: "Porto",
      participants: [
        { name: "Custode", kind: "enemy", initiative: null },
        { name: "Ada", kind: "pc", initiative: 10 },
      ],
    }),
  );
  expect(started).toBeDefined();
  const state = (await h.live.hydrate(await h.store.get(h.session.id))).state;
  expect(state.combat?.title).toBe("Porto");
  expect(state.combat?.participants.map((p) => p.name).sort()).toEqual(["Ada", "Custode"]);
  await h.close();
});

test("every tool of createCockpitTools is listed in COCKPIT_TOOL_NAMES, and the reverse", async () => {
  const h = await setup(new Map());
  const built = h.tools.map((item) => item.name).sort();
  const listed = [...COCKPIT_TOOL_NAMES].sort();
  expect(built).toEqual(listed);
  await h.close();
});

test("the table gets the board layout tools, and the layout save/list/restore tools fail without a layouts store", async () => {
  const layoutTools = ["board_layout", "board_offset", "board_align", "board_distribute", "board_undo", "board_layout_save", "board_layout_list", "board_layout_restore"];
  for (const name of layoutTools) {
    expect(COCKPIT_TOOL_NAMES).toContain(name);
    expect(TABLE_TOOL_NAMES).toContain(name);
  }
  const h = await setup(new Map());
  const listed = await h.call("board_layout_list", {});
  expect(listed.isError).toBe(true);
  await h.close();
});

test("board_place: x e y mettono la carta nel punto indicato, con w e h", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Lettera", x: 500, y: 300, w: 200, h: 120, reason: "r" }],
    }),
  ).items;
  const card = (await h.store.get(h.session.id)).state.board.modules.find((m) => m.id === placed[0].id)!;
  expect([card.x, card.y, card.w, card.h]).toEqual([500, 300, 200, 120]);
  await h.close();
});

test("board_place: index mette la carta nel posto indicato del riquadro e fa scalare le altre", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Scena" })).items[0];
  const first = h.json(
    await h.call("board_place", { cards: [{ kind: "note", text: "Primo", frame: frame.id, reason: "r" }] }),
  ).items;
  const second = h.json(
    await h.call("board_place", { cards: [{ kind: "note", text: "Secondo", frame: frame.id, index: 0, reason: "r" }] }),
  ).items;
  const board = (await h.store.get(h.session.id)).state.board;
  const box = board.frames.find((f) => f.id === frame.id)!;
  const a = board.modules.find((m) => m.id === first[0].id)!;
  const b = board.modules.find((m) => m.id === second[0].id)!;
  expect(b.x).toBe(box.x + 24);
  expect(b.y).toBe(box.y + 48);
  expect(a.y).toBe(b.y);
  expect(a.x).toBeGreaterThan(b.x);
  await h.close();
});

test("board_place: side mette la carta sul lato indicato di «@1»", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Porta", reason: "r" },
        { kind: "note", text: "Finestra", near: "@1", side: "left", reason: "r" },
      ],
    }),
  ).items;
  const board = (await h.store.get(h.session.id)).state.board;
  const door = board.modules.find((m) => m.id === placed[0].id)!;
  const lamp = board.modules.find((m) => m.id === placed[1].id)!;
  expect(lamp.x + lamp.w + 24).toBe(door.x);
  expect(lamp.y).toBe(door.y);
  await h.close();
});

test("board_place: newFrame crea il riquadro con la carta, «@f1» lo indica dopo e «@f2» inesistente dà errore", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Porta", newFrame: { title: "Taverna", color: "amber" }, reason: "r" },
        { kind: "note", text: "Fuoco", frame: "@f1", index: 1, reason: "r" },
        { kind: "note", text: "Vicino", near: "@f1", side: "right", reason: "r" },
        { kind: "note", text: "Errore", frame: "@f2", reason: "r" },
      ],
    }),
  ).items;
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames).toHaveLength(1);
  const box = board.frames[0]!;
  expect(box.title).toBe("Taverna");
  expect(box.color).toBe("amber");
  expect(placed[0].frameId).toBe(box.id);
  expect(board.modules.find((m) => m.id === placed[1].id)!.frameId).toBe(box.id);
  const near = board.modules.find((m) => m.id === placed[2].id)!;
  expect(near.frameId).toBeUndefined();
  expect(near.x).toBe(box.x + box.w + 24);
  expect(placed[3].error).toContain("@f2");
  await h.close();
});

test("board_move con index riordina la carta nel suo riquadro", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Musiche" })).items[0];
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Uno", frame: frame.id, reason: "r" },
        { kind: "note", text: "Due", frame: frame.id, reason: "r" },
        { kind: "note", text: "Tre", frame: frame.id, reason: "r" },
      ],
    }),
  ).items;
  await h.call("board_move", { ids: [placed[2].id], index: 0 });
  const board = (await h.store.get(h.session.id)).state.board;
  const box = board.frames.find((f) => f.id === frame.id)!;
  const third = board.modules.find((m) => m.id === placed[2].id)!;
  expect(third.x).toBe(box.x + 24);
  expect(third.y).toBe(box.y + 48);
  const onlyIndex = await h.call("board_move", { ids: [placed[0].id], index: 0 });
  expect(onlyIndex.isError).toBeFalsy();
  await h.close();
});

test("board_move con near e side, o con x e y, sposta la carta; index con x o near è un errore", async () => {
  const h = await setup(new Map());
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Mappa", reason: "r" },
        { kind: "note", text: "Lettera", reason: "r" },
      ],
    }),
  ).items;
  const [mapId, letterId] = [placed[0].id as string, placed[1].id as string];
  const find = async (id: string) =>
    (await h.store.get(h.session.id)).state.board.modules.find((m) => m.id === id)!;
  await h.call("board_move", { ids: [letterId], near: mapId, side: "right" });
  const map = await find(mapId);
  const letter = await find(letterId);
  expect(letter.x).toBe(map.x + map.w + 24);
  expect(letter.y).toBe(map.y);
  await h.call("board_move", { ids: [letterId], x: 700, y: 90 });
  const moved = await find(letterId);
  expect([moved.x, moved.y]).toEqual([700, 90]);
  const conflict = await h.call("board_move", { ids: [letterId], index: 0, x: 1 });
  expect(conflict.isError).toBe(true);
  await h.close();
});

test("board_reorder rimette le carte del riquadro nell'ordine dato e rifiuta una carta di un altro posto", async () => {
  const h = await setup(new Map());
  expect(COCKPIT_TOOL_NAMES).toContain("board_reorder");
  expect(TABLE_TOOL_NAMES).toContain("board_reorder");
  const frame = h.json(await h.call("board_frame", { title: "Scena" })).items[0];
  const placed = h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "A", frame: frame.id, reason: "r" },
        { kind: "note", text: "B", frame: frame.id, reason: "r" },
        { kind: "note", text: "C", frame: frame.id, reason: "r" },
        { kind: "note", text: "Fuori", reason: "r" },
      ],
    }),
  ).items;
  const [a, b, c, outside] = placed.map((p: { id: string }) => p.id);
  const done = h.json(await h.call("board_reorder", { frame: frame.id, ids: [c, a] })).items[0];
  expect(done.id).toBe(frame.id);
  const board = h.json(await h.call("get_board", {}));
  const cardIds: string[] = board.frames[0].cardIds;
  expect(cardIds).toHaveLength(3);
  expect(cardIds.slice(0, 2)).toEqual([c, a]);
  expect(cardIds[2]).toBe(b);
  const bad = await h.call("board_reorder", { frame: frame.id, ids: [outside] });
  expect(bad.isError).toBe(true);
  expect(bad.content[0]!.text).toContain("Il modulo non è in questo riquadro");
  await h.close();
});

test("get_board riporta colore, cardIds, posto libero e sovrapposizioni", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Porto", color: "amber" })).items[0];
  const inFrame = h.json(
    await h.call("board_place", {
      cards: [{ kind: "note", text: "Molo", frame: frame.id, color: "blue", reason: "r" }],
    }),
  ).items;
  h.json(
    await h.call("board_place", {
      cards: [
        { kind: "note", text: "Uno", reason: "r" },
        { kind: "note", text: "Due", reason: "r" },
      ],
    }),
  ).items;
  const loose = (await h.store.get(h.session.id)).state.board.modules.filter((m) => !m.frameId);
  await h.call("board_position", { items: [{ id: loose[1]!.id, x: loose[0]!.x, y: loose[0]!.y }] });
  const board = h.json(await h.call("get_board", {}));
  expect(board.frames[0].color).toBe("amber");
  expect(board.cards.find((c: { id: string }) => c.id === inFrame[0].id).color).toBe("blue");
  expect(board.frames[0].cardIds).toEqual([inFrame[0].id]);
  expect(typeof board.frames[0].free.x).toBe("number");
  expect(typeof board.frames[0].free.y).toBe("number");
  expect(
    board.overlaps.some((pair: string[]) => pair.includes(loose[0]!.id) && pair.includes(loose[1]!.id)),
  ).toBe(true);
  await h.close();
});

test("board_frame: color null toglie il colore, x e y creano il riquadro nel punto, side senza near è un errore", async () => {
  const h = await setup(new Map());
  const frame = h.json(
    await h.call("board_frame", { title: "Ponte", color: "green", x: 900, y: 40 }),
  ).items[0];
  let box = (await h.store.get(h.session.id)).state.board.frames.find((f) => f.id === frame.id)!;
  expect([box.x, box.y, box.color]).toEqual([900, 40, "green"]);
  await h.call("board_frame", { id: frame.id, color: null });
  box = (await h.store.get(h.session.id)).state.board.frames.find((f) => f.id === frame.id)!;
  expect(box.color).toBeUndefined();
  const noNear = await h.call("board_frame", { title: "Lato", side: "left" });
  expect(noNear.isError).toBe(true);
  expect(noNear.content[0]!.text).toBe("side richiede near");
  const moved = await h.call("board_frame", { id: frame.id, x: 1 });
  expect(moved.isError).toBe(true);
  expect(moved.content[0]!.text).toContain("valgono solo alla creazione");
  await h.close();
});

test("board_remove con withCards toglie il riquadro con le sue carte; su una carta dà errore", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Scena" })).items[0];
  const inside = h.json(
    await h.call("board_place", { cards: [{ kind: "note", text: "Dentro", frame: frame.id, reason: "r" }] }),
  ).items;
  const loose = h.json(
    await h.call("board_place", { cards: [{ kind: "note", text: "Fuori", reason: "r" }] }),
  ).items;
  const bad = h.json(await h.call("board_remove", { ids: [loose[0].id], withCards: true }));
  expect(bad[0].error).toContain("withCards");
  expect((await h.store.get(h.session.id)).state.board.modules).toHaveLength(2);
  const removed = h.json(await h.call("board_remove", { ids: [frame.id], withCards: true }));
  expect(removed[0].id).toBe(frame.id);
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames).toHaveLength(0);
  expect(board.modules.map((m) => m.id)).toEqual([loose[0].id]);
  expect(board.modules.some((m) => m.id === inside[0].id)).toBe(false);
  await h.close();
});

test("board_remove di un riquadro senza withCards lascia le sue carte fuori dai riquadri", async () => {
  const h = await setup(new Map());
  const frame = h.json(await h.call("board_frame", { title: "Scena" })).items[0];
  h.json(await h.call("board_place", { cards: [{ kind: "note", text: "Dentro", frame: frame.id, reason: "r" }] })).items;
  h.json(await h.call("board_remove", { ids: [frame.id] }));
  const board = (await h.store.get(h.session.id)).state.board;
  expect(board.frames).toHaveLength(0);
  expect(board.modules).toHaveLength(1);
  expect(board.modules[0]!.frameId).toBeUndefined();
  await h.close();
});

test("combat_card_set è solo dello strumento di carte, non della tavola", () => {
  expect(COCKPIT_TOOL_NAMES).toContain("combat_card_set");
  expect(CARD_TOOL_NAMES).toEqual(["combat_card_set"]);
  expect(TABLE_TOOL_NAMES).not.toContain("combat_card_set");
});

test("un documento di una cartella esterna si legge e si cerca, ma non si riscrive", async () => {
  const raw = "# Raatnagar\nCittà sul delta.";
  const docs = new Map<string, Detail>();
  docs.set("shared/Luoghi/Raatnagar.md", detail("shared/Luoghi/Raatnagar.md", raw, headingsOf(raw), "Raatnagar"));
  const categories = new CampaignCategories();
  categories.load(
    categoryEntries([
      { id: "shared", folder: "shared", type: "external" },
      { id: "characters", folder: "Personaggi", type: "subjects" },
    ]),
  );
  const hit: Hit = {
    path: "shared/Luoghi/Raatnagar.md",
    title: "Raatnagar",
    category: "shared",
    area: "Luoghi",
    scope: "Campagna",
    master: false,
    excerpt: "Città sul delta",
    anchor: "raatnagar",
  };
  const h = await setup(docs, [], undefined, {
    categories,
    search: () => ({ hits: [hit], total: 1 }),
  });
  const { call, json } = h;

  const read = await call("read_doc", { path: "shared/Luoghi/Raatnagar.md" });
  expect(read.isError).toBeUndefined();
  expect(read.content[0]!.text).toContain("Città sul delta");

  const found = json(await call("search_docs", { query: "delta" }));
  expect(found.map((item: Hit) => item.path)).toEqual(["shared/Luoghi/Raatnagar.md"]);

  // A symbolic link that leaves the campaign is not a document of any category: refused as before.
  const outside = await call("read_doc", { path: "linked.md" });
  expect(outside.isError).toBe(true);
  expect(outside.content[0]!.text).toContain("Percorso fuori");

  const written = await call("sheet_update", { path: "shared/Luoghi/Raatnagar.md", markdown: "Nuovo testo." });
  expect(written.isError).toBe(true);
  expect(written.content[0]!.text).toContain("Il documento appartiene al mondo condiviso ed è in sola lettura");
  await h.close();
});

test("search_docs: with a didYouMean from the archive, the result is { hits, didYouMean }", async () => {
  const raw = "# Merivale\nCittà sul delta.";
  const docs = new Map<string, Detail>();
  docs.set("shared/Luoghi/Merivale.md", detail("shared/Luoghi/Merivale.md", raw, headingsOf(raw), "Merivale"));
  const categories = new CampaignCategories();
  categories.load(
    categoryEntries([
      { id: "shared", folder: "shared", type: "external" },
      { id: "characters", folder: "Personaggi", type: "subjects" },
    ]),
  );
  const hit: Hit = {
    path: "shared/Luoghi/Merivale.md",
    title: "Merivale",
    category: "shared",
    area: "Luoghi",
    scope: "Campagna",
    master: false,
    excerpt: "Città sul delta",
    anchor: "merivale",
  };
  const h = await setup(docs, [], undefined, {
    categories,
    search: () => ({ hits: [hit], total: 1, didYouMean: "Merivale" }),
  });

  const found = h.json(await h.call("search_docs", { query: "Merivale" }));
  expect(Array.isArray(found.hits)).toBe(true);
  expect(found.hits.map((item: Hit) => item.path)).toEqual(["shared/Luoghi/Merivale.md"]);
  expect(found.didYouMean).toBe("Merivale");
  await h.close();
});

test("combat_turn: activeId null sends combat.turn with activeId null and no round; a round is an invalid input", async () => {
  const h = await setup(new Map());
  await h.call("combat_start", {
    title: "Porto",
    participants: [
      { name: "Custode", kind: "enemy", initiative: 12, hp: 5, maxHp: 20 },
      { name: "Ada", kind: "pc", initiative: 10 },
    ],
  });
  const sent: unknown[] = [];
  const apply = h.live.apply.bind(h.live);
  h.live.apply = (async (...args: Parameters<typeof h.live.apply>) => {
    sent.push(args[1]);
    return apply(...args);
  }) as typeof h.live.apply;

  const turn = await h.call("combat_turn", { activeId: null });
  expect(turn.isError).toBeUndefined();
  expect(sent).toEqual([{ type: "combat.turn", activeId: null }]);

  const rejected = await h.call("combat_turn", { activeId: null, round: 2 });
  expect(rejected.isError).toBe(true);
  expect(rejected.content[0]!.text.startsWith("Input non valido")).toBe(true);
  expect(sent).toHaveLength(1);
  await h.close();
});

test("board_place con anchor e quote salva il blocco con la sua impronta; get_board la mostra", async () => {
  const parse = (result: { content: { text: string }[] }) => JSON.parse(result.content[0]!.text);
  const raw = "# Atto\n\n## Scena\n\nIl cancello è chiuso a chiave.\n\nUn corvo osserva.\n";
  const doc: Detail = {
    ...detail("Plot/Atto.md", raw),
    blocks: [
      { anchor: "scena", n: 0, text: "il cancello e chiuso a chiave.", kind: "paragraph", part: "public" },
      { anchor: "scena", n: 1, text: "un corvo osserva.", kind: "paragraph", part: "public" },
    ],
  };
  const h = await setup(new Map([["Plot/Atto.md", doc]]));
  parse(
    await h.call("board_place", {
      cards: [
        { kind: "plot", path: "Plot/Atto.md", anchor: "scena", quote: "Un corvo osserva", reason: "serve ora" },
      ],
    }),
  );
  const placed = (await h.store.get(h.session.id)).state.board.modules[0]!;
  expect(placed.ref).toEqual({
    type: "doc",
    path: "Plot/Atto.md",
    anchor: "scena",
    block: { n: 1, text: "un corvo osserva." },
  });
  const board = parse(await h.call("get_board", {}));
  expect(board.cards[0].source).toBe("Plot/Atto.md#scena ¶1 «un corvo osserva.»");

  // A quote that matches no block fails, and the error lists the blocks of that heading.
  const failed = parse(
    await h.call("board_place", {
      cards: [
        { kind: "plot", path: "Plot/Atto.md", anchor: "scena", quote: "Nessun riscontro", reason: "x" },
      ],
    }),
  ).items;
  expect(failed[0].error).toContain("¶0 «il cancello e chiuso a chiave.»");
  expect(failed[0].error).toContain("¶1 «un corvo osserva.»");
});

describe("get_board filters", () => {
  /** Twelve frames with eleven notes each, plus twenty loose notes: 152 cards and 12 frames. */
  async function denseBoard() {
    const h = await setup(new Map());
    const frames: Array<{ id: string }> = [];
    for (let i = 0; i < 12; i++) {
      frames.push(h.json(await h.call("board_frame", { title: `Riquadro ${i + 1}` })).items[0]);
    }
    for (const [i, frame] of frames.entries()) {
      await h.call("board_place", {
        cards: Array.from({ length: 11 }, (_, j) => ({
          kind: "note",
          text: `Carta ${i}-${j}`,
          frame: frame.id,
          reason: "r",
        })),
      });
    }
    await h.call("board_place", {
      cards: Array.from({ length: 20 }, (_, j) => ({
        kind: "note",
        text: `Sciolta ${j}`,
        reason: "r",
      })),
    });
    return h;
  }
  const hits = (
    r: { x: number; y: number; w: number; h: number },
    a: { x: number; y: number; w: number; h: number },
  ) => r.x < a.x + a.w && a.x < r.x + r.w && r.y < a.y + a.h && a.y < r.y + r.h;

  test("frames: solo il riquadro indicato, con le sue carte in ordine di posto", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const f1 = board.frames[0]!;
    const answer = h.json(await h.call("get_board", { frames: [f1.id] }));
    expect(answer.frames.map((f: { id: string }) => f.id)).toEqual([f1.id]);
    expect(answer.frames[0].x).toBe(Math.round(f1.x));
    expect(answer.frames[0].w).toBe(Math.round(f1.w));
    expect(answer.frames[0].cardIds).toEqual(slotOrder(board, f1.id));
    const inFrame = board.modules.filter((m) => m.frameId === f1.id).map((m) => m.id);
    expect(answer.cards.map((c: { id: string }) => c.id).sort()).toEqual(inFrame.sort());
    for (const card of answer.cards) {
      expect(card.frameId).toBe(f1.id);
      expect(typeof card.slot).toBe("number");
      expect(typeof card.x).toBe("number");
      expect(typeof card.y).toBe("number");
      expect(typeof card.w).toBe("number");
      expect(typeof card.h).toBe("number");
    }
    await h.close();
  });

  test("ids: solo le voci indicate; quelle sconosciute finiscono in unknown", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const cardA = board.modules[0]!.id;
    const answer = h.json(await h.call("get_board", { ids: [cardA, "nope"] }));
    expect(answer.cards.map((c: { id: string }) => c.id)).toEqual([cardA]);
    expect(answer.frames).toEqual([]);
    expect(answer.unknown).toEqual(["nope"]);
    await h.close();
  });

  test("kind: solo le carte di quel tipo, nessun riquadro", async () => {
    const h = await denseBoard();
    for (const id of ["track-1", "track-2", "track-3"]) {
      h.tracks.set(id, { id, title: `BGM ${id}` } as never);
    }
    await h.call("board_place", {
      cards: ["track-1", "track-2", "track-3"].map((trackId) => ({
        kind: "music",
        trackId,
        reason: "r",
      })),
    });
    const board = (await h.store.get(h.session.id)).state.board;
    const music = h.json(await h.call("get_board", { kind: ["music"] }));
    expect(music.cards).toHaveLength(3);
    expect(music.cards.every((c: { kind: string }) => c.kind === "music")).toBe(true);
    expect(music.frames).toEqual([]);
    const lore = h.json(await h.call("get_board", { kind: ["lore"] }));
    expect(lore.cards).toEqual([]);
    expect(lore.frames).toEqual([]);
    // 152 notes and 12 frames are above the limit: the answer is the note, not the list.
    const notes = h.json(await h.call("get_board", { kind: ["note"] }));
    expect(notes.cards).toEqual([]);
    expect(notes.note).toContain("restringi");
    expect(board.modules.length).toBe(155);
    await h.close();
  });

  test("area: gli elementi che intersecano l'area", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const f1 = board.frames[0]!;
    const area = { x: f1.x, y: f1.y, w: f1.w, h: f1.h };
    const answer = h.json(await h.call("get_board", { area }));
    const expectedCards = board.modules.filter((m) => hits(m, area)).map((m) => m.id);
    const expectedFrames = board.frames.filter((f) => hits(f, area)).map((f) => f.id);
    expect(answer.cards.map((c: { id: string }) => c.id).sort()).toEqual(expectedCards.sort());
    expect(answer.frames.map((f: { id: string }) => f.id)).toEqual(expectedFrames);
    expect(answer.frames.map((f: { id: string }) => f.id)).toContain(f1.id);
    await h.close();
  });

  test("filtri combinati sono in AND", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const f1 = board.frames[0]!;
    const both = h.json(await h.call("get_board", { frames: [f1.id], kind: ["note"] }));
    expect(both.cards.map((c: { id: string }) => c.id).sort()).toEqual(
      board.modules.filter((m) => m.frameId === f1.id).map((m) => m.id).sort(),
    );
    expect(both.frames).toEqual([]);
    const none = h.json(await h.call("get_board", { frames: [f1.id], kind: ["lore"] }));
    expect(none.cards).toEqual([]);
    expect(none.frames).toEqual([]);
    await h.close();
  });

  test("nessuna corrispondenza: liste vuote e nota", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const answer = h.json(
      await h.call("get_board", { frames: [board.frames[0]!.id], kind: ["lore"] }),
    );
    expect(answer.cards).toEqual([]);
    expect(answer.frames).toEqual([]);
    expect(answer.note).toBe("nessun elemento corrisponde al filtro");
    await h.close();
  });

  test("oltre 120 elementi corrispondenti: nessun elemento, nota con il numero e restringi", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const count = board.modules.length + board.frames.length;
    expect(count > 120).toBe(true);
    const answer = h.json(
      await h.call("get_board", { area: { x: -100000, y: -100000, w: 200000, h: 200000 } }),
    );
    expect(answer.cards).toEqual([]);
    expect(answer.frames).toEqual([]);
    expect(answer.note).toContain(String(count));
    expect(answer.note).toContain("restringi");
    await h.close();
  });

  test("area con larghezza zero: errore dello strumento", async () => {
    const h = await denseBoard();
    const result = await h.call("get_board", { area: { x: 0, y: 0, w: 0, h: 10 } });
    expect(result.isError).toBe(true);
    await h.close();
  });

  test("senza filtri la risposta mantiene le sue chiavi e cardIds segue l'ordine di posto", async () => {
    const h = await setup(new Map());
    const frame = h.json(await h.call("board_frame", { title: "Ordine" })).items[0];
    h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Destra", frame: frame.id, reason: "r" },
          { kind: "note", text: "Sinistra", frame: frame.id, reason: "r" },
        ],
      }),
    ).items;
    const before = (await h.store.get(h.session.id)).state.board;
    const inFrame = before.modules.filter((m) => m.frameId === frame.id);
    const [right, left] = [inFrame[0]!, inFrame[1]!];
    await h.call("board_position", {
      items: [
        { id: right.id, x: right.x + 200, y: right.y + 10 },
        { id: left.id, x: left.x - 200, y: left.y + 20 },
      ],
    });
    const board = (await h.store.get(h.session.id)).state.board;
    const full = h.json(await h.call("get_board", {}));
    for (const key of ["position", "party", "cards", "frames", "overlaps", "links", "ledger", "combat"]) {
      expect(full).toHaveProperty(key);
    }
    const shown = full.frames.find((f: { id: string }) => f.id === frame.id);
    expect(shown.cardIds).toEqual(slotOrder(board, frame.id));
    expect(shown.cardIds[0]).toBe(left.id);
    await h.close();
  });

  test("compact è ignorato quando c'è un filtro", async () => {
    const h = await denseBoard();
    const board = (await h.store.get(h.session.id)).state.board;
    const f1 = board.frames[0]!;
    const answer = h.json(await h.call("get_board", { compact: true, frames: [f1.id] }));
    expect(answer.frames.map((f: { id: string }) => f.id)).toEqual([f1.id]);
    expect(answer.cards[0]).toHaveProperty("x");
    expect(answer).not.toHaveProperty("ledger");
    await h.close();
  });
});

describe("write tools return the final state", () => {
  /** Two cards inside a frame and two loose ones, placed through board_place. */
  async function seed() {
    const h = await setup(new Map());
    const frameId = h.json(await h.call("board_frame", { title: "Scena" })).items[0].id as string;
    const placed = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Dentro uno", frame: frameId, reason: "r" },
          { kind: "note", text: "Dentro due", frame: frameId, reason: "r" },
          { kind: "note", text: "Fuori", reason: "r" },
          { kind: "note", text: "Fuori due", reason: "r" },
        ],
      }),
    ).items as { id: string }[];
    return { h, frameId, placed };
  }

  /** Every changed element equals what get_board reports for the same id. */
  async function expectMatchesBoard(
    h: Awaited<ReturnType<typeof setup>>,
    answer: { changed: { id: string }[] },
  ) {
    const ids = answer.changed.map((item) => item.id);
    const read = h.json(await h.call("get_board", { ids }));
    const seen = [...read.cards, ...read.frames] as { id: string }[];
    expect(seen.map((item) => item.id).sort()).toEqual([...ids].sort());
    for (const item of answer.changed) {
      expect(seen.find((other) => other.id === item.id)).toEqual(item);
    }
  }

  test("board_place: changed coincide con get_board e contiene le carte create", async () => {
    const { h, frameId } = await seed();
    const answer = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Nuova", reason: "r" },
          { kind: "note", text: "Nel riquadro", frame: frameId, reason: "r" },
        ],
      }),
    );
    expect(answer.failed).toEqual([]);
    const ids = answer.items.map((item: { id: string }) => item.id);
    for (const id of ids) expect(answer.changed.map((c: { id: string }) => c.id)).toContain(id);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_stage: changed coincide con get_board e contiene i riquadri della sessione", async () => {
    const session = detail(
      "Players/PG/Sessione 0.md",
      "# Sessione 0\n\n- [Scena A](Sessione%200/A.md)\n- [Scena B](Sessione%200/B.md)\n",
      undefined,
      "Sessione 0",
    );
    const sceneA = detail("Players/PG/Sessione 0/A.md", "# Scena A\n\nAda parla: [Ada](../../../NPCs/Ada.md).\n", undefined, "Scena A");
    const sceneB = detail("Players/PG/Sessione 0/B.md", "# Scena B\n\nAda e il custode: [Ada](../../../NPCs/Ada.md).\n", undefined, "Scena B");
    const docs = new Map<string, Detail>([
      [session.path, session],
      [sceneA.path, sceneA],
      [sceneB.path, sceneB],
      ["NPCs/Ada.md", detail("NPCs/Ada.md", "# Ada\n", undefined, "Ada")],
    ]);
    const h = await setup(docs);
    const answer = h.json(await h.call("board_stage", { path: "Players/PG/Sessione 0.md" }));
    const frameIds = answer.items[0].frames.map((frame: { id: string }) => frame.id);
    expect(frameIds).toHaveLength(2);
    for (const id of frameIds) expect(answer.changed.map((c: { id: string }) => c.id)).toContain(id);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_move: changed coincide con get_board e contiene la carta spostata", async () => {
    const { h, frameId, placed } = await seed();
    const answer = h.json(await h.call("board_move", { ids: [placed[2]!.id], frame: frameId }));
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(placed[2]!.id);
    expect(answer.failed).toEqual([]);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_position: changed coincide con get_board e contiene l'elemento spostato", async () => {
    const { h, placed } = await seed();
    const answer = h.json(
      await h.call("board_position", { items: [{ id: placed[2]!.id, x: 1500, y: 1500 }] }),
    );
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(placed[2]!.id);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_reorder: changed coincide con get_board e contiene il riquadro riordinato", async () => {
    const { h, frameId, placed } = await seed();
    const answer = h.json(
      await h.call("board_reorder", { frame: frameId, ids: [placed[1]!.id, placed[0]!.id] }),
    );
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(frameId);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_frame: changed coincide con get_board e contiene il riquadro e le carte entrate", async () => {
    const { h, placed } = await seed();
    const answer = h.json(
      await h.call("board_frame", { title: "Nuovo", cards: [placed[2]!.id] }),
    );
    const frameId = answer.items[0].id as string;
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(frameId);
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(placed[2]!.id);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_arrange: changed coincide con get_board e contiene il riquadro riordinato", async () => {
    const { h, frameId } = await seed();
    const answer = h.json(await h.call("board_arrange", { frame: frameId }));
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(frameId);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("un riquadro che deve crescere per una carta entra in changed anche senza essere nominato", async () => {
    const h = await setup(new Map());
    const frameId = h.json(await h.call("board_frame", { title: "Stretto", w: 40, h: 40 })).items[0].id as string;
    const frameBefore = (await h.store.get(h.session.id)).state.board.frames.find((f) => f.id === frameId)!;
    const answer = h.json(
      await h.call("board_place", {
        cards: [{ kind: "note", text: "Dentro", frame: frameId, reason: "r" }],
      }),
    );
    const frameAfter = (await h.store.get(h.session.id)).state.board.frames.find((f) => f.id === frameId)!;
    expect(frameAfter.w > frameBefore.w || frameAfter.h > frameBefore.h).toBe(true);
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(frameId);
    await expectMatchesBoard(h, answer);
    await h.close();
  });

  test("board_position: un id ignoto finisce in failed con il motivo, quello valido in changed", async () => {
    const { h, placed } = await seed();
    const answer = h.json(
      await h.call("board_position", {
        items: [
          { id: "non-esiste", x: 10 },
          { id: placed[2]!.id, x: 1500 },
        ],
      }),
    );
    expect(answer.failed).toHaveLength(1);
    expect(answer.failed[0].id).toBe("non-esiste");
    expect(answer.failed[0].error.length).toBeGreaterThan(0);
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(placed[2]!.id);
    expect(answer.items[1].error).toBeUndefined();
    await h.close();
  });
});

describe("exact placement and size limits (board tools)", () => {
  const boardOf = async (h: Awaited<ReturnType<typeof setup>>) =>
    (await h.store.get(h.session.id)).state.board;

  test("board_place con exact: la carta va contro il lato di near, centrata, e changed riporta le coordinate", async () => {
    const h = await setup(new Map());
    const door = h.json(
      await h.call("board_place", { cards: [{ kind: "note", text: "Porta", x: 400, y: 200, w: 200, h: 120, reason: "r" }] }),
    ).items[0];
    const answer = h.json(
      await h.call("board_place", {
        cards: [{ kind: "note", text: "Lettera", near: door.id, side: "right", exact: true, align: "center", w: 200, h: 80, reason: "r" }],
      }),
    );
    const placed = answer.changed.find((c: { id: string }) => c.id === answer.items[0].id);
    const target = (await boardOf(h)).modules.find((m) => m.id === door.id)!;
    expect(placed.x).toBe(target.x + target.w + 24);
    expect(placed.y + placed.h / 2).toBe(target.y + target.h / 2);
    expect(answer.failed).toEqual([]);
    await h.close();
  });

  test("board_place con exact e push: l'ostacolo finisce in changed e non si sovrappone più", async () => {
    const h = await setup(new Map());
    const placed = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Porta", x: 400, y: 200, w: 200, h: 120, reason: "r" },
          { kind: "note", text: "Muro", x: 650, y: 200, w: 200, h: 120, reason: "r" },
        ],
      }),
    ).items as { id: string }[];
    const answer = h.json(
      await h.call("board_place", {
        cards: [{ kind: "note", text: "Lettera", near: placed[0]!.id, side: "right", exact: true, push: true, w: 200, h: 120, reason: "r" }],
      }),
    );
    const board = await boardOf(h);
    const letter = board.modules.find((m) => m.id === answer.items[0].id)!;
    const wall = board.modules.find((m) => m.id === placed[1]!.id)!;
    expect(letter.x).toBe(400 + 200 + 24);
    expect(answer.changed.map((c: { id: string }) => c.id)).toContain(placed[1]!.id);
    expect(overlaps(letter, wall)).toBe(false);
    await h.close();
  });

  test("board_place con align senza exact è un errore della singola voce", async () => {
    const h = await setup(new Map());
    const door = h.json(
      await h.call("board_place", { cards: [{ kind: "note", text: "Porta", reason: "r" }] }),
    ).items[0];
    const answer = h.json(
      await h.call("board_place", {
        cards: [{ kind: "note", text: "Lettera", near: door.id, side: "right", align: "center", reason: "r" }],
      }),
    );
    expect(answer.items[0].error).toContain("align e push richiedono exact");
    expect(answer.failed[0].error).toContain("align e push richiedono exact");
    await h.close();
  });

  test("board_move con near uguale a un id spostato dà errore", async () => {
    const h = await setup(new Map());
    const placed = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Mappa", reason: "r" },
          { kind: "note", text: "Lettera", reason: "r" },
        ],
      }),
    ).items as { id: string }[];
    const result = await h.call("board_move", { ids: [placed[0]!.id, placed[1]!.id], near: placed[0]!.id, side: "right" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("near non può indicare un elemento che stai spostando");
    await h.close();
  });

  test("board_move con exact: la carta va contro il lato di near, allineata con align", async () => {
    const h = await setup(new Map());
    const placed = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Mappa", x: 400, y: 200, w: 200, h: 120, reason: "r" },
          { kind: "note", text: "Lettera", x: 900, y: 500, w: 200, h: 80, reason: "r" },
        ],
      }),
    ).items as { id: string }[];
    await h.call("board_move", { ids: [placed[1]!.id], near: placed[0]!.id, side: "below", exact: true, align: "end" });
    const board = await boardOf(h);
    const map = board.modules.find((m) => m.id === placed[0]!.id)!;
    const letter = board.modules.find((m) => m.id === placed[1]!.id)!;
    expect(letter.y).toBe(map.y + map.h + 24);
    expect(letter.x + letter.w).toBe(map.x + map.w);
    await h.close();
  });

  test("board_move con align senza exact, o exact senza side, è un errore", async () => {
    const h = await setup(new Map());
    const placed = h.json(
      await h.call("board_place", {
        cards: [
          { kind: "note", text: "Mappa", reason: "r" },
          { kind: "note", text: "Lettera", reason: "r" },
        ],
      }),
    ).items as { id: string }[];
    const noExact = await h.call("board_move", { ids: [placed[1]!.id], near: placed[0]!.id, side: "right", align: "center" });
    expect(noExact.isError).toBe(true);
    const noSide = await h.call("board_move", { ids: [placed[1]!.id], near: placed[0]!.id, exact: true });
    expect(noSide.isError).toBe(true);
    await h.close();
  });

  test("board_frame con w 6000 crea il riquadro (il limite dei riquadri è MAX_FRAME_SIZE)", async () => {
    const h = await setup(new Map());
    const answer = await h.call("board_frame", { title: "Piazza", w: 6000 });
    expect(answer.isError).toBeFalsy();
    const frame = (await boardOf(h)).frames[0]!;
    expect(frame.w).toBe(6000);
    await h.close();
  });

  test("board_position ridimensiona un riquadro a h 4500 senza errori", async () => {
    const h = await setup(new Map());
    const frame = h.json(await h.call("board_frame", { title: "Lunga" })).items[0];
    const answer = h.json(await h.call("board_position", { items: [{ id: frame.id, h: 4500 }] }));
    expect(answer.failed).toEqual([]);
    expect((await boardOf(h)).frames.find((f) => f.id === frame.id)!.h).toBe(4500);
    await h.close();
  });

  test("board_place di 60 note in un riquadro: nessuna voce fallita, tutte dentro il riquadro", async () => {
    const h = await setup(new Map());
    const frameId = h.json(await h.call("board_frame", { title: "Taverna" })).items[0].id as string;
    const notes = (from: number, to: number) =>
      Array.from({ length: to - from }, (_, i) => ({
        kind: "note",
        text: `Nota ${from + i}`,
        frame: frameId,
        reason: "r",
      }));
    const first = h.json(await h.call("board_place", { cards: notes(0, 40) }));
    const second = h.json(await h.call("board_place", { cards: notes(40, 60) }));
    expect(first.failed).toEqual([]);
    expect(second.failed).toEqual([]);
    const board = await boardOf(h);
    expect(board.modules.filter((m) => m.frameId === frameId)).toHaveLength(60);
    await h.close();
  });

  test("board_position: una carta a w 5000 finisce in failed con il limite di 4000", async () => {
    const h = await setup(new Map());
    const placed = h.json(
      await h.call("board_place", { cards: [{ kind: "note", text: "Grande", reason: "r" }] }),
    ).items as { id: string }[];
    const answer = h.json(
      await h.call("board_position", { items: [{ id: placed[0]!.id, w: 5000 }] }),
    );
    expect(answer.failed).toHaveLength(1);
    expect(answer.failed[0].error).toContain("4000");
    await h.close();
  });

  test("board_position: un riquadro a h 25000 dà errore", async () => {
    const h = await setup(new Map());
    const frame = h.json(await h.call("board_frame", { title: "Enorme" })).items[0];
    const result = await h.call("board_position", { items: [{ id: frame.id, h: 25000 }] });
    expect(result.isError).toBe(true);
    await h.close();
  });
});

test("sheet_create fa il passo di chiusura sulla scrivania sotto il lock della tabella, e lo salta con show false", async () => {
  const docs = new Map([
    [
      "NPCs/Shuren/Kaelen.md",
      detail("NPCs/Shuren/Kaelen.md", "# Kaelen\n\nGuardia.", undefined, "Kaelen"),
    ],
  ]);
  const h = await setup(docs);
  const locked: string[] = [];
  h.context.withTableLock = async <T>(fn: () => Promise<T>) => {
    locked.push("enter");
    try {
      return await fn();
    } finally {
      locked.push("leave");
    }
  };
  const shown = h.json(
    await h.call("sheet_create", {
      kind: "npc",
      area: "Shuren",
      title: "Oste Brun",
      markdown: "Vicino di Kaelen.",
      reason: "Al tavolo",
    }),
  );
  expect(locked).toEqual(["enter", "leave"]);
  const { state } = await h.store.get(h.session.id);
  expect(state.board.modules.some((module) => module.id === shown.id)).toBe(true);
  // With show false the sheet is saved but nothing reaches the board: no table lock.
  const saved = h.json(
    await h.call("sheet_create", {
      kind: "npc",
      area: "Shuren",
      title: "Oste Sten",
      markdown: "Senza scrivania.",
      reason: "Solo archivio",
      show: false,
    }),
  );
  expect(saved.path).toBe("NPCs/Shuren/Oste Sten.md");
  expect(locked).toEqual(["enter", "leave"]);
  await h.close();
});
