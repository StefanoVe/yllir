import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect } from "./test-helpers/expect.js";
import { listenLoopback, type Listening } from "./test-helpers/listen.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { CockpitBus } from "./bus.js";
import { CockpitStore } from "./store.js";
import { createResolver } from "./resolvers.js";
import { TurnTokens, mcpHandler } from "./mcp.js";
import { createCockpitTools, type CockpitTool, type ToolContext } from "./tools.js";
import { TurnManager } from "./turns.js";
import { webHandlerServer } from "./http-bridge.js";
import { fakeKindOf } from "./fake-ports.js";
import { CockpitLive } from "./live.js";
import { TOOL_LOCKS } from "./tool-locks.js";
import type { CockpitArchive, Detail, MusicTrack } from "./ports.js";
import type { ActionGroup } from "../../../shared/src/cockpit-types.js";
import type { Provider, ProviderEvent, TurnInput } from "./providers/provider.js";
import type { ProviderId, ProviderStatus } from "../../../shared/src/cockpit-types.js";

type CallResult = { text: string; isError: boolean };
type Caller = (name: string, args: Record<string, unknown>) => Promise<CallResult>;
type Script = (input: TurnInput, call: Caller, signal: AbortSignal) => Promise<string>;

/** Calls one cockpit tool through the real MCP endpoint of the turn, as the model would. */
async function callTool(input: TurnInput, name: string, args: Record<string, unknown>): Promise<CallResult> {
  const transport = new StreamableHTTPClientTransport(new URL(input.mcp.url), {
    requestInit: { headers: { Authorization: `Bearer ${input.mcp.token}` } },
  });
  const client = new Client({ name: "parallel-provider", version: "1.0.0" });
  try {
    await client.connect(transport);
    const result = await client.callTool({ name, arguments: args });
    const content = (result.content as { text?: string }[]) ?? [];
    return { text: content.map((item) => item.text ?? "").join("\n"), isError: result.isError === true };
  } finally {
    await client.close();
  }
}

/** A provider whose answer is a script: it can call tools, wait on gates and answer differently per conversation. */
class ScriptedProvider implements Provider {
  id: ProviderId = "claude";
  defaultModel = "fake-model";
  inFlight = 0;
  maxInFlight = 0;
  constructor(private script: Script) {}
  async status(): Promise<ProviderStatus> {
    return { id: this.id, available: true, model: this.defaultModel };
  }
  async *run(input: TurnInput, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const text = await this.script(input, (name, args) => callTool(input, name, args), signal);
      yield { type: "text", text };
    } finally {
      this.inFlight--;
    }
  }
  async close() {}
}

const harnesses: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

/**
 * The turn harness of makeTurnHarness, with every tool handler wrapped so a test can see the
 * calls that run inside the locks. Ends the same way: one table, its children made by the test.
 */
async function setupParallel(
  provider: Provider,
  wrap: (tool: CockpitTool) => CockpitTool = (tool) => tool,
) {
  const fake = createFakeFramework();
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-parallel-"));
  const bus = new CockpitBus(100000);
  const tokens = new TurnTokens();
  const document: Detail = {
    path: "Plot/Scena.md",
    title: "Scena",
    category: "Plot",
    area: "",
    scope: "Campagna",
    master: false,
    raw: "# Scena\nLa scena corrente.",
    html: "",
    headings: [{ id: "scena", title: "Scena", line: 1 }],
  };
  const docs = new Map([[document.path, document]]);
  const tracks = new Map<string, MusicTrack>();
  const archive = {
    docs,
    search: () => ({ hits: [], total: 0 }),
  } as unknown as Pick<CockpitArchive, "docs" | "search">;
  const maps = () => [];
  const resolve = createResolver({ archive, maps, tracks });
  const store = new CockpitStore(root, { onChange: () => {} });
  const live = new CockpitLive(store, fake.framework);
  const noGraph = () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] });
  const tools = createCockpitTools({
    store,
    archive,
    maps,
    tracks,
    categories: { kindOf: fakeKindOf, folderFor: () => null, playersFolder: () => "Players" },
    live,
    getPlotGraph: noGraph,
    resolve,
    bus,
    music: { search: async () => [], request: async () => ({ ok: true }) } as never,
  }).map(wrap);
  const handler = mcpHandler({ tokens, tools });
  const server: Listening = await listenLoopback(
    webHandlerServer(async (request) => (await handler(request)) || new Response("Non trovato", { status: 404 })),
  );
  const turns = new TurnManager({
    store,
    bus,
    providers: { [provider.id]: provider },
    tokens,
    resolve,
    getPlotGraph: noGraph,
    mcpUrl: `${server.url}/mcp/cockpit`,
    hydrate: (session) => live.hydrate(session),
  });
  const table = await store.create({ title: "Test", provider: provider.id, model: provider.defaultModel });
  const harness = {
    store,
    turns,
    table,
    /** Creates a conversation of the table, as the screen does for a new tab. */
    async chat(): Promise<string> {
      const chat = await store.create({
        title: "",
        provider: provider.id,
        model: provider.defaultModel,
        kind: "chat",
        parentId: table.id,
      });
      return chat.id;
    },
    async close() {
      await turns.close();
      await server.close();
      bus.close();
      tokens.close();
      await store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
  harnesses.push(harness);
  return harness;
}

/** A promise the test resolves by hand: the gates of the scripts. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
}

/** Polls until the check holds (2 s at most). */
async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("Condizione non raggiunta");
}

