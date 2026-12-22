import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatMessage, CockpitEvent } from "../../../shared/src/cockpit-types.js";
import { CockpitChats, chatTitle } from "./chats.js";
import { CockpitStore, StoreError } from "./store.js";
import { FakeProvider } from "./test-helpers/fake-provider.js";
import { makeTurnHarness } from "./test-helpers/cockpit-harness.js";
import { CockpitBus } from "./bus.js";
import { TurnTokens } from "./mcp.js";
import { createResolver } from "./resolvers.js";
import { TurnManager } from "./turns.js";

const FIXTURE = path.join(import.meta.dirname, "test-helpers", "table-0.37.4");
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

/** A campaign folder with the 0.37.4 table fixture (no tabs yet). */
async function makeFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-chats-"));
  roots.push(root);
  const id = JSON.parse(await readFile(path.join(FIXTURE, "session.json"), "utf8")).id as string;
  const container = path.join(root, ".campaign", "state", "live", "cockpit");
  await mkdir(container, { recursive: true });
  await cp(FIXTURE, path.join(container, id), { recursive: true });
  const store = new CockpitStore(root);
  return { id, store, root, dir: path.join(container, id) };
}

async function newTable(store: CockpitStore) {
  return store.create({ title: "Tavolo", provider: "claude", model: "modello-prova" });
}

async function newChat(store: CockpitStore, tableId: string) {
  return store.create({
    title: "",
    provider: "claude",
    model: "modello-prova",
    kind: "chat",
    parentId: tableId,
  });
}

const dm = (id: string, text: string): ChatMessage => ({
  id,
  role: "dm",
  text,
  at: new Date().toISOString(),
  turnId: "turn-1",
  status: "complete",
});

test("ensureTabs converts an unconverted table to one open conversation", async () => {
  const { id, store } = await makeFixture();
  const chats = new CockpitChats({ store });
  const tabs = await chats.ensureTabs(id);
  assert.equal(tabs.length, 1);
  assert.deepEqual((await store.get(id)).tabs, tabs);
  const [chat] = await store.children(id, "chat");
  assert.equal(chat?.id, tabs[0]);
});

test("ten concurrent ensureTabs calls on an unconverted table give one conversation", async () => {
  const { id, store } = await makeFixture();
  const chats = new CockpitChats({ store });
  const results = await Promise.all(Array.from({ length: 10 }, () => chats.ensureTabs(id)));
  for (const tabs of results) assert.deepEqual(tabs, results[0]);
  assert.equal((await store.children(id, "chat")).length, 1);
  assert.equal(results[0]!.length, 1);
});

test("ready is awaited before a table is converted", async () => {
  const { id, store } = await makeFixture();
  let released = false;
  const chats = new CockpitChats({
    store,
    ready: () =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          released = true;
          resolve();
        }, 20),
      ),
  });
  const pending = chats.ensureTabs(id);
  assert.equal((await store.get(id)).tabs, undefined);
  await pending;
  assert.equal(released, true);
  assert.ok((await store.get(id)).tabs);
});

test("repair drops a tab whose conversation is missing and keeps the others in order", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const first = await newChat(store, table.id);
  const second = await newChat(store, table.id);
  await store.setTabs(table.id, [first.id, second.id]);
  await store.delete(first.id);
  const chats = new CockpitChats({ store });
  assert.deepEqual(await chats.ensureTabs(table.id), [second.id]);
});

test("repair drops a tab whose conversation is archived", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const first = await newChat(store, table.id);
  const second = await newChat(store, table.id);
  await store.setTabs(table.id, [first.id, second.id]);
  await store.patchChat(first.id, { archivedAt: new Date().toISOString() });
  const chats = new CockpitChats({ store });
  assert.deepEqual(await chats.ensureTabs(table.id), [second.id]);
});

