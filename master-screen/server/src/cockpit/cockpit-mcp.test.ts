import { CockpitLive } from "./live.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { fakeKindOf } from "./fake-ports.js";
import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CockpitStore } from "./store.js";
import { CockpitBus } from "./bus.js";
import { COCKPIT_TOOL_NAMES, TABLE_TOOL_NAMES, createCockpitTools, tool, type CockpitTool, type ToolContext } from "./tools.js";
import { createResolver } from "./resolvers.js";
import { TurnTokens, mcpHandler } from "./mcp.js";
import { webHandlerServer } from "./http-bridge.js";
import { listenLoopback, type Listening } from "./test-helpers/listen.js";
import type { Detail } from "./ports.js";
import { z } from "zod";
let root = "";
let server: Listening | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  if (root) await rm(root, { recursive: true, force: true });
  root = "";
});
test("MCP streamable HTTP autentica token turno e vincola la sessione", async () => {
  root = await mkdtemp(path.join(tmpdir(), "cockpit-mcp-"));
  const store = new CockpitStore(root);
  const first = await store.create({
    title: "Uno",
    provider: "claude",
    model: "m",
  });
  const second = await store.create({
    title: "Due",
    provider: "claude",
    model: "m",
  });
  const doc: Detail = {
    path: "NPCs/Ada.md",
    title: "Ada",
    category: "NPCs",
    area: "",
    scope: "Campagna",
    master: false,
    raw: "# Ada",
    html: "",
    headings: [{ id: "ada", title: "Ada", line: 1 }],
  };
  const docs = new Map([[doc.path, doc]]);
  const bus = new CockpitBus();
  const tracks = new Map();
  const resolve = createResolver({ archive: { docs }, maps: () => [], tracks });
  const fake = createFakeFramework();
  const live = new CockpitLive(store, fake.framework);
  const tools = createCockpitTools({
    store,
    live,
    categories: { kindOf: fakeKindOf, folderFor: () => null, playersFolder: () => "Players" },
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
    music: { search: async () => [], request: async () => ({}) } as never,
  });
  const tokens = new TurnTokens();
  let context: ToolContext = {
    sessionId: first.id,
    turnId: "turn",
    tools: COCKPIT_TOOL_NAMES,
    onActivity: () => {},
    setGroupId() {},
  };
  const token = tokens.issue(context);
  const handler = mcpHandler({ tokens, tools });
  server = await listenLoopback(
    webHandlerServer(
      async (request) =>
        (await handler(request)) || new Response("not found", { status: 404 }),
    ),
  );
  const url = new URL("/mcp/cockpit", server.url);
  expect((await fetch(url)).status).toBe(401);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  await client.connect(transport);
  const listed = await client.listTools();
  expect(listed.tools.some((item) => item.name === "board_place")).toBe(true);
  const result = await client.callTool({
    name: "board_place",
    arguments: {
      cards: [{ kind: "npc", path: "NPCs/Ada.md", reason: "serve" }],
    },
  });
  expect(result.isError).not.toBe(true);
  expect((await store.get(first.id)).state.board.modules).toHaveLength(1);
  expect((await store.get(second.id)).state.board.modules).toHaveLength(0);
  await client.close();
  tokens.revoke(token);
  const revoked = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  expect(revoked.status).toBe(401);
  bus.close();
  await store.close();
});

test("tools/list lists only the tools of the turn", async () => {
  root = await mkdtemp(path.join(tmpdir(), "cockpit-mcp-tools-"));
  const store = new CockpitStore(root);
  const session = await store.create({ title: "Uno", provider: "claude", model: "m" });
  const doc: Detail = {
    path: "NPCs/Ada.md",
    title: "Ada",
    category: "NPCs",
    area: "",
    scope: "Campagna",
    master: false,
    raw: "# Ada",
    html: "",
    headings: [{ id: "ada", title: "Ada", line: 1 }],
  };
  const docs = new Map([[doc.path, doc]]);
  const bus = new CockpitBus();
  const tracks = new Map();
  const resolve = createResolver({ archive: { docs }, maps: () => [], tracks });
  const fake = createFakeFramework();
  const live = new CockpitLive(store, fake.framework);
  const tools = createCockpitTools({
    store,
    live,
    categories: { kindOf: fakeKindOf, folderFor: () => null, playersFolder: () => "Players" },
    archive: { docs, search: () => ({ hits: [], total: 0 }) },
    maps: () => [],
    tracks,
    getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
    resolve,
    bus,
    music: { search: async () => [], request: async () => ({}) } as never,
  });
  const tokens = new TurnTokens();
  const token = tokens.issue({
    sessionId: session.id,
    turnId: "turn",
    tools: ["search_docs"],
    onActivity: () => {},
    setGroupId() {},
  });
  const handler = mcpHandler({ tokens, tools });
  server = await listenLoopback(
    webHandlerServer(
      async (request) =>
        (await handler(request)) || new Response("not found", { status: 404 }),
    ),
  );
  const url = new URL("/mcp/cockpit", server.url);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  await client.connect(transport);
  const listed = await client.listTools();
  expect(listed.tools.map((item) => item.name)).toEqual(["search_docs"]);
  await client.close();
  tokens.revoke(token);
  bus.close();
  await store.close();
});