/** Waits until the turn reaches one of the statuses, and returns the agent message of that turn. */
async function waitTurn(
  store: CockpitStore,
  sessionId: string,
  turnId: string,
  expected: string[] = ["done", "error", "cancelled"],
) {
  await until(async () => {
    const turn = (await store.get(sessionId)).turns.find((item) => item.id === turnId);
    return !!turn && expected.includes(turn.status);
  });
  const session = await store.get(sessionId);
  return session.messages.find((item) => item.turnId === turnId && item.role === "agent")!;
}

/** The ids of the cards a successful board_place answer placed, in order. */
function placedIds(result: CallResult): string[] {
  expect(result.isError).toBe(false);
  const changed = (JSON.parse(result.text) as { changed: { id: string; type: string }[] }).changed;
  return changed.filter((item) => item.type === "card").map((item) => item.id);
}

const note = (text: string) => ({ cards: [{ kind: "note", text, reason: "parallel" }] });

test("cinque conversazioni dello stesso tavolo rispondono insieme e ogni testo resta nella sua", async () => {
  const gates = [gate(), gate(), gate(), gate(), gate()];
  const labels = ["uno", "due", "tre", "quattro", "cinque"];
  const provider = new ScriptedProvider(async (input) => {
    const index = chatIds.indexOf(input.sessionId);
    await gates[index]!.promise;
    return `Risposta ${labels[index]}`;
  });
  const h = await setupParallel(provider);
  const chatIds: string[] = [];
  for (let i = 0; i < 5; i++) chatIds.push(await h.chat());
  const submitted = await Promise.all(chatIds.map((id, i) => h.turns.submit(id, `Messaggio ${labels[i]}`)));
  // All five are inside their answer at the same moment: none waits for another.
  await until(() => provider.inFlight === 5);
  expect(provider.maxInFlight).toBe(5);
  for (const item of gates) item.open();
  for (let i = 0; i < 5; i++) {
    const agent = await waitTurn(h.store, chatIds[i]!, submitted[i]!.turnId);
    expect(agent.status).toBe("complete");
    expect(agent.text).toBe(`Risposta ${labels[i]}`);
  }
});

/** Counts the table calls that run inside the lock, and the times two of them overlap. */
function countTableCalls(counters: { active: number; overlaps: number }) {
  return (tool: CockpitTool): CockpitTool => {
    if (TOOL_LOCKS[tool.name as keyof typeof TOOL_LOCKS] !== "table") return tool;
    return {
      ...tool,
      handler: async (args: unknown, context: ToolContext) => {
        counters.active++;
        if (counters.active > 1) counters.overlaps++;
        try {
          return await tool.handler(args, context);
        } finally {
          counters.active--;
        }
      },
    };
  };
}

type WriterState = { round: number; names: Map<string, string>; placed: string[]; errors: string[] };

