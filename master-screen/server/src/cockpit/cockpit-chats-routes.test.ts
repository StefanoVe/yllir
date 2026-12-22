import { afterEach, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "./test-helpers/expect.js";
import { FakeProvider, type FakeStep } from "./test-helpers/fake-provider.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { makeTurnHarness } from "./test-helpers/cockpit-harness.js";
import { cockpitApi } from "./api.js";
import { createResolver } from "./resolvers.js";
import { createFakePorts } from "./fake-ports.js";
import { createCockpit } from "./index.js";
import { CockpitStore } from "./store.js";
import type { Cockpit } from "./index.js";

type Frame = Record<string, any>;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((run) => run()));
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CONVERSATION_ONLY = "Non disponibile in una conversazione";
const TABLE_ONLY = "Scrivi in una conversazione del tavolo";

/** A whole cockpit over a temporary campaign folder, with a fake provider and framework. */
async function setup(steps: FakeStep[] = []) {
  const campaign = await mkdtemp(path.join(tmpdir(), "cockpit-routes-"));
  const sessionsRoot = path.join(campaign, ".campaign", "state", "live", "cockpit");
  const provider = new FakeProvider(steps);
  const fake = createFakeFramework();
  const cockpit = createCockpit({
    root: campaign,
    sessionsRoot,
    port: 1,
    provider,
    ports: createFakePorts(),
    framework: fake.framework,
  });
  cleanups.push(async () => {
    await cockpit.close();
    await rm(campaign, { recursive: true, force: true });
  });
  const call = (method: string, route: string, body?: unknown) =>
    cockpit.handle(
      new Request(`http://localhost${route}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    ) as Promise<Response>;
  /** A second writer on the same folder, for states the routes do not reach yet (archived, extra children). */
  const writer = () => new CockpitStore(campaign, { sessionsRoot });
  return { cockpit, provider, fake, call, writer };
}

/** A request with a raw body (files), sent to the cockpit as it is. */
function rawRequest(cockpit: Cockpit, method: string, route: string, body?: string, type?: string) {
  return cockpit.handle(
    new Request(`http://localhost${route}`, { method, headers: type ? { "Content-Type": type } : {}, body }),
  ) as Promise<Response>;
}

type Call = (method: string, route: string, body?: unknown) => Promise<Response>;
const sessionRoute = (id: string, rest = "") => `/api/cockpit/sessions/${id}${rest}`;

async function openTable(call: Call) {
  const created = await call("POST", "/api/cockpit/sessions", { title: "Serata" });
  expect(created.status).toBe(201);
  const table = (await created.json()) as Frame;
  return { table: table.id as string, chat: table.chats[0].id as string };
}

/** Polls a session's view until the turn has one of the statuses. */
async function waitFor(call: Call, sessionId: string, turnId: string, statuses: string[]) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const view = (await (await call("GET", sessionRoute(sessionId))).json()) as Frame;
    const turn = (view.turns as Frame[]).find((item) => item.id === turnId);
    if (turn && statuses.includes(turn.status)) return turn;
    await sleep(5);
  }
  throw new Error(`Turno ${turnId} non ha raggiunto ${statuses.join("/")}`);
}

test("messages on a table id are refused with 409; a conversation accepts them", async () => {
  const { call, table, chat } = await setupWithTable([{ type: "event", event: { type: "text", text: "ok" } }]);
  const onTable = await call("POST", sessionRoute(table, "/messages"), { text: "Ciao" });
  expect(onTable.status).toBe(409);
  expect((await onTable.json()).error).toBe(TABLE_ONLY);
  const onChat = await call("POST", sessionRoute(chat, "/messages"), { text: "Ciao" });
  expect(onChat.status).toBe(202);
});