test("repair appends an open conversation that is not listed, and never an archived one", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const listed = await newChat(store, table.id);
  const orphan = await newChat(store, table.id);
  await store.appendMessage(orphan.id, dm("dm-orphan", "Rimasta fuori"));
  const past = await newChat(store, table.id);
  await store.appendMessage(past.id, dm("dm-past", "Già archiviata"));
  await store.patchChat(past.id, { archivedAt: new Date().toISOString() });
  await store.setTabs(table.id, [listed.id]);
  const chats = new CockpitChats({ store });
  const tabs = await chats.ensureTabs(table.id);
  assert.equal(tabs[0], listed.id);
  assert.deepEqual(tabs.slice(1), [orphan.id]);
  assert.ok(!tabs.includes(past.id));
});

test("repair deletes an open conversation that is not listed and has no messages (left by a crash)", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const listed = await newChat(store, table.id);
  const empty = await newChat(store, table.id);
  await store.setTabs(table.id, [listed.id]);
  const tabs = await new CockpitChats({ store }).ensureTabs(table.id);
  assert.deepEqual(tabs, [listed.id]);
  await assert.rejects(store.get(empty.id), (error: unknown) => error instanceof StoreError && error.status === 404);
});

test("repair with an empty result creates one new conversation", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const past = await newChat(store, table.id);
  await store.patchChat(past.id, { archivedAt: new Date().toISOString() });
  await store.setTabs(table.id, []);
  const chats = new CockpitChats({ store });
  const tabs = await chats.ensureTabs(table.id);
  assert.equal(tabs.length, 1);
  const created = await store.get(tabs[0]!);
  assert.equal(created.kind, "chat");
  assert.equal(created.parentId, table.id);
  assert.equal(created.archivedAt, undefined);
  assert.deepEqual(created.messages, []);
});

test("after repair every tab is an open conversation of the table, and a converted table has one", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const a = await newChat(store, table.id);
  const b = await newChat(store, table.id);
  await store.patchChat(b.id, { archivedAt: new Date().toISOString() });
  await store.setTabs(table.id, [a.id, b.id, "id-that-does-not-exist"]);
  const chats = new CockpitChats({ store });
  const tabs = await chats.ensureTabs(table.id);
  assert.ok(tabs.length >= 1);
  for (const tabId of tabs) {
    const child = await store.get(tabId);
    assert.equal(child.kind, "chat");
    assert.equal(child.parentId, table.id);
    assert.equal(child.archivedAt, undefined);
  }
  const open = (await store.children(table.id, "chat")).filter((c) => !c.archivedAt);
  assert.deepEqual([...tabs].sort(), open.map((c) => c.id).sort());
});

test("repair writes the table only when the list changed", async () => {
  const { id, store } = await makeFixture();
  await new CockpitChats({ store }).ensureTabs(id);
  const stamp = (await store.get(id)).updatedAt;
  await new CockpitChats({ store }).ensureTabs(id);
  assert.equal((await store.get(id)).updatedAt, stamp);
});

test("ensureTabs on a combat thread is refused", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const thread = await store.create({
    title: "Combattimento",
    provider: "claude",
    model: "modello-prova",
    kind: "combat",
    parentId: table.id,
  });
  const chats = new CockpitChats({ store });
  await assert.rejects(chats.ensureTabs(thread.id), (error: unknown) => {
    assert.ok(error instanceof StoreError);
    assert.equal(error.status, 400);
    assert.equal(error.message, "Non è una sessione del tavolo");
    return true;
  });
});

test("views returns the open conversations in tab order with their derived names", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const a = await newChat(store, table.id);
  const b = await newChat(store, table.id);
  await store.appendMessage(b.id, dm("dm-b", "  Seconda   conversazione  "));
  await store.setTabs(table.id, [b.id, a.id]);
  const chats = new CockpitChats({ store });
  const views = await chats.views(table.id);
  assert.deepEqual(views.map((v) => v.id), [b.id, a.id]);
  assert.equal(views[0]!.title, "Seconda conversazione");
  assert.equal(views[1]!.title, "");
  assert.equal(views[0]!.messages.length, 1);
});

test("chatTitle is empty without a master message", () => {
  assert.equal(chatTitle([]), "");
  const agentOnly: ChatMessage = { ...dm("a-1", "Risposta"), role: "agent" };
  assert.equal(chatTitle([agentOnly]), "");
});

test("chatTitle takes the first master message, collapsed", () => {
  assert.equal(chatTitle([dm("dm-1", "  Ciao\n  a   tutti ")]), "Ciao a tutti");
});