/**
 * Conversations of one table that change the same board. Each answer places cards, moves them
 * and, for A, aligns its two cards. The names map says which conversation is who (S seeds a card).
 */
async function writers(counters: { active: number; overlaps: number }, extra = false) {
  const state: WriterState = { round: 0, names: new Map(), placed: [], errors: [] };
  const provider = new ScriptedProvider(async (input, call) => {
    const who = state.names.get(input.sessionId)!;
    const r = state.round;
    if (who === "S") {
      const seed = await call("board_place", note("seed"));
      if (seed.isError) state.errors.push(seed.text);
      else state.placed.push(...placedIds(seed));
      return "seed";
    }
    if (who === "A") {
      const place = await call("board_place", {
        cards: [
          { kind: "note", text: `A${r}a`, reason: "parallel" },
          { kind: "note", text: `A${r}b`, reason: "parallel" },
        ],
      });
      if (place.isError) state.errors.push(place.text);
      const ids = place.isError ? [] : placedIds(place);
      state.placed.push(...ids);
      if (ids.length) {
        const move = await call("board_move", { ids, x: 40 + (r % 8) * 240, y: 40 });
        if (move.isError) state.errors.push(move.text);
        const align = await call("board_align", { ids, edge: "top" });
        if (align.isError) state.errors.push(align.text);
      }
      return `Giro ${r} A`;
    }
    const place = await call("board_place", note(`B${r}`));
    if (place.isError) state.errors.push(place.text);
    const ids = place.isError ? [] : placedIds(place);
    state.placed.push(...ids);
    if (ids.length) {
      const move = await call("board_move", { ids, x: 40 + (r % 8) * 240, y: 300 });
      if (move.isError) state.errors.push(move.text);
    }
    return `Giro ${r} B`;
  });
  const h = await setupParallel(provider, countTableCalls(counters));
  const a = await h.chat();
  const b = await h.chat();
  state.names.set(a, "A");
  state.names.set(b, "B");
  const seedChat = extra ? await h.chat() : undefined;
  if (seedChat) state.names.set(seedChat, "S");
  return { h, a, b, state, seedChat };
}

/** Both conversations answer the same round together; returns the turn owners and waits for both. */
async function answerTogether(
  h: Awaited<ReturnType<typeof setupParallel>>,
  state: WriterState,
  a: string,
  b: string,
  round: number,
) {
  state.round = round;
  const submitted = await Promise.all([h.turns.submit(a, `A ${round}`), h.turns.submit(b, `B ${round}`)]);
  for (const [index, chat] of [a, b].entries()) {
    const agent = await waitTurn(h.store, chat, submitted[index]!.turnId);
    expect(agent.status).toBe("complete");
  }
  return new Map([
    [submitted[0]!.turnId, a],
    [submitted[1]!.turnId, b],
  ]);
}

/** Every card placed so far is on the board, no tool failed, and each group carries its conversation. */
async function expectAnswersOk(
  h: Awaited<ReturnType<typeof setupParallel>>,
  state: WriterState,
  owners: Map<string, string>,
) {
  expect(state.errors).toEqual([]);
  const session = await h.store.get(h.table.id);
  const modules = session.state.board.modules.map((module) => module.id);
  for (const id of state.placed) expect(modules).toContain(id);
  for (const group of session.history) {
    const owner = group.turnId ? owners.get(group.turnId) : undefined;
    if (owner) expect(group.chatId).toBe(owner);
  }
}

/** Undoes the latest steps while they belong to the given groups; returns how many were undone. */
async function undoWhile(
  h: Awaited<ReturnType<typeof setupParallel>>,
  belongs: (group: ActionGroup) => boolean,
): Promise<number> {
  let steps = 0;
  for (;;) {
    const session = await h.store.get(h.table.id);
    const latest = [...session.history].reverse().find((group) => !group.undone);
    if (!latest || !belongs(latest)) return steps;
    await h.store.undo(h.table.id, latest.id);
    steps++;
  }
}

async function usedGroups(h: Awaited<ReturnType<typeof setupParallel>>) {
  return (await h.store.get(h.table.id)).history.filter((group) => !group.undone).length;
}