test("a message to an archived conversation is refused with 409", async () => {
  const { call, chat, writer } = await setupWithTable([{ type: "event", event: { type: "text", text: "ok" } }]);
  await writer().patchChat(chat, { archivedAt: new Date().toISOString() });
  const response = await call("POST", sessionRoute(chat, "/messages"), { text: "Ciao" });
  expect(response.status).toBe(409);
});

test("cancel on a table id is refused with 409; cancel of a running conversation turn works", async () => {
  const { call, table, chat, provider } = await setupWithTable([{ type: "block" }]);
  const posted = (await (await call("POST", sessionRoute(chat, "/messages"), { text: "Uno" })).json()) as Frame;
  await waitFor(call, chat, posted.turnId, ["running"]);
  // The provider run starts after the turn is marked running: wait for it, so the cancel stops a live answer.
  for (let i = 0; i < 6000 && provider.runs < 1; i++) await sleep(5);
  expect(provider.runs).toBe(1);
  const refused = await call("POST", sessionRoute(table, `/turns/${posted.turnId}/cancel`));
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toBe(TABLE_ONLY);
  const cancelled = await call("POST", sessionRoute(chat, `/turns/${posted.turnId}/cancel`));
  expect(cancelled.status).toBe(200);
  expect((await waitFor(call, chat, posted.turnId, ["cancelled"])).status).toBe("cancelled");
  expect(provider.runs).toBe(1);
});

test("actions, files (POST and GET), undo and layout are refused on a conversation", async () => {
  const { call, cockpit, chat } = await setupWithTable([]);
  const refusals = [
    await call("POST", sessionRoute(chat, "/actions"), { actions: [{ type: "combat.notes", notes: "x" }] }),
    await call("POST", sessionRoute(chat, "/undo"), { groupId: "g" }),
    await call("POST", sessionRoute(chat, "/layout"), { items: [{ id: "x", x: 1, y: 1 }] }),
    await rawRequest(cockpit, "POST", sessionRoute(chat, "/files"), "abc", "image/png"),
    await rawRequest(cockpit, "GET", sessionRoute(chat, "/files/a.png")),
  ];
  for (const response of refusals) {
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe(CONVERSATION_ONLY);
  }
});

test("PATCH on a conversation is refused; PATCH on the table sets the model of the table and of its open conversations", async () => {
  const { call, table, chat } = await setupWithTable([]);
  const refused = await call("PATCH", sessionRoute(chat), { model: "opus" });
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toBe(CONVERSATION_ONLY);

  const patched = await call("PATCH", sessionRoute(table), { model: "opus" });
  expect(patched.status).toBe(200);
  expect((await patched.json()).model).toBe("claude-opus-5-5");
});

test("after a PATCH of the table, a turn in an existing conversation uses the new model", async () => {
  const { call, table, chat, provider } = await setupWithTable([{ type: "event", event: { type: "text", text: "ok" } }]);
  expect((await call("PATCH", sessionRoute(table), { model: "opus" })).status).toBe(200);
  const posted = (await (await call("POST", sessionRoute(chat, "/messages"), { text: "Ciao" })).json()) as Frame;
  await waitFor(call, chat, posted.turnId, ["done"]);
  expect(provider.received.at(-1)!.model).toBe("claude-opus-5-5");
});

test("DELETE on a conversation is refused; DELETE on a table waits while any of its conversations answers", async () => {
  const { call, table, chat, provider } = await setupWithTable([{ type: "block" }]);
  expect((await call("DELETE", sessionRoute(chat))).status).toBe(409);

  const posted = (await (await call("POST", sessionRoute(chat, "/messages"), { text: "Uno" })).json()) as Frame;
  await waitFor(call, chat, posted.turnId, ["running"]);
  const busy = await call("DELETE", sessionRoute(table));
  expect(busy.status).toBe(409);
  expect((await busy.json()).error).toBe("Sessione con turno in esecuzione");

  await call("POST", sessionRoute(chat, `/turns/${posted.turnId}/cancel`));
  provider.steps = [];
  expect((await call("DELETE", sessionRoute(table))).status).toBe(200);
});