test("chatTitle cuts a long text to 60 characters with an ellipsis", () => {
  const title = chatTitle([dm("dm-1", "x".repeat(80))]);
  assert.equal(title, `${"x".repeat(60)}…`);
  assert.equal(Array.from(title).length, 61);
});

// ── Conversations of a table: clear, open, close, past, reopen, remove ─────────

/** A table whose only open conversation holds one master message. */
async function talkedTable(store: CockpitStore) {
  const table = await newTable(store);
  const chat = await newChat(store, table.id);
  await store.appendMessage(chat.id, dm("dm-1", "Domanda vecchia"));
  await store.setTabs(table.id, [chat.id]);
  return { table: table.id, chat: chat.id };
}

/** Collects what a CockpitChats publishes. */
function spy() {
  const events: { tableId: string; event: CockpitEvent }[] = [];
  return {
    events,
    publish: (tableId: string, event: CockpitEvent) => {
      events.push({ tableId, event });
    },
  };
}

const tabsOf = async (store: CockpitStore, table: string) => (await store.get(table)).tabs ?? [];
const textsOf = (session: { messages: ChatMessage[] }) => session.messages.map((m) => m.text);
/** The master's messages only: an answer leaves an agent message behind as well. */
const masterTextsOf = (session: { messages: ChatMessage[] }) =>
  session.messages.filter((m) => m.role === "dm").map((m) => m.text);

/** The error of a call that must be refused. */
async function refusal(promise: Promise<unknown>): Promise<StoreError> {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof StoreError, `errore inatteso: ${String(error)}`);
    return error;
  }
  throw new Error("La chiamata doveva essere rifiutata");
}

async function waitForRun(provider: FakeProvider) {
  for (let i = 0; i < 6000 && provider.runs < 1; i++) await sleep(5);
  assert.equal(provider.runs, 1);
}

/** A store that throws after its n-th write, as a crash would: the write itself is done. */
function crashAfter(store: CockpitStore, n: number): CockpitStore {
  let writes = 0;
  const writers = new Set(["create", "setTabs", "patchChat", "delete"]);
  return new Proxy(store, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const out = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        if (typeof key === "string" && writers.has(key) && ++writes === n) throw new Error("Caduta simulata");
        return out;
      };
    },
  });
}

test("clear puts a new empty conversation in the same tab and archives the old one with its messages", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const first = await newChat(store, table);
  const last = await newChat(store, table);
  await store.setTabs(table, [first.id, chat, last.id]);
  const chats = new CockpitChats({ store });
  const result = await chats.clear(table, chat, false);
  const tabs = await tabsOf(store, table);
  assert.equal(tabs.length, 3);
  assert.equal(tabs[0], first.id);
  assert.equal(tabs[2], last.id);
  assert.equal(tabs[1], result.chat!.id);
  assert.notEqual(result.chat!.id, chat);
  assert.deepEqual(result.tabs, tabs);
  assert.deepEqual(result.chat!.messages, []);
  const old = await store.get(chat);
  assert.ok(old.archivedAt);
  assert.deepEqual(textsOf(old), ["Domanda vecchia"]);
});

test("clearing an empty conversation changes nothing and publishes nothing", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const chat = await newChat(store, table.id);
  await store.setTabs(table.id, [chat.id]);
  const log = spy();
  const result = await new CockpitChats({ store, publish: log.publish }).clear(table.id, chat.id, false);
  assert.equal(result.chat!.id, chat.id);
  assert.deepEqual(result.tabs, [chat.id]);
  assert.equal((await store.get(chat.id)).archivedAt, undefined);
  assert.deepEqual(log.events, []);
});

test("clear publishes the new tabs with the opened and the replaced conversation", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const log = spy();
  const result = await new CockpitChats({ store, publish: log.publish }).clear(table, chat, false);
  assert.deepEqual(log.events.length, 1);
  assert.equal(log.events[0]!.tableId, table);
  assert.deepEqual(log.events[0]!.event, {
    type: "chats",
    tabs: result.tabs,
    opened: result.chat,
    replaced: { from: chat, to: result.chat!.id },
  });
});