test("venti tentativi: ogni tentativo porta tutte le modifiche e viene annullato fino alla scrivania di partenza", async () => {
  const counters = { active: 0, overlaps: 0 };
  const { h, a, b, state, seedChat } = await writers(counters, true);
  // A seed card stays on the board: every try starts from the board the previous one left.
  const seed = await h.turns.submit(seedChat!, "seed");
  await waitTurn(h.store, seedChat!, seed.turnId);
  expect(state.errors).toEqual([]);
  for (let attempt = 0; attempt < 20; attempt++) {
    state.placed = [];
    state.errors = [];
    const before = structuredClone((await h.store.get(h.table.id)).state.board);
    const owners = await answerTogether(h, state, a, b, attempt);
    await expectAnswersOk(h, state, owners);
    const steps = await undoWhile(h, (group) => !!group.turnId && owners.has(group.turnId));
    expect(steps).toBeGreaterThan(0);
    expect((await h.store.get(h.table.id)).state.board).toEqual(before);
  }
  expect(counters.overlaps).toBe(0);
});

test("una catena di giri senza annullare, entro 50 passi, torna alla scrivania iniziale", async (t) => {
  const counters = { active: 0, overlaps: 0 };
  const { h, a, b, state } = await writers(counters);
  const start = structuredClone((await h.store.get(h.table.id)).state.board);
  let round = 0;
  let perRound = 0;
  for (;;) {
    const used = await usedGroups(h);
    // Stop before the round that would pass 50 groups, judged by the largest round so far.
    if (round > 0 && used + perRound > 50) break;
    const owners = await answerTogether(h, state, a, b, round);
    await expectAnswersOk(h, state, owners);
    perRound = Math.max(perRound, (await usedGroups(h)) - used);
    round++;
  }
  const used = await usedGroups(h);
  expect(round).toBeGreaterThanOrEqual(2);
  expect(used).toBeLessThanOrEqual(50);
  t.diagnostic(`chain: ${round} rounds, ${used} groups`);
  const steps = await undoWhile(h, () => true);
  expect(steps).toBe(used);
  expect(counters.overlaps).toBe(0);
  expect((await h.store.get(h.table.id)).state.board).toEqual(start);
});

test("oltre 50 gruppi si annullano esattamente 50 passi; il 51° è rifiutato con 409 e la scrivania non cambia", async () => {
  let n = 0;
  const provider = new ScriptedProvider(async (_input, call) => {
    await call("board_place", note(`T${n}`));
    return "ok";
  });
  const h = await setupParallel(provider);
  const chat = await h.chat();
  for (n = 0; n < 51; n++) {
    const submitted = await h.turns.submit(chat, `m${n}`);
    await waitTurn(h.store, chat, submitted.turnId);
  }
  expect(await usedGroups(h)).toBe(51);
  // Exactly 50 steps can be undone: their snapshots are kept.
  for (let step = 0; step < 50; step++) {
    const latest = [...(await h.store.get(h.table.id)).history].reverse().find((group) => !group.undone)!;
    await h.store.undo(h.table.id, latest.id);
  }
  expect(await usedGroups(h)).toBe(1);
  const boardBefore = structuredClone((await h.store.get(h.table.id)).state.board);
  const latest = [...(await h.store.get(h.table.id)).history].reverse().find((group) => !group.undone)!;
  let status = 0;
  try {
    await h.store.undo(h.table.id, latest.id);
  } catch (error) {
    status = (error as { status?: number }).status ?? 0;
  }
  expect(status).toBe(409);
  expect((await h.store.get(h.table.id)).state.board).toEqual(boardBefore);
});

