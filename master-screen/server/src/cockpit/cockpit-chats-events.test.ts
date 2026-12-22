import { afterEach, test } from "node:test";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect } from "./test-helpers/expect.js";
import { FakeProvider, type FakeStep } from "./test-helpers/fake-provider.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import { createFakePorts } from "./fake-ports.js";
import { createCockpit } from "./index.js";
import { CockpitStore } from "./store.js";

const FIXTURE = path.join(import.meta.dirname, "test-helpers", "table-0.37.4");

type Frame = Record<string, any>;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((run) => run()));
});

/** A whole cockpit over a temporary campaign folder, with a fake provider and framework. */
async function setup(steps: FakeStep[] = [], root?: string) {
  const campaign = root ?? (await mkdtemp(path.join(tmpdir(), "cockpit-events-")));
  const provider = new FakeProvider(steps);
  const fake = createFakeFramework();
  const cockpit = createCockpit({
    root: campaign,
    sessionsRoot: path.join(campaign, ".campaign", "state", "live", "cockpit"),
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
  /** A second writer on the same folder, for a conversation with a message (no route writes one without a provider). */
  const writer = () => new CockpitStore(campaign, { sessionsRoot: path.join(campaign, ".campaign", "state", "live", "cockpit") });
  return { cockpit, provider, fake, call, writer };
}

/** The events of an SSE text, as objects. */
function frames(text: string): Frame[] {
  return text
    .split("\n\n")
    .flatMap((block) => block.split("\n"))
    .filter((line) => line.startsWith("data: "))
    .map((line) => JSON.parse(line.slice("data: ".length)) as Frame);
}

/** Reads the stream until the text holds `needle`. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, needle: string) {
  const decoder = new TextDecoder();
  let observed = "";
  while (!observed.includes(needle)) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout SSE")), 1000)),
    ]);
    if (chunk.done) break;
    observed += decoder.decode(chunk.value);
  }
  return observed;
}

/** Reads what arrives within `ms`, and nothing more. */
async function drain(reader: ReadableStreamDefaultReader<Uint8Array>, ms: number) {
  const decoder = new TextDecoder();
  let observed = "";
  for (;;) {
    const chunk = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), ms)),
    ]);
    if (!chunk || chunk.done) return observed;
    observed += decoder.decode(chunk.value);
  }
}

async function openTable(call: (method: string, route: string, body?: unknown) => Promise<Response>) {
  const created = await call("POST", "/api/cockpit/sessions", { title: "Serata" });
  expect(created.status).toBe(201);
  const table = (await created.json()) as Frame;
  return { table: table.id as string, chat: table.chats[0].id as string };
}

test("messages, deltas and turns of a conversation reach the table's stream with its chatId", async () => {
  const { cockpit, call } = await setup([{ type: "event", event: { type: "text", text: "risposta" } }]);
  const { table, chat } = await openTable(call);
  const stream = (await cockpit.events(table, null)).body!.getReader();
  await readUntil(stream, '"type":"snapshot"');

  const posted = await call("POST", `/api/cockpit/sessions/${chat}/messages`, { text: "Ciao" });
  expect(posted.status).toBe(202);
  const observed = frames(await readUntil(stream, '"status":"done"'));

  const messages = observed.filter((event) => event.type === "message");
  expect(messages.length).toBeGreaterThan(0);
  for (const event of messages) expect(event.chatId).toBe(chat);
  const deltas = observed.filter((event) => event.type === "delta");
  expect(deltas.some((event) => event.text === "risposta")).toBe(true);
  for (const event of deltas) expect(event.chatId).toBe(chat);
  const turns = observed.filter((event) => event.type === "turn");
  expect(turns.length).toBeGreaterThan(0);
  for (const event of turns) expect(event.chatId).toBe(chat);
  await stream.cancel();
});