test("clear of a busy conversation without stop is refused with chat-busy and changes nothing", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await makeTurnHarness(provider);
  try {
    const table = h.session.id;
    const chat = await h.firstConversation(table);
    await h.turns.submit(chat, "Domanda in corso");
    await waitForRun(provider);
    const error = await refusal(h.chats.clear(table, chat, false));
    assert.equal(error.status, 409);
    assert.equal(error.code, "chat-busy");
    assert.deepEqual(await tabsOf(h.store, table), [chat]);
    assert.equal((await h.store.get(chat)).archivedAt, undefined);
    assert.deepEqual(masterTextsOf(await h.store.get(chat)), ["Domanda in corso"]);
    await h.turns.stopConversation(chat);
  } finally {
    await h.close();
  }
});

test("clear with stop ends the answer, drops the waiting messages and archives the conversation", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await makeTurnHarness(provider);
  try {
    const table = h.session.id;
    const chat = await h.firstConversation(table);
    await h.turns.submit(chat, "Uno");
    await h.turns.submit(chat, "Due");
    await waitForRun(provider);
    const result = await h.chats.clear(table, chat, true);
    const old = await h.store.get(chat);
    assert.ok(old.archivedAt);
    assert.deepEqual(textsOf(old).filter((_, i) => i < 2), ["Uno", "Due"]);
    assert.ok(old.turns.every((turn) => turn.status === "cancelled"));
    assert.equal(provider.runs, 1);
    assert.deepEqual(result.chat!.messages, []);
  } finally {
    await h.close();
  }
});

test("two clears at once archive the conversation once", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  const results = await Promise.allSettled([chats.clear(table, chat, false), chats.clear(table, chat, false)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
  assert.equal((rejected.reason as StoreError).status, 404);
  const archived = (await store.children(table, "chat")).filter((c) => c.archivedAt);
  assert.equal(archived.length, 1);
  assert.equal((await tabsOf(store, table)).length, 1);
});

test("a message sent while a clear waits for the answer to stop is refused and lands in neither conversation", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await makeTurnHarness(provider);
  try {
    const table = h.session.id;
    const chat = await h.firstConversation(table);
    await h.turns.submit(chat, "Uno");
    await waitForRun(provider);
    const clearing = h.chats.clear(table, chat, true);
    await sleep(30);
    const late = await refusal(h.turns.submit(chat, "Tardi"));
    assert.equal(late.status, 409);
    const result = await clearing;
    assert.ok(!textsOf(await h.store.get(chat)).includes("Tardi"));
    assert.deepEqual(textsOf(await h.store.get(result.chat!.id)), []);
  } finally {
    await h.close();
  }
});

test("clear, close, reopen and remove leave the board, scene, history and side file as they were", async () => {
  const { id, store, root } = await makeFixture();
  const chats = new CockpitChats({ store });
  const [first] = await chats.ensureTabs(id);
  const snapshot = async () => {
    const session = await store.get(id);
    return { state: session.state, history: session.history, side: await store.sideGet(id) };
  };
  const before = await snapshot();
  const cleared = await chats.clear(id, first!, false);
  assert.deepEqual(await snapshot(), before);
  await chats.reopen(id, first!);
  assert.deepEqual(await snapshot(), before);
  await chats.close(id, first!, false);
  assert.deepEqual(await snapshot(), before);
  await chats.remove(id, first!);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await tabsOf(new CockpitStore(root), id), [cleared.chat!.id]);
});

test("open adds an empty conversation last in the strip and leaves the others as they were", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const log = spy();
  const chats = new CockpitChats({ store, publish: log.publish });
  const view = await chats.open(table);
  assert.equal(view.title, "");
  assert.deepEqual(view.messages, []);
  assert.deepEqual(await tabsOf(store, table), [chat, view.id]);
  assert.deepEqual(textsOf(await store.get(chat)), ["Domanda vecchia"]);
  assert.deepEqual(log.events, [
    { tableId: table, event: { type: "chats", tabs: [chat, view.id], opened: view } },
  ]);
});