test("agent/reset on a table clears the open conversations that are not answering, not the archived ones", async () => {
  const { call, table, chat, writer, provider } = await setupWithTable([
    { type: "event", event: { type: "session", id: "provider-1" } },
    { type: "event", event: { type: "text", text: "ok" } },
  ]);
  const first = await call("POST", sessionRoute(chat, "/messages"), { text: "Uno" });
  await waitFor(call, chat, ((await first.json()) as Frame).turnId, ["done"]);
  expect(((await (await call("GET", sessionRoute(chat))).json()) as Frame).providerSessionId).toBe("provider-1");

  const other = await writer().create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: table });
  await writer().setProviderSession(other.id, { providerSessionId: "provider-old" });
  await writer().patchChat(other.id, { archivedAt: new Date().toISOString() });

  const reset = await call("POST", sessionRoute(table, "/agent/reset"));
  expect(reset.status).toBe(200);
  expect(await reset.json()).toEqual({ ok: true, reset: true });
  expect(((await (await call("GET", sessionRoute(chat))).json()) as Frame).providerSessionId).toBeUndefined();
  expect(((await (await call("GET", sessionRoute(other.id))).json()) as Frame).providerSessionId).toBe("provider-old");
  expect(provider.runs).toBe(1);
});

test("GET of a conversation is the plain view; GET of a table carries its conversations", async () => {
  const { call, table, chat } = await setupWithTable([]);
  const plain = (await (await call("GET", sessionRoute(chat))).json()) as Frame;
  expect("chats" in plain).toBe(false);
  expect(plain.kind).toBe("chat");
  const view = (await (await call("GET", sessionRoute(table))).json()) as Frame;
  expect(view.chats.map((item: Frame) => item.id)).toEqual([chat]);
  expect(view.messages).toEqual([]);
});

test("runtime answers for the sessionId of a table", async () => {
  const { call, table } = await setupWithTable([]);
  const response = await call("GET", `/api/cockpit/runtime?sessionId=${table}`);
  expect(response.status).toBe(200);
  const runtime = (await response.json()) as Frame;
  expect(runtime.provider).toBe("claude");
  expect(typeof runtime.model).toBe("string");
});

// The harness-based API: a table answering by its own submit, which the routes cannot reach.
test("agent/reset answers reset:false when every open session is answering, and DELETE of a table answering on its own is refused", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await makeTurnHarness(provider);
  const resolve = createResolver({ archive: { docs: new Map() } as never, maps: () => [], tracks: new Map() });
  const api = cockpitApi({ store: h.store, turns: h.turns, bus: h.bus, live: h.live, resolve, provider: "claude", chats: h.chats });
  const call = (method: string, route: string) =>
    api(new Request(`http://localhost${route}`, { method })) as Promise<Response>;
  try {
    const table = h.session.id;
    const chat = await h.firstConversation(table);
    const running = await h.turns.submit(table, "Il tavolo risponde");
    const busy = await h.turns.submit(chat, "La conversazione risponde");
    await waitFor(call, table, running.turnId, ["running"]);
    await waitFor(call, chat, busy.turnId, ["running"]);

    expect(await (await call("POST", sessionRoute(table, "/agent/reset"))).json()).toEqual({ ok: true, reset: false });
    expect((await call("DELETE", sessionRoute(table))).status).toBe(409);
    await h.turns.stopConversation(table);
    await h.turns.stopConversation(chat);
  } finally {
    await h.close();
  }
});

// The helper below keeps the setup of each test to one line.
async function setupWithTable(steps: FakeStep[]) {
  const made = await setup(steps);
  const { table, chat } = await openTable(made.call);
  return { ...made, table, chat };
}

/** A stored message of a master, written straight to the folder. */
const masterMessage = (id: string, text: string) => ({
  id,
  role: "dm" as const,
  text,
  at: new Date().toISOString(),
  turnId: "turn-test",
  status: "complete" as const,
});

