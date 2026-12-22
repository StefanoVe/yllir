import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CockpitSession } from "../../../shared/src/cockpit-types.js";
import { convertTable } from "./chats-convert.js";
import { CockpitStore } from "./store.js";

const FIXTURE = path.join(import.meta.dirname, "test-helpers", "table-0.37.4");

let roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

/** A campaign folder holding the 0.37.4 table fixture (12 messages, 6 turns, no tabs). */
async function makeFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "chats-convert-"));
  roots.push(root);
  const id = JSON.parse(await readFile(path.join(FIXTURE, "session.json"), "utf8")).id as string;
  const container = path.join(root, ".campaign", "state", "live", "cockpit");
  await mkdir(container, { recursive: true });
  await cp(FIXTURE, path.join(container, id), { recursive: true });
  return { root, id, dir: path.join(container, id), store: new CockpitStore(root) };
}

const raw = (dir: string, name = "session.json") => readFile(path.join(dir, name));

/** A store whose write methods throw once, right after the N-th write has been saved. */
function crashAfter(store: CockpitStore, n: number): CockpitStore {
  const writes = new Set(["create", "patchChat", "importChat", "releaseChat"]);
  let count = 0;
  return new Proxy(store, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      if (!writes.has(String(prop))) return value.bind(target);
      return async (...args: unknown[]) => {
        const result = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        count += 1;
        if (count === n) throw new Error(`crash after write ${n}`);
        return result;
      };
    },
  }) as CockpitStore;
}

test("conversion moves messages, turns, model and providerSessionId to one conversation", async () => {
  const { id, store } = await makeFixture();
  const before = await store.get(id);
  await convertTable(store, id);

  const table = await store.get(id);
  assert.deepEqual(table.messages, []);
  assert.deepEqual(table.turns, []);
  assert.equal(table.providerSessionId, undefined);
  assert.equal(table.model, "modello-prova");
  assert.equal(table.tabs?.length, 1);

  const [chat] = await store.children(id, "chat");
  assert.ok(chat);
  assert.deepEqual(table.tabs, [chat.id]);
  assert.equal(chat.kind, "chat");
  assert.equal(chat.parentId, id);
  assert.equal(chat.migratedFrom, id);
  assert.equal(chat.model, "modello-prova");
  assert.equal(chat.provider, "claude");
  assert.equal(chat.providerSessionId, "provider-old-1");
  assert.equal(chat.turns.length, 6);
  assert.deepEqual(
    chat.messages.map((m) => m.id),
    before.messages.map((m) => m.id),
  );
  assert.deepEqual(chat.messages, before.messages);
});

test("conversion keeps the board and the history of the table unchanged", async () => {
  const { id, store } = await makeFixture();
  const before = await store.get(id);
  await convertTable(store, id);
  const after = await store.get(id);
  assert.deepEqual(after.state, before.state);
  assert.deepEqual(after.history, before.history);
});

test("conversion keeps the exact bytes of the table in session.pre-tabs.json", async () => {
  const { id, store, dir } = await makeFixture();
  const original = await raw(dir);
  await convertTable(store, id);
  assert.deepEqual(await raw(dir, "session.pre-tabs.json"), original);
});

test("a second conversion changes nothing", async () => {
  const { id, store, dir } = await makeFixture();
  await convertTable(store, id);
  const first = await raw(dir);
  const firstKept = await raw(dir, "session.pre-tabs.json");
  await convertTable(store, id);
  assert.deepEqual(await raw(dir), first);
  assert.deepEqual(await raw(dir, "session.pre-tabs.json"), firstKept);
  assert.equal((await store.children(id, "chat")).length, 1);
});

for (const n of [1, 2, 3, 4]) {
  test(`stopping after write ${n} and converting again loses and duplicates nothing`, async () => {
    const { id, store, dir } = await makeFixture();
    const original = await raw(dir);
    const before = await store.get(id);

    await assert.rejects(convertTable(crashAfter(store, n), id), {
      message: `crash after write ${n}`,
    });

    await convertTable(store, id);

    const chats = await store.children(id, "chat");
    assert.equal(chats.length, 1);
    const [chat] = chats as CockpitSession[];
    assert.ok(chat);
    assert.deepEqual(
      chat.messages.map((m) => m.id),
      before.messages.map((m) => m.id),
    );
    assert.deepEqual(chat.messages, before.messages);

    const table = await store.get(id);
    assert.deepEqual(table.messages, []);
    assert.deepEqual(table.tabs, [chat.id]);
    assert.deepEqual(table.state, before.state);
    assert.deepEqual(table.history, before.history);
    assert.deepEqual(await raw(dir, "session.pre-tabs.json"), original);
  });
}

test("a table with an empty chat gets one empty conversation", async () => {
  const { store } = await makeFixture();
  const table = await store.create({ title: "Tavolo vuoto", provider: "claude", model: "modello-prova" });
  await convertTable(store, table.id);
  const chats = await store.children(table.id, "chat");
  assert.equal(chats.length, 1);
  assert.deepEqual(chats[0]!.messages, []);
  assert.deepEqual((await store.get(table.id)).tabs, [chats[0]!.id]);
});

test("a table that already has tabs is left alone", async () => {
  const { id, store, dir } = await makeFixture();
  await convertTable(store, id);
  const tabs = (await store.get(id)).tabs;
  await convertTable(store, id);
  assert.deepEqual((await store.get(id)).tabs, tabs);
  assert.equal((await store.children(id, "chat")).length, 1);
  assert.ok(await raw(dir, "session.pre-tabs.json"));
});