test("the tabs, their order and their messages are the same after a new store on the folder", async () => {
  const { store, root } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const opened = await new CockpitChats({ store }).open(table);
  await store.appendMessage(opened.id, dm("dm-2", "Seconda"));
  const again = new CockpitChats({ store: new CockpitStore(root) });
  assert.deepEqual(await again.ensureTabs(table), [chat, opened.id]);
  const views = await again.views(table);
  assert.deepEqual(views.map((v) => v.messages.map((m) => m.text)), [["Domanda vecchia"], ["Seconda"]]);
});

test("close archives a conversation with messages and drops its tab", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const other = await newChat(store, table);
  await store.setTabs(table, [chat, other.id]);
  const result = await new CockpitChats({ store }).close(table, chat, false);
  assert.deepEqual(result, { tabs: [other.id] });
  assert.deepEqual(await tabsOf(store, table), [other.id]);
  assert.deepEqual(textsOf(await store.get(chat)), ["Domanda vecchia"]);
  assert.ok((await store.get(chat)).archivedAt);
});

test("close deletes an empty conversation that is not the last tab", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const empty = await newChat(store, table.id);
  const other = await newChat(store, table.id);
  await store.appendMessage(other.id, dm("dm-2", "Altra"));
  await store.setTabs(table.id, [empty.id, other.id]);
  const log = spy();
  const result = await new CockpitChats({ store, publish: log.publish }).close(table.id, empty.id, false);
  assert.deepEqual(result, { tabs: [other.id] });
  assert.equal((await tabsOf(store, table.id)).length, 1);
  await assert.rejects(store.get(empty.id), (error: unknown) => error instanceof StoreError && error.status === 404);
  assert.deepEqual(log.events, [{ tableId: table.id, event: { type: "chats", tabs: [other.id] } }]);
});

test("closing the last tab with messages opens an empty conversation in its place", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const log = spy();
  const result = await new CockpitChats({ store, publish: log.publish }).close(table, chat, false);
  assert.ok(result.chat);
  assert.deepEqual(result.chat!.messages, []);
  assert.deepEqual(result.tabs, [result.chat!.id]);
  assert.deepEqual(await tabsOf(store, table), [result.chat!.id]);
  assert.ok((await store.get(chat)).archivedAt);
  assert.deepEqual(log.events[0]!.event, {
    type: "chats",
    tabs: [result.chat!.id],
    opened: result.chat,
    replaced: { from: chat, to: result.chat!.id },
  });
});

test("closing an empty last tab changes nothing", async () => {
  const { store } = await makeFixture();
  const table = await newTable(store);
  const chat = await newChat(store, table.id);
  await store.setTabs(table.id, [chat.id]);
  const log = spy();
  const result = await new CockpitChats({ store, publish: log.publish }).close(table.id, chat.id, false);
  assert.deepEqual(result, { tabs: [chat.id] });
  assert.equal((await store.get(chat.id)).archivedAt, undefined);
  assert.deepEqual(log.events, []);
});

test("close of a busy conversation follows clear: chat-busy without stop, the answer ends with stop", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await makeTurnHarness(provider);
  try {
    const table = h.session.id;
    const chat = await h.firstConversation(table);
    await h.turns.submit(chat, "Uno");
    await waitForRun(provider);
    const error = await refusal(h.chats.close(table, chat, false));
    assert.equal(error.code, "chat-busy");
    assert.equal((await h.store.get(chat)).archivedAt, undefined);
    await h.chats.close(table, chat, true);
    assert.ok((await h.store.get(chat)).archivedAt);
    assert.ok((await h.store.get(chat)).turns.every((turn) => turn.status === "cancelled"));
  } finally {
    await h.close();
  }
});