test("POST /chats opens an empty conversation last in the strip; on a conversation it is refused with 409", async () => {
  const { call, table, chat } = await setupWithTable([]);
  const opened = await call("POST", sessionRoute(table, "/chats"));
  expect(opened.status).toBe(201);
  const view = (await opened.json()) as Frame;
  expect(view.messages).toEqual([]);
  const strip = (await (await call("GET", sessionRoute(table))).json()) as Frame;
  expect(strip.chats.map((item: Frame) => item.id)).toEqual([chat, view.id]);
  const refused = await call("POST", sessionRoute(chat, "/chats"));
  expect(refused.status).toBe(409);
  expect((await refused.json()).error).toBe(CONVERSATION_ONLY);
});

test("clear answers with the tabs and the new conversation in the same place", async () => {
  const { call, table, chat, writer } = await setupWithTable([]);
  await writer().appendMessage(chat, masterMessage("dm-1", "Domanda vecchia"));
  const response = await call("POST", sessionRoute(table, `/chats/${chat}/clear`));
  expect(response.status).toBe(200);
  const body = (await response.json()) as Frame;
  expect(body.chat.id).not.toBe(chat);
  expect(body.chat.messages).toEqual([]);
  expect(body.tabs).toEqual([body.chat.id]);
  const strip = (await (await call("GET", sessionRoute(table))).json()) as Frame;
  expect(strip.chats.map((item: Frame) => item.id)).toEqual([body.chat.id]);
});

test("clear and close take a stop that is not a boolean with 400", async () => {
  const { call, table, chat } = await setupWithTable([]);
  for (const action of ["clear", "close"]) {
    const response = await call("POST", sessionRoute(table, `/chats/${chat}/${action}`), { stop: "si" });
    expect(response.status).toBe(400);
  }
});

test("clear of a busy conversation is 409 chat-busy without stop, and 200 with stop", async () => {
  const { call, table, chat, provider } = await setupWithTable([{ type: "block" }]);
  const posted = (await (await call("POST", sessionRoute(chat, "/messages"), { text: "Uno" })).json()) as Frame;
  await waitFor(call, chat, posted.turnId, ["running"]);
  for (let i = 0; i < 6000 && provider.runs < 1; i++) await sleep(5);
  const busy = await call("POST", sessionRoute(table, `/chats/${chat}/clear`), {});
  expect(busy.status).toBe(409);
  expect((await busy.json()).code).toBe("chat-busy");
  const stopped = await call("POST", sessionRoute(table, `/chats/${chat}/clear`), { stop: true });
  expect(stopped.status).toBe(200);
  expect((await stopped.json()).chat.id).not.toBe(chat);
});

test("clear or close of a conversation of another table is 404", async () => {
  const { call, table, chat } = await setupWithTable([]);
  const { table: other, chat: otherChat } = await openTable(call);
  expect((await call("POST", sessionRoute(other, `/chats/${chat}/clear`))).status).toBe(404);
  expect((await call("POST", sessionRoute(other, `/chats/${chat}/close`))).status).toBe(404);
  expect((await call("POST", sessionRoute(table, `/chats/${otherChat}/close`))).status).toBe(404);
  expect((await call("POST", sessionRoute(table, `/chats/${otherChat}/clear`))).status).toBe(404);
});

test("close of the last tab answers with the new conversation; close of another tab only with the tabs", async () => {
  const { call, table, chat, writer } = await setupWithTable([]);
  await writer().appendMessage(chat, masterMessage("dm-1", "Ultima"));
  const last = (await (await call("POST", sessionRoute(table, `/chats/${chat}/close`), {})).json()) as Frame;
  expect(last.chat.messages).toEqual([]);
  expect(last.tabs).toEqual([last.chat.id]);

  const second = (await (await call("POST", sessionRoute(table, "/chats"))).json()) as Frame;
  const other = (await (await call("POST", sessionRoute(table, `/chats/${last.chat.id}/close`), {})).json()) as Frame;
  expect(other.chat).toBeUndefined();
  expect(other.tabs).toEqual([second.id]);
});

