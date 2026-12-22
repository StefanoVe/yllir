import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ChatMessage } from "../../../shared/src/cockpit-types.js";
import { CockpitStore } from "./store.js";

let roots: string[] = [];
async function makeStore() {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-chats-store-"));
  roots.push(root);
  return { root, store: new CockpitStore(root) };
}
afterEach(async () => {
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
  roots = [];
});

const message = (id: string, turnId = "turn-1"): ChatMessage => ({
  id,
  role: "dm",
  text: "Messaggio di prova",
  at: new Date().toISOString(),
  turnId,
  status: "complete",
});

test("a chat needs a parent and may have an empty title, a table still needs one", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const chat = await store.create({
    title: "",
    provider: "claude",
    model: "m",
    kind: "chat",
    parentId: table.id,
  });
  assert.equal(chat.kind, "chat");
  assert.equal(chat.parentId, table.id);
  assert.equal(chat.title, "");
  await assert.rejects(
    store.create({ title: "", provider: "claude", model: "m", kind: "chat" }),
    { message: "Dati sessione non validi" },
  );
  await assert.rejects(
    store.create({ title: "", provider: "claude", model: "m" }),
    { message: "Dati sessione non validi" },
  );
});

test("list returns the tables only, not their chats or combat threads", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  await store.create({
    title: "Combattimento",
    provider: "claude",
    model: "m",
    kind: "combat",
    parentId: table.id,
  });
  const listed = await store.list();
  assert.deepEqual(listed.map((item) => item.id), [table.id]);
});

test("children returns both kinds, filtered by kind, and threads keeps only combat", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const chat = await store.create({
    title: "",
    provider: "claude",
    model: "m",
    kind: "chat",
    parentId: table.id,
  });
  const thread = await store.create({
    title: "Combattimento",
    provider: "claude",
    model: "m",
    kind: "combat",
    parentId: table.id,
  });
  const all = await store.children(table.id);
  assert.deepEqual(all.map((item) => item.id).sort(), [chat.id, thread.id].sort());
  assert.deepEqual((await store.children(table.id, "chat")).map((item) => item.id), [chat.id]);
  assert.deepEqual((await store.children(table.id, "combat")).map((item) => item.id), [thread.id]);
  assert.deepEqual((await store.threads(table.id)).map((item) => item.id), [thread.id]);
});

test("deleting the table deletes its chats and combat threads, archived ones included", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const open = await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  const archived = await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  await store.patchChat(archived.id, { archivedAt: new Date().toISOString() });
  const thread = await store.create({
    title: "Combattimento",
    provider: "claude",
    model: "m",
    kind: "combat",
    parentId: table.id,
  });
  await store.delete(table.id);
  await assert.rejects(store.get(open.id));
  await assert.rejects(store.get(archived.id));
  await assert.rejects(store.get(thread.id));
  assert.deepEqual(await store.children(table.id), []);
});

test("an archived conversation refuses a message until it is reopened", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const chat = await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  await store.patchChat(chat.id, { archivedAt: new Date().toISOString() });
  await assert.rejects(store.appendMessage(chat.id, message("dm-1")), {
    status: 409,
    message: "La conversazione è chiusa",
  });
  await store.patchChat(chat.id, { archivedAt: undefined });
  const after = await store.appendMessage(chat.id, message("dm-2"));
  assert.deepEqual(after.messages.map((m) => m.id), ["dm-2"]);
  assert.equal("archivedAt" in (await store.get(chat.id)), false);
});

test("the tab order is saved and read back by get", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const first = await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  const second = await store.create({ title: "", provider: "claude", model: "m", kind: "chat", parentId: table.id });
  await store.setTabs(table.id, [second.id, first.id]);
  assert.deepEqual((await store.get(table.id)).tabs, [second.id, first.id]);
});

test("a group keeps the conversation that made it, and has no chatId key without one", async () => {
  const { store } = await makeStore();
  const table = await store.create({ title: "Tavolo", provider: "claude", model: "m" });
  const show = [
    {
      type: "module.show" as const,
      module: { kind: "note" as const, ref: { type: "note" as const, text: "nota" }, reason: "" },
    },
  ];
  const withChat = await store.apply(table.id, show, {
    origin: "agent",
    turnId: "turn-1",
    chatId: "chat-1",
  });
  assert.equal(withChat.group.chatId, "chat-1");
  const withoutChat = await store.apply(table.id, show, { origin: "dm" });
  assert.equal("chatId" in withoutChat.group, false);
});