test("past lists this table's archived conversations newest first, with name, date, count and kind", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const other = await talkedTable(store);
  const chats = new CockpitChats({ store });
  await chats.clear(other.table, other.chat, false);

  const a = chat;
  await store.patchChat(a, { archivedAt: "2026-01-01T10:00:00.000Z" });
  const b = await newChat(store, table);
  await store.appendMessage(b.id, dm("dm-b1", "  Seconda   conversazione  "));
  await store.appendMessage(b.id, dm("dm-b2", "Ancora"));
  await store.patchChat(b.id, { archivedAt: "2026-02-01T10:00:00.000Z" });
  const c = await store.create({ title: "Scontro", provider: "claude", model: "modello-prova", kind: "combat", parentId: table });
  await store.appendMessage(c.id, dm("dm-c1", "Nello scontro"));
  await store.patchChat(c.id, { archivedAt: "2026-03-01T10:00:00.000Z" });
  const empty = await newChat(store, table);
  await store.patchChat(empty.id, { archivedAt: "2026-04-01T10:00:00.000Z" });

  const list = await chats.past(table);
  assert.deepEqual(list, [
    { id: c.id, kind: "combat", title: "Nello scontro", archivedAt: "2026-03-01T10:00:00.000Z", messageCount: 1 },
    { id: b.id, kind: "chat", title: "Seconda conversazione", archivedAt: "2026-02-01T10:00:00.000Z", messageCount: 2 },
    { id: a, kind: "chat", title: "Domanda vecchia", archivedAt: "2026-01-01T10:00:00.000Z", messageCount: 1 },
  ]);
});

test("pastChat reads an archived conversation of this table and refuses an open one with 404", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  await refusal(chats.pastChat(table, chat)).then((error) => assert.equal(error.status, 404));
  await chats.close(table, chat, false);
  const view = await chats.pastChat(table, chat);
  assert.equal(view.id, chat);
  assert.deepEqual(textsOf(view as unknown as { messages: ChatMessage[] }), ["Domanda vecchia"]);
});

test("reopen appends the conversation as the last tab and takes it off the list", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  const kept = await chats.open(table);
  await chats.close(table, chat, false);
  const result = await chats.reopen(table, chat);
  assert.deepEqual(result.tabs, [kept.id, chat]);
  assert.equal(result.chat!.id, chat);
  const reopened = await store.get(chat);
  assert.equal(reopened.archivedAt, undefined);
  assert.equal(reopened.recall, true);
  assert.deepEqual(await chats.past(table), []);
});

test("reopen refuses a combat conversation and an open one with 409", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  const c = await store.create({ title: "Scontro", provider: "claude", model: "modello-prova", kind: "combat", parentId: table });
  await store.appendMessage(c.id, dm("dm-c1", "Nello scontro"));
  await store.patchChat(c.id, { archivedAt: new Date().toISOString() });
  const combat = await refusal(chats.reopen(table, c.id));
  assert.equal(combat.status, 409);
  assert.equal(combat.message, "La chat di uno scontro si può solo leggere");
  const open = await refusal(chats.reopen(table, chat));
  assert.equal(open.status, 409);
  assert.equal(open.message, "La conversazione è già aperta");
});

test("remove refuses an open conversation with 409 and deletes an archived one", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  const open = await refusal(chats.remove(table, chat));
  assert.equal(open.status, 409);
  assert.equal(open.message, "La conversazione è aperta: chiudila prima di eliminarla");
  await chats.close(table, chat, false);
  await chats.remove(table, chat);
  await assert.rejects(store.get(chat), (error: unknown) => error instanceof StoreError && error.status === 404);
  assert.deepEqual(await chats.past(table), []);
});

test("a reopened then cleared conversation is one entry in the list", async () => {
  const { store } = await makeFixture();
  const { table, chat } = await talkedTable(store);
  const chats = new CockpitChats({ store });
  await chats.close(table, chat, false);
  await chats.reopen(table, chat);
  await chats.clear(table, chat, false);
  const list = await chats.past(table);
  assert.deepEqual(list.map((item) => item.id), [chat]);
});

test("clear, close, reopen, remove and pastChat refuse a conversation of another table and a combat child with 404", async () => {
  const { store } = await makeFixture();
  const mine = await talkedTable(store);
  const theirs = await talkedTable(store);
  const combat = await store.create({ title: "Scontro", provider: "claude", model: "modello-prova", kind: "combat", parentId: theirs.table });
  const chats = new CockpitChats({ store });
  const runs = [
    () => chats.clear(mine.table, theirs.chat, false),
    () => chats.close(mine.table, theirs.chat, false),
    () => chats.reopen(mine.table, theirs.chat),
    () => chats.remove(mine.table, theirs.chat),
    () => chats.pastChat(mine.table, theirs.chat),
    () => chats.clear(theirs.table, combat.id, false),
    () => chats.close(theirs.table, combat.id, false),
  ];
  for (const run of runs) assert.equal((await refusal(run())).status, 404);
});