test("past lists the archived conversations of the table, reads one, reopens it and deletes it when closed", async () => {
  const { call, table, chat, writer } = await setupWithTable([]);
  await writer().appendMessage(chat, masterMessage("dm-1", "Da riaprire"));
  await call("POST", sessionRoute(table, `/chats/${chat}/close`), {});
  const list = (await (await call("GET", sessionRoute(table, "/chats/past"))).json()) as Frame;
  expect(list.chats.map((item: Frame) => [item.id, item.kind, item.title, item.messageCount])).toEqual([
    [chat, "chat", "Da riaprire", 1],
  ]);
  const read = await call("GET", sessionRoute(table, `/chats/past/${chat}`));
  expect(read.status).toBe(200);
  expect(((await read.json()) as Frame).messages.length).toBe(1);

  const reopened = await call("POST", sessionRoute(table, `/chats/past/${chat}/reopen`));
  expect(reopened.status).toBe(200);
  expect(((await reopened.json()) as Frame).chat.id).toBe(chat);
  expect(((await (await call("GET", sessionRoute(table, "/chats/past"))).json()) as Frame).chats).toEqual([]);

  expect((await call("DELETE", sessionRoute(table, `/chats/past/${chat}`))).status).toBe(409);
  await call("POST", sessionRoute(table, `/chats/${chat}/close`), {});
  const deleted = await call("DELETE", sessionRoute(table, `/chats/past/${chat}`));
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({ ok: true });
});

test("a past conversation of another table is 404 for read, reopen and delete", async () => {
  const { call, chat, writer } = await setupWithTable([]);
  const { table: other } = await openTable(call);
  await writer().appendMessage(chat, masterMessage("dm-1", "Mia"));
  await call("POST", sessionRoute(other, `/chats/past/${chat}/reopen`));
  await writer().patchChat(chat, { archivedAt: new Date().toISOString() });
  expect((await call("GET", sessionRoute(other, `/chats/past/${chat}`))).status).toBe(404);
  expect((await call("POST", sessionRoute(other, `/chats/past/${chat}/reopen`))).status).toBe(404);
  expect((await call("DELETE", sessionRoute(other, `/chats/past/${chat}`))).status).toBe(404);
});

test("reopen of a combat conversation and delete of an open one are refused with 409", async () => {
  const { call, table, chat, writer } = await setupWithTable([]);
  await call("POST", sessionRoute(table, "/actions"), { actions: [{ type: "combat.start", title: "Scontro", participants: [] }] });
  const { threadId } = (await (await call("POST", sessionRoute(table, "/combat/thread"))).json()) as Frame;
  await writer().appendMessage(threadId, masterMessage("dm-c", "Nello scontro"));
  await writer().patchChat(threadId, { archivedAt: new Date().toISOString() });
  const reopen = await call("POST", sessionRoute(table, `/chats/past/${threadId}/reopen`));
  expect(reopen.status).toBe(409);
  expect((await reopen.json()).error).toBe("La chat di uno scontro si può solo leggere");
  expect((await call("DELETE", sessionRoute(table, `/chats/past/${chat}`))).status).toBe(409);
});