test("un sheet_create fermo in una conversazione non ritarda board_place in un'altra", async () => {
  const sheetGate = gate();
  let sheetEntered = false;
  const provider = new ScriptedProvider(async (input, call) => {
    if (input.userPrompt.includes("SHEET"))
      return (await call("sheet_create", { kind: "npc", title: "Lenta", markdown: "Una scheda.", reason: "prova" })).text;
    return (await call("board_place", note("Veloce"))).text;
  });
  const h = await setupParallel(provider, (tool) => {
    if (tool.name !== "sheet_create") return tool;
    return {
      ...tool,
      handler: async (args: unknown, context: ToolContext) => {
        sheetEntered = true;
        await sheetGate.promise;
        return tool.handler(args, context);
      },
    };
  });
  const slow = await h.chat();
  const quick = await h.chat();
  const slowTurn = await h.turns.submit(slow, "SHEET lenta");
  await until(() => sheetEntered);
  const quickTurn = await h.turns.submit(quick, "Metti una nota");
  // The quick answer ends while the sheet is still held.
  await waitTurn(h.store, quick, quickTurn.turnId);
  expect(JSON.stringify((await h.store.get(h.table.id)).state.board)).toContain("Veloce");
  expect((await h.store.get(slow)).turns.find((t) => t.id === slowTurn.turnId)!.status).not.toBe("done");
  sheetGate.open();
  await waitTurn(h.store, slow, slowTurn.turnId);
});

test("una risposta fermata mentre una chiamata aspetta il lock del tavolo: la chiamata è rifiutata, la scrivania non cambia, nessun testo dopo", async () => {
  const holdGate = gate();
  let holding = false;
  let lateResult: CallResult | undefined;
  let aStarted = false;
  const provider = new ScriptedProvider(async (input, call) => {
    if (input.userPrompt.includes("NEW MASTER MESSAGE") && input.userPrompt.includes("Prima")) {
      return (await call("board_place", note("Prima"))).text;
    }
    aStarted = true;
    lateResult = await call("board_place", note("Ritardata"));
    return "TESTO DOPO LO STOP";
  });
  const h = await setupParallel(provider, (tool) => {
    if (tool.name !== "board_place" || holding) return tool;
    return {
      ...tool,
      handler: async (args: unknown, context: ToolContext) => {
        // The first table call holds the lock until the test releases it.
        holding = true;
        await holdGate.promise;
        return tool.handler(args, context);
      },
    };
  });
  const holder = await h.chat();
  const waiting = await h.chat();
  const first = await h.turns.submit(holder, "Prima");
  await until(() => holding);
  const second = await h.turns.submit(waiting, "Seconda");
  await until(() => aStarted);
  await new Promise((resolve) => setTimeout(resolve, 30));
  await h.turns.stopConversation(waiting);
  holdGate.open();
  await waitTurn(h.store, holder, first.turnId);
  await until(() => lateResult !== undefined);
  expect(lateResult!.isError).toBe(true);
  expect(lateResult!.text).toContain("Risposta interrotta");
  const after = await h.store.get(h.table.id);
  expect(JSON.stringify(after.state.board)).not.toContain("Ritardata");
  const agent = await waitTurn(h.store, waiting, second.turnId);
  expect(agent.status).toBe("cancelled");
  expect(agent.text).not.toContain("TESTO DOPO LO STOP");
});

test("board_undo è rifiutato mentre l'ultimo passo è di una risposta ancora in corso in un'altra conversazione; l'annullamento del master non è rifiutato", async () => {
  const hold = gate();
  const placedByB = gate();
  let undoResult: CallResult | undefined;
  const provider = new ScriptedProvider(async (input, call) => {
    if (input.userPrompt.includes("Scrivi")) {
      await call("board_place", note("Di B"));
      placedByB.open();
      await hold.promise;
      return "B finita";
    }
    await placedByB.promise;
    undoResult = await call("board_undo", {});
    return "A ha provato";
  });
  const h = await setupParallel(provider);
  const b = await h.chat();
  const a = await h.chat();
  const bTurn = await h.turns.submit(b, "Scrivi");
  const aTurn = await h.turns.submit(a, "Annulla");
  await until(() => undoResult !== undefined);
  expect(undoResult!.isError).toBe(true);
  expect(undoResult!.text).toContain("aspetta che finisca");
  expect(JSON.stringify((await h.store.get(h.table.id)).state.board)).toContain("Di B");
  // The master's own undo is not refused by a running answer.
  const latest = [...(await h.store.get(h.table.id)).history].reverse().find((group) => !group.undone)!;
  await h.store.undo(h.table.id, latest.id);
  expect(JSON.stringify((await h.store.get(h.table.id)).state.board)).not.toContain("Di B");
  hold.open();
  await waitTurn(h.store, b, bTurn.turnId);
  await waitTurn(h.store, a, aTurn.turnId);
});