test("tools/list of a table turn lists the board layout tools", async () => {
  root = await mkdtemp(path.join(tmpdir(), "cockpit-mcp-table-"));
  const store = new CockpitStore(root);
  const session = await store.create({ title: "Uno", provider: "claude", model: "m" });
  const docs = new Map<string, Detail>();
  const bus = new CockpitBus();
  const tracks = new Map();
  const resolve = createResolver({ archive: { docs }, maps: () => [], tracks });
  const fake = createFakeFramework();
  const live = new CockpitLive(store, fake.framework);
  const tools = createCockpitTools({
    store,
    live,
    categories: { kindOf: fakeKindOf, folderFor: () => null, playersFolder: () => "Players" },
    archive: { docs, search: () => ({ hits: [], total: 0 }) },
    maps: () => [],
    tracks,
    getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
    resolve,
    bus,
    music: { search: async () => [], request: async () => ({}) } as never,
  });
  const tokens = new TurnTokens();
  const token = tokens.issue({
    sessionId: session.id,
    turnId: "turn",
    tools: TABLE_TOOL_NAMES,
    onActivity: () => {},
    setGroupId() {},
  });
  const handler = mcpHandler({ tokens, tools });
  server = await listenLoopback(
    webHandlerServer(
      async (request) =>
        (await handler(request)) || new Response("not found", { status: 404 }),
    ),
  );
  const url = new URL("/mcp/cockpit", server.url);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  await client.connect(transport);
  const listed = (await client.listTools()).tools.map((item) => item.name);
  expect(listed).toContain("board_layout");
  expect(listed).toContain("board_undo");
  expect(listed).not.toContain("combat_add");
  await client.close();
  tokens.revoke(token);
  bus.close();
  await store.close();
});

/** A gate the test opens by hand, by name. */
function gates() {
  const byName = new Map<string, { promise: Promise<void>; open(): void }>();
  return {
    of(name: string) {
      let entry = byName.get(name);
      if (!entry) {
        let open!: () => void;
        const promise = new Promise<void>((resolve) => {
          open = resolve;
        });
        entry = { promise, open };
        byName.set(name, entry);
      }
      return entry;
    },
  };
}

/** Polls until the condition holds (2 s at most). */
async function waitFor(condition: () => boolean) {
  const until = Date.now() + 2000;
  while (!condition()) {
    if (Date.now() > until) throw new Error("condizione non raggiunta");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Rejects when the promise is not settled within ms. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer!: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("troppo lento")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** A turn context with a groupId kept in a closure, as turns.ts does. */
function turnContext(tools: readonly string[]): ToolContext {
  let group: string | undefined;
  return {
    sessionId: "session-locks",
    turnId: "turn-locks",
    tools,
    onActivity() {},
    get groupId() {
      return group;
    },
    setGroupId(id) {
      group = id;
    },
  };
}

/** Starts the MCP endpoint over fake tools and one turn token, and connects a client to it. */
async function connectFake(tools: CockpitTool[], context: ToolContext) {
  const tokens = new TurnTokens();
  const token = tokens.issue(context);
  const handler = mcpHandler({ tokens, tools });
  const listening = await listenLoopback(
    webHandlerServer(
      async (request) =>
        (await handler(request)) || new Response("not found", { status: 404 }),
    ),
  );
  const url = new URL("/mcp/cockpit", listening.url);
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name: "mcp-test", version: "1.0.0" });
  await client.connect(transport);
  return {
    client,
    tokens,
    token,
    async close() {
      await client.close();
      await listening.close();
    },
  };
}

test("una scrittura della stessa tabella aspetta quella in corso, in ordine di arrivo", async () => {
  const log: string[] = [];
  const held = gates();
  const fake = tool(
    "board_place",
    "fake",
    z.object({ label: z.string(), hold: z.string().optional() }),
    async (args) => {
      log.push(`start ${args.label}`);
      if (args.hold) await held.of(String(args.hold)).promise;
      log.push(`end ${args.label}`);
      return { label: args.label };
    },
    () => "fake",
  );
  const m = await connectFake([fake], turnContext(["board_place"]));
  const a = m.client.callTool({ name: "board_place", arguments: { label: "A", hold: "A" } });
  await waitFor(() => log.includes("start A"));
  const b = m.client.callTool({ name: "board_place", arguments: { label: "B" } });
  await pause(50);
  expect(log).toEqual(["start A"]);
  held.of("A").open();
  await Promise.all([a, b]);
  expect(log).toEqual(["start A", "end A", "start B", "end B"]);
  await m.close();
});