test("POST /combat/thread/clear is 409 without an active fight and gives a new thread of the same fight", async () => {
  const { call, table, writer } = await setupWithTable([]);
  expect((await call("POST", sessionRoute(table, "/combat/thread/clear"), {})).status).toBe(409);

  await call("POST", sessionRoute(table, "/actions"), { actions: [{ type: "combat.start", title: "Scontro", participants: [] }] });
  const { threadId } = (await (await call("POST", sessionRoute(table, "/combat/thread"))).json()) as Frame;
  await writer().appendMessage(threadId, masterMessage("dm-c", "Nello scontro"));
  const cleared = await call("POST", sessionRoute(table, "/combat/thread/clear"), { stop: false });
  expect(cleared.status).toBe(200);
  const { threadId: fresh } = (await cleared.json()) as Frame;
  expect(fresh).not.toBe(threadId);
  expect((await call("POST", sessionRoute(table, "/combat/thread/clear"), { stop: "no" })).status).toBe(400);
});

// ── Changes of a conversation survive its clear, close and delete (through the routes) ──

/** The cockpit API over a harness: a conversation answers through the real board tools. */
async function answering() {
  const provider = new FakeProvider([]);
  const h = await makeTurnHarness(provider);
  const resolve = createResolver({ archive: { docs: new Map() } as never, maps: () => [], tracks: new Map() });
  const api = cockpitApi({ store: h.store, turns: h.turns, bus: h.bus, live: h.live, resolve, provider: "claude", chats: h.chats });
  const call: Call = (method, route, body) =>
    api(
      new Request(`http://localhost${route}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    ) as Promise<Response>;
  return { h, provider, call, table: h.session.id };
}

const placeCard = (text: string): FakeStep => ({
  type: "callTool",
  name: "board_place",
  arguments: { cards: [{ kind: "note", text, reason: "ora" }] },
});

/** One master message in a conversation; the answer makes the card. Returns the master message id. */
async function answerWithCard(
  ctx: Awaited<ReturnType<typeof answering>>,
  chat: string,
  card: string,
): Promise<string> {
  ctx.provider.steps = [placeCard(card), { type: "event", event: { type: "text", text: "fatto" } }];
  const posted = (await (await ctx.call("POST", sessionRoute(chat, "/messages"), { text: `Metti ${card}` })).json()) as Frame;
  await waitFor(ctx.call, chat, posted.turnId, ["done"]);
  return posted.messageId as string;
}

const boardOf = async (ctx: Awaited<ReturnType<typeof answering>>) =>
  ((await (await ctx.call("GET", sessionRoute(ctx.table))).json()) as Frame).state.board;

const historyOf = async (ctx: Awaited<ReturnType<typeof answering>>) =>
  ((await (await ctx.call("GET", sessionRoute(ctx.table))).json()) as Frame).history as Frame[];

const undo = (ctx: Awaited<ReturnType<typeof answering>>, groupId: string) =>
  ctx.call("POST", sessionRoute(ctx.table, "/undo"), { groupId });

/** Runs the scenario of a conversation that made a change, then the given way to leave it. */
async function leaveAfterChange(way: "clear" | "close" | "delete") {
  const ctx = await answering();
  try {
    const chat = await ctx.h.firstConversation(ctx.table);
    const before = await boardOf(ctx);
    await answerWithCard(ctx, chat, "Carta di A");
    const group = (await historyOf(ctx)).find((g) => g.chatId === chat);
    expect(group).toBeDefined();
    expect(JSON.stringify(await boardOf(ctx))).toContain("Carta di A");

    if (way === "clear") expect((await ctx.call("POST", sessionRoute(ctx.table, `/chats/${chat}/clear`), {})).status).toBe(200);
    if (way === "close") expect((await ctx.call("POST", sessionRoute(ctx.table, `/chats/${chat}/close`), {})).status).toBe(200);
    if (way === "delete") {
      expect((await ctx.call("POST", sessionRoute(ctx.table, `/chats/${chat}/close`), {})).status).toBe(200);
      expect((await ctx.call("DELETE", sessionRoute(ctx.table, `/chats/past/${chat}`))).status).toBe(200);
    }

    expect(JSON.stringify(await boardOf(ctx))).toContain("Carta di A");
    expect((await historyOf(ctx)).find((g) => g.id === group!.id)?.chatId).toBe(chat);

    expect((await undo(ctx, group!.id)).status).toBe(200);
    expect(await boardOf(ctx)).toEqual(before);
  } finally {
    await ctx.h.close();
  }
}

test("after its conversation is cleared, the card stays, its group keeps the conversation, and undo gives the board from before", async () => {
  await leaveAfterChange("clear");
});

test("after its conversation is closed, the card stays, and undo gives the board from before", async () => {
  await leaveAfterChange("close");
});

test("after its conversation is closed and deleted for good, the card stays, and undo gives the board from before", async () => {
  await leaveAfterChange("delete");
});

test("two conversations change the board: A is closed, then undo goes back last change first", async () => {
  const ctx = await answering();
  try {
    const a = await ctx.h.firstConversation(ctx.table);
    const before = await boardOf(ctx);
    await answerWithCard(ctx, a, "Carta di A");
    const afterA = await boardOf(ctx);
    const opened = (await (await ctx.call("POST", sessionRoute(ctx.table, "/chats"))).json()) as Frame;
    const b = opened.id as string;
    await answerWithCard(ctx, b, "Carta di B");
    expect((await ctx.call("POST", sessionRoute(ctx.table, `/chats/${a}/close`), {})).status).toBe(200);

    const groups = await historyOf(ctx);
    const groupB = groups.find((g) => g.chatId === b)!;
    const groupA = groups.find((g) => g.chatId === a)!;
    // The history is oldest first: the last group is the latest change.
    expect(groups.at(-1)!.id).toBe(groupB.id);

    expect((await undo(ctx, groupB.id)).status).toBe(200);
    expect(await boardOf(ctx)).toEqual(afterA);
    expect((await undo(ctx, groupA.id)).status).toBe(200);
    expect(await boardOf(ctx)).toEqual(before);
  } finally {
    await ctx.h.close();
  }
});

test("a log entry with evidence in a conversation can be read, corrected and removed after clear and after delete", async () => {
  const ctx = await answering();
  try {
    const a = await ctx.h.firstConversation(ctx.table);
    const dmId = await answerWithCard(ctx, a, "Carta di A");
    const addEntry = async (title: string) => {
      const response = await ctx.call("POST", sessionRoute(ctx.table, "/actions"), {
        actions: [{ type: "ledger.add", entry: { kind: "fact", title, text: "Testo", evidence: [dmId] } }],
      });
      expect(response.status).toBe(200);
    };
    const entryOf = async (title: string) =>
      ((await (await ctx.call("GET", sessionRoute(ctx.table))).json()) as Frame).state.ledger.find(
        (e: Frame) => e.title === title,
      ) as Frame;
    const correctAndRemove = async (title: string) => {
      const entry = await entryOf(title);
      expect(entry).toBeDefined();
      const corrected = await ctx.call("POST", sessionRoute(ctx.table, "/actions"), {
        actions: [{ type: "ledger.update", id: entry.id, patch: { text: "Corretto" } }],
      });
      expect(corrected.status).toBe(200);
      expect((await entryOf(title)).text).toBe("Corretto");
      const removed = await ctx.call("POST", sessionRoute(ctx.table, "/actions"), {
        actions: [{ type: "ledger.remove", id: entry.id }],
      });
      expect(removed.status).toBe(200);
      expect(await entryOf(title)).toBeUndefined();
    };

    await addEntry("Dopo la chiusura");
    await addEntry("Dopo l'eliminazione");
    // Clear archives A; A is then deleted for good (it was already archived, so no close).
    expect((await ctx.call("POST", sessionRoute(ctx.table, `/chats/${a}/clear`), {})).status).toBe(200);
    await correctAndRemove("Dopo la chiusura");
    expect((await ctx.call("DELETE", sessionRoute(ctx.table, `/chats/past/${a}`))).status).toBe(200);
    await correctAndRemove("Dopo l'eliminazione");
  } finally {
    await ctx.h.close();
  }
});