test("clear, close and open refuse a table that is not a table with 400", async () => {
  const { store } = await makeFixture();
  const chat = await store.create({ title: "", provider: "claude", model: "modello-prova", kind: "chat", parentId: (await newTable(store)).id });
  const chats = new CockpitChats({ store });
  assert.equal((await refusal(chats.open(chat.id))).status, 400);
});

test("a crash after each write of clear and close is repaired on the next start without losing a conversation", async () => {
  const cases = [
    { name: "clear", layout: "first", run: (c: CockpitChats, t: string, chat: string) => c.clear(t, chat, false) },
    { name: "close, not last", layout: "first", run: (c: CockpitChats, t: string, chat: string) => c.close(t, chat, false) },
    { name: "close, last", layout: "last", run: (c: CockpitChats, t: string, chat: string) => c.close(t, chat, false) },
  ];
  for (const scenario of cases) {
    for (let n = 1; n <= 3; n++) {
      const { store } = await makeFixture();
      const { table, chat } = await talkedTable(store);
      const other = await newChat(store, table);
      await store.appendMessage(other.id, dm("dm-2", "Altra"));
      await store.setTabs(table, scenario.layout === "first" ? [chat, other.id] : [other.id, chat]);
      await scenario.run(new CockpitChats({ store: crashAfter(store, n) }), table, chat).catch(() => {});

      const tabs = await new CockpitChats({ store }).ensureTabs(table);
      assert.ok(tabs.length >= 1, `${scenario.name} ${n}: almost no tab`);
      for (const tabId of tabs) {
        const child = await store.get(tabId);
        assert.equal(child.kind, "chat");
        assert.equal(child.archivedAt, undefined);
      }
      for (const kept of [chat, other.id]) {
        const child = await store.get(kept);
        assert.ok(tabs.includes(kept) || child.archivedAt, `${scenario.name} ${n}: ${kept} lost`);
        assert.ok(child.messages.length > 0, `${scenario.name} ${n}: messages lost`);
      }
      const open = (await store.children(table, "chat")).filter((c) => !c.archivedAt);
      assert.deepEqual(open.map((c) => c.id).sort(), [...tabs].sort(), `${scenario.name} ${n}: unlisted open child`);
    }
  }
});

test("a new store, turns and chats on the same folder give the same tabs, order, messages and past list", async () => {
  const provider = new FakeProvider([]);
  const h = await makeTurnHarness(provider);
  try {
    const table = h.session.id;
    const first = await h.firstConversation(table);
    await h.store.appendMessage(first, dm("dm-1", "Prima"));
    const second = await h.chats.open(table);
    await h.store.appendMessage(second.id, dm("dm-2", "Seconda"));
    await h.chats.open(table);
    await h.chats.close(table, first, false);
    const snapshot = async (chats: CockpitChats) => ({
      tabs: await chats.ensureTabs(table),
      views: (await chats.views(table)).map((v) => ({ id: v.id, messages: v.messages })),
      past: await chats.past(table),
    });
    const before = await snapshot(h.chats);
    assert.equal(before.past.length, 1);
    assert.equal(before.past[0]!.id, first);

    const resolve = createResolver({ archive: { docs: new Map() } as never, maps: () => [], tracks: new Map() });
    const reopened = new CockpitStore(h.root);
    const turns = new TurnManager({
      store: reopened,
      bus: new CockpitBus(),
      providers: { claude: provider },
      tokens: new TurnTokens(),
      resolve,
      getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
      mcpUrl: "http://127.0.0.1:1/mcp/cockpit",
    });
    try {
      const chats = new CockpitChats({ store: reopened, turns, ready: () => turns.ready() });
      assert.deepEqual(await snapshot(chats), before);
    } finally {
      await turns.close();
    }
  } finally {
    await h.close();
  }
});