test("una lettura passa mentre una scrittura è trattenuta", async () => {
  const held = gates();
  const write = tool(
    "board_place",
    "fake",
    z.object({ hold: z.string().optional() }),
    async (args) => {
      if (args.hold) await held.of(String(args.hold)).promise;
      return {};
    },
    () => "fake",
  );
  const read = tool("get_board", "fake", z.object({}), async () => ({ read: true }), () => "fake");
  const m = await connectFake([write, read], turnContext(["board_place", "get_board"]));
  const pending = m.client.callTool({ name: "board_place", arguments: { hold: "W" } });
  await pause(30);
  const answer = await within(m.client.callTool({ name: "get_board", arguments: {} }), 1500);
  expect(answer.isError).not.toBe(true);
  held.of("W").open();
  await pending;
  await m.close();
});

test("sheet_create trattenuto non ritarda board_place, e il passo di chiusura aspetta la tabella", async () => {
  const log: string[] = [];
  const held = gates();
  const sheet = tool(
    "sheet_create",
    "fake",
    z.object({ hold: z.string().optional() }),
    async (args, context) => {
      log.push("sheet start");
      if (args.hold) await held.of(String(args.hold)).promise;
      log.push("sheet saved");
      await context.withTableLock!(async () => {
        log.push("sheet close");
      });
      return {};
    },
    () => "fake",
  );
  const place = tool(
    "board_place",
    "fake",
    z.object({ label: z.string(), hold: z.string().optional() }),
    async (args) => {
      log.push(`start ${args.label}`);
      if (args.hold) await held.of(String(args.hold)).promise;
      log.push(`end ${args.label}`);
      return {};
    },
    () => "fake",
  );
  const m = await connectFake(
    [sheet, place],
    turnContext(["sheet_create", "board_place"]),
  );
  const pendingSheet = m.client.callTool({ name: "sheet_create", arguments: { hold: "S" } });
  await waitFor(() => log.includes("sheet start"));
  // The sheet holds only the sheet key: a board write of the table goes through.
  await within(m.client.callTool({ name: "board_place", arguments: { label: "D" } }), 1500);
  expect(log.slice(-2)).toEqual(["start D", "end D"]);
  // A board write that holds the table makes the closing step wait.
  const pendingPlace = m.client.callTool({ name: "board_place", arguments: { label: "E", hold: "E" } });
  await waitFor(() => log.includes("start E"));
  held.of("S").open();
  await waitFor(() => log.includes("sheet saved"));
  await pause(50);
  expect(log.includes("sheet close")).toBe(false);
  held.of("E").open();
  await Promise.all([pendingSheet, pendingPlace]);
  expect(log.indexOf("end E")).toBeLessThan(log.indexOf("sheet close"));
  await m.close();
});

test("una chiamata in attesa del lock, con il token revocato, è rifiutata e non esegue il tool", async () => {
  const log: string[] = [];
  const held = gates();
  const place = tool(
    "board_place",
    "fake",
    z.object({ label: z.string(), hold: z.string().optional() }),
    async (args) => {
      log.push(`start ${args.label}`);
      if (args.hold) await held.of(String(args.hold)).promise;
      return {};
    },
    () => "fake",
  );
  const m = await connectFake([place], turnContext(["board_place"]));
  const first = m.client.callTool({ name: "board_place", arguments: { label: "A", hold: "A" } });
  await waitFor(() => log.includes("start A"));
  const waiting = m.client.callTool({ name: "board_place", arguments: { label: "B" } });
  await pause(50);
  m.tokens.revoke(m.token);
  held.of("A").open();
  const refused = await within(waiting, 1500);
  expect(refused.isError).toBe(true);
  expect((refused.content as { text: string }[])[0]!.text).toBe(
    "Risposta interrotta: azione non eseguita",
  );
  expect(log).toEqual(["start A"]);
  await first;
  await m.close();
});

test("il groupId impostato da una chiamata è letto dalla successiva, anche dopo un tool di scheda", async () => {
  const seen: (string | undefined)[] = [];
  const place = tool(
    "board_place",
    "fake",
    z.object({ set: z.string().optional() }),
    async (args, context) => {
      seen.push(context.groupId);
      if (args.set) context.setGroupId(String(args.set));
      return {};
    },
    () => "fake",
  );
  const sheet = tool(
    "sheet_create",
    "fake",
    z.object({}),
    async (_args, context) => {
      context.setGroupId("g2");
      return {};
    },
    () => "fake",
  );
  const context = turnContext(["board_place", "sheet_create"]);
  const m = await connectFake([place, sheet], context);
  await m.client.callTool({ name: "board_place", arguments: { set: "g1" } });
  await m.client.callTool({ name: "board_place", arguments: {} });
  await m.client.callTool({ name: "sheet_create", arguments: {} });
  await m.client.callTool({ name: "board_place", arguments: {} });
  expect(seen).toEqual([undefined, "g1", "g2"]);
  expect(context.groupId).toBe("g2");
  await m.close();
});