test("a conversation never causes state or deleted on the table's stream", async () => {
  const { cockpit, call, provider } = await setup([
    { type: "event", event: { type: "session", id: "provider-1" } },
    { type: "event", event: { type: "text", text: "ok" } },
  ]);
  const { table, chat } = await openTable(call);
  const stream = (await cockpit.events(table, null)).body!.getReader();
  await readUntil(stream, '"type":"snapshot"');

  // The provider session of the conversation changes: a state change of the child only.
  const posted = await call("POST", `/api/cockpit/sessions/${chat}/messages`, { text: "Ciao" });
  expect(posted.status).toBe(202);
  const answered = await readUntil(stream, '"status":"done"');
  expect(provider.runs).toBe(1);
  expect(frames(answered).some((event) => event.type === "state")).toBe(false);

  // Deleting the table removes the conversation too: only the table is announced.
  expect((await call("DELETE", `/api/cockpit/sessions/${table}`)).status).toBe(200);
  const after = frames(await drain(stream, 150));
  const all = [...frames(answered), ...after];
  expect(all.filter((event) => event.type === "deleted").length).toBe(1);
  expect(all.some((event) => event.type === "state")).toBe(false);
  await stream.cancel();
});

test("the own stream of a combat thread carries no chatId", async () => {
  const { cockpit, call } = await setup([{ type: "event", event: { type: "text", text: "dallo scontro" } }]);
  const { table } = await openTable(call);
  const started = await call("POST", `/api/cockpit/sessions/${table}/actions`, {
    actions: [{ type: "combat.start", title: "Scontro", participants: [] }],
  });
  expect(started.status).toBe(200);
  const { threadId } = (await (await call("POST", `/api/cockpit/sessions/${table}/combat/thread`)).json()) as Frame;

  const stream = (await cockpit.events(threadId, null)).body!.getReader();
  await readUntil(stream, '"type":"snapshot"');
  const posted = await call("POST", `/api/cockpit/sessions/${threadId}/messages`, { text: "Ciao" });
  expect(posted.status).toBe(202);
  const observed = frames(await readUntil(stream, '"status":"done"'));
  expect(observed.some((event) => event.type === "delta" && event.text === "dallo scontro")).toBe(true);
  for (const event of observed) expect("chatId" in event).toBe(false);
  await stream.cancel();
});

test("the snapshot and the view of the 0.37.4 table: one conversation with its 12 messages, no table messages", async () => {
  const campaign = await mkdtemp(path.join(tmpdir(), "cockpit-snapshot-"));
  const id = JSON.parse(await readFile(path.join(FIXTURE, "session.json"), "utf8")).id as string;
  const container = path.join(campaign, ".campaign", "state", "live", "cockpit");
  await mkdir(container, { recursive: true });
  await cp(FIXTURE, path.join(container, id), { recursive: true });
  const { cockpit, call } = await setup([], campaign);

  const stream = (await cockpit.events(id, null)).body!.getReader();
  const snapshot = frames(await readUntil(stream, '"type":"snapshot"')).find((event) => event.type === "snapshot")!;
  await stream.cancel();
  expect(snapshot.session.chats.length).toBe(1);
  expect(snapshot.session.chats[0].messages.length).toBe(12);
  expect(snapshot.session.messages).toEqual([]);

  const view = (await (await call("GET", `/api/cockpit/sessions/${id}`)).json()) as Frame;
  expect(view.chats.length).toBe(1);
  expect(view.chats[0].messages.length).toBe(12);
  expect(view.messages).toEqual([]);
});

test("clear publishes chats with the replaced conversation on the table's stream, and open publishes opened", async () => {
  const { cockpit, call, writer } = await setup([]);
  const { table, chat } = await openTable(call);
  await writer().appendMessage(chat, { id: "dm-1", role: "dm", text: "Prima", at: new Date().toISOString(), turnId: "t", status: "complete" });
  const stream = (await cockpit.events(table, null)).body!.getReader();
  await readUntil(stream, '"type":"snapshot"');

  const opened = (await (await call("POST", `/api/cockpit/sessions/${table}/chats`)).json()) as Frame;
  const afterOpen = frames(await readUntil(stream, '"type":"chats"')).find((event) => event.type === "chats")!;
  expect(afterOpen.tabs).toEqual([chat, opened.id]);
  expect(afterOpen.opened.id).toBe(opened.id);
  expect("replaced" in afterOpen).toBe(false);

  const cleared = (await (await call("POST", `/api/cockpit/sessions/${table}/chats/${chat}/clear`, {})).json()) as Frame;
  const afterClear = frames(await readUntil(stream, '"replaced"')).find((event) => event.type === "chats")!;
  expect(afterClear.tabs).toEqual([cleared.chat.id, opened.id]);
  expect(afterClear.replaced).toEqual({ from: chat, to: cleared.chat.id });
  expect(afterClear.opened.id).toBe(cleared.chat.id);
  await stream.cancel();
});
