import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { FakeProvider } from "./test-helpers/fake-provider.js";
import { makeTurnHarness } from "./test-helpers/cockpit-harness.js";
import { TurnManager } from "./turns.js";
import { StoreError } from "./store.js";
import type { Provider, ProviderEvent, TurnInput } from "./providers/provider.js";
import type { ProviderId, ProviderStatus, Turn } from "../../../shared/src/cockpit-types.js";

const harnesses: Awaited<ReturnType<typeof makeTurnHarness>>[] = [];
afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

async function setup(provider: Provider) {
  const harness = await makeTurnHarness(provider);
  harnesses.push(harness);
  return harness;
}

/** Answers with a gate per session: a run ends only when the test releases it. */
class GatedProvider implements Provider {
  id: ProviderId = "claude";
  defaultModel = "fake-model";
  started = new Set<string>();
  private releases = new Map<string, () => void>();
  async status(): Promise<ProviderStatus> {
    return { id: this.id, available: true, model: this.defaultModel };
  }
  async *run(input: TurnInput, signal: AbortSignal): AsyncIterable<ProviderEvent> {
    this.started.add(input.sessionId);
    await new Promise<void>((resolve, reject) => {
      this.releases.set(input.sessionId, resolve);
      signal.addEventListener("abort", () => reject(new Error("Annullato")), { once: true });
    });
    yield { type: "text", text: "fine" };
  }
  release(sessionId: string) {
    this.releases.get(sessionId)?.();
  }
  async close() {}
}

async function waitForTurn(
  store: Awaited<ReturnType<typeof makeTurnHarness>>["store"],
  sessionId: string,
  turnId: string,
  expected: string[],
) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const session = await store.get(sessionId);
    const turn = session.turns.find((item) => item.id === turnId);
    if (turn && expected.includes(turn.status)) return { session, turn };
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Turno ${turnId} non ha raggiunto ${expected.join("/")}`);
}

async function until(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("Condizione non raggiunta");
}

/** Reads the table's stream until the text holds `needle`, returning everything read. */
async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  needle: string,
): Promise<string> {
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

test("un turno di una chat usa la scheda del tavolo, il modello del tavolo e solo i messaggi della propria chat", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "ok" } }]);
  const h = await setup(provider);
  // A card on the table's board, placed by a table turn.
  provider.steps = [
    { type: "callTool", name: "board_place", arguments: { cards: [{ kind: "note", text: "Appunto", reason: "ora" }] } },
  ];
  const table = await h.turns.submit(h.session.id, "Metti un appunto");
  await waitForTurn(h.store, h.session.id, table.turnId, ["done"]);
  const moduleId = (await h.store.get(h.session.id)).state.board.modules[0]!.id;

  const chatA = await h.store.create({ title: "", provider: "claude", model: "fake-chat-model", kind: "chat", parentId: h.session.id });
  const chatB = await h.store.create({ title: "", provider: "claude", model: "fake-chat-model", kind: "chat", parentId: h.session.id });
  await h.store.appendMessage(chatA.id, {
    id: "a-old",
    role: "dm",
    text: "Messaggio precedente della chat A",
    at: new Date().toISOString(),
    turnId: "old",
    status: "complete",
  });
  await h.store.appendMessage(chatB.id, {
    id: "b-old",
    role: "dm",
    text: "Messaggio della chat B",
    at: new Date().toISOString(),
    turnId: "old",
    status: "complete",
  });

  provider.steps = [{ type: "event", event: { type: "text", text: "ok" } }];
  const submitted = await h.turns.submit(chatA.id, "Nuovo messaggio della chat A");
  await waitForTurn(h.store, chatA.id, submitted.turnId, ["done"]);
  const input = provider.received.at(-1)!;

  expect(input.userPrompt).toContain(moduleId);
  expect(input.userPrompt).toContain("Messaggio precedente della chat A");
  expect(input.userPrompt).toContain("Nuovo messaggio della chat A");
  expect(input.userPrompt).not.toContain("Messaggio della chat B");
  expect(input.model).toBe("fake-model");
});

test("una modifica di un tool durante il turno di una chat cambia il tavolo; il gruppo porta chatId e turnId", async () => {
  const provider = new FakeProvider([
    { type: "callTool", name: "board_place", arguments: { cards: [{ kind: "note", text: "Dalla chat", reason: "ora" }] } },
    { type: "event", event: { type: "text", text: "messa" } },
  ]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const modulesBefore = (await h.store.get(h.session.id)).state.board.modules.length;

  const submitted = await h.turns.submit(chat.id, "Metti un appunto");
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);

  const table = await h.store.get(h.session.id);
  expect(table.state.board.modules.length).toBe(modulesBefore + 1);
  const group = table.history.find((item) => item.turnId === submitted.turnId)!;
  expect(group.chatId).toBe(chat.id);
  expect(group.turnId).toBe(submitted.turnId);
  const answer = (await h.store.get(chat.id)).messages.find(
    (message) => message.turnId === submitted.turnId && message.role === "agent",
  )!;
  expect(answer.actions).toEqual(group.actions);
  expect(answer.actions!.length).toBeGreaterThan(0);
});

test("due chat rispondono in parallelo: la seconda parte prima che la prima finisca", async () => {
  const provider = new GatedProvider();
  const h = await setup(provider);
  const chatA = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const chatB = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });

  const a = await h.turns.submit(chatA.id, "Prima chat");
  const b = await h.turns.submit(chatB.id, "Seconda chat");
  await until(() => provider.started.has(chatA.id) && provider.started.has(chatB.id));

  provider.release(chatA.id);
  provider.release(chatB.id);
  await waitForTurn(h.store, chatA.id, a.turnId, ["done"]);
  await waitForTurn(h.store, chatB.id, b.turnId, ["done"]);
});

test("i delta di una chat arrivano sul flusso del tavolo con chatId e non su quello della chat", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "risposta" } }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const tableStream = await h.bus.subscribe(h.session.id, null, async () => ({ type: "deleted" }));
  const chatStream = await h.bus.subscribe(chat.id, null, async () => ({ type: "deleted" }));
  const tableReader = tableStream.body!.getReader();
  const chatReader = chatStream.body!.getReader();

  const submitted = await h.turns.submit(chat.id, "Ciao");
  const onTable = await readUntil(tableReader, '"text":"risposta"');
  expect(onTable).toContain('"type":"delta"');
  expect(onTable).toContain(`"chatId":"${chat.id}"`);

  const onChat = await readUntil(chatReader, `"status":"done"`);
  expect(onChat).not.toContain('"type":"delta"');
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);
  await tableReader.cancel();
  await chatReader.cancel();
});

test("dopo un riavvio un turno interrotto in una chat e in una chat di scontro risulta in errore", async () => {
  const provider = new FakeProvider([]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const combat = await h.store.create({ title: "Scontro", provider: "claude", model: "fake-model", kind: "combat", parentId: h.session.id });
  const interrupted = async (sessionId: string, turn: Turn, status: "running" | "queued") => {
    await h.store.appendMessage(sessionId, {
      id: `dm-${turn.id}`,
      role: "dm",
      text: "Domanda",
      at: new Date().toISOString(),
      turnId: turn.id,
      status: "complete",
    });
    if (status === "running")
      await h.store.appendMessage(sessionId, {
        id: `agent-${turn.id}`,
        role: "agent",
        text: "",
        at: new Date().toISOString(),
        turnId: turn.id,
        status: "streaming",
      });
    await h.store.upsertTurn(sessionId, { ...turn, status });
  };
  await interrupted(chat.id, { id: "chat-running", messageId: "dm-chat-running", status: "running" }, "running");
  await interrupted(chat.id, { id: "chat-queued", messageId: "dm-chat-queued", status: "queued" }, "queued");
  await interrupted(combat.id, { id: "combat-running", messageId: "dm-combat-running", status: "running" }, "running");
  await interrupted(combat.id, { id: "combat-queued", messageId: "dm-combat-queued", status: "queued" }, "queued");

  const restarted = new TurnManager({
    store: h.store,
    bus: h.bus,
    providers: { claude: provider },
    tokens: h.tokens,
    resolve: (() => undefined) as never,
    getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
    mcpUrl: "http://127.0.0.1:1/mcp/cockpit",
  });
  await restarted.ready();

  const text = "Turno interrotto dal riavvio del server";
  for (const [sessionId, turnId] of [
    [chat.id, "chat-running"],
    [chat.id, "chat-queued"],
    [combat.id, "combat-running"],
    [combat.id, "combat-queued"],
  ] as const) {
    const session = await h.store.get(sessionId);
    const turn = session.turns.find((item) => item.id === turnId)!;
    expect(turn.status).toBe("error");
    expect(turn.error).toBe(text);
    expect(session.messages.some((message) => message.turnId === turnId && message.text === text)).toBe(true);
  }
  await restarted.close();
});

test("isBusy segue la sottomissione, la coda e il turno in corso; stopConversation non tocca le altre chat", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chatA = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const chatB = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });

  const pending = h.turns.submit(chatA.id, "Uno");
  expect(h.turns.isBusy(chatA.id)).toBe(true);
  const first = await pending;
  await waitForTurn(h.store, chatA.id, first.turnId, ["running"]);
  expect(h.turns.isBusy(chatA.id)).toBe(true);
  const second = await h.turns.submit(chatA.id, "Due");
  const third = await h.turns.submit(chatA.id, "Tre");
  const other = await h.turns.submit(chatB.id, "Altra chat");
  await waitForTurn(h.store, chatB.id, other.turnId, ["running"]);

  await h.turns.stopConversation(chatA.id);

  for (const turnId of [first.turnId, second.turnId, third.turnId]) {
    const turn = (await h.store.get(chatA.id)).turns.find((item) => item.id === turnId)!;
    expect(turn.status).toBe("cancelled");
  }
  expect(h.turns.isBusy(chatA.id)).toBe(false);
  expect((await h.store.get(chatB.id)).turns.find((item) => item.id === other.turnId)!.status).toBe("running");
  expect(h.turns.isBusy(chatB.id)).toBe(true);
  await h.turns.stopConversation(chatB.id);
  await until(() => !h.turns.isBusy(chatB.id));
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("cancelAll cancela anche una chat inviata mentre sta annullando le altre", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chatA = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const chatB = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const running = await h.turns.submit(chatA.id, "Uno");
  await waitForTurn(h.store, chatA.id, running.turnId, ["running"]);

  const cancelling = h.turns.cancelAll();
  // Submitted while cancelAll is cancelling: the next pass must find it.
  const late = h.turns.submit(chatB.id, "Nuova durante l'annullamento");
  await cancelling;
  const lateTurn = await late;

  expect(h.turns.isBusy(chatA.id)).toBe(false);
  expect(h.turns.isBusy(chatB.id)).toBe(false);
  const turn = (await h.store.get(chatB.id)).turns.find((item) => item.id === lateTurn.turnId)!;
  expect(turn.status).toBe("cancelled");
});

test("stopConversation attende una sottomissione in corso e annulla il turno che ha accodato", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });

  const pending = h.turns.submit(chat.id, "Uno");
  await h.turns.stopConversation(chat.id);
  const submitted = await pending;

  const turn = (await h.store.get(chat.id)).turns.find((item) => item.id === submitted.turnId)!;
  expect(turn.status).toBe("cancelled");
  expect(h.turns.isBusy(chat.id)).toBe(false);
});

test("withClosed esegue fn subito quando la conversazione è libera", async () => {
  const h = await setup(new FakeProvider([]));
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const result = await h.turns.withClosed(chat.id, {}, async () => "fatto");
  expect(result).toBe("fatto");
  expect(h.turns.isBusy(chat.id)).toBe(false);
});

test("withClosed rifiuta una conversazione occupata con chat-busy senza stop; poi l'invio riprende", async () => {
  const provider = new FakeProvider([
    { type: "delay", ms: 60 },
    { type: "event", event: { type: "text", text: "ok" } },
  ]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const first = await h.turns.submit(chat.id, "Uno");

  let ran = false;
  const error = await h.turns.withClosed(chat.id, {}, async () => {
    ran = true;
  }).catch((reason: unknown) => reason);
  expect(error).toBeInstanceOf(StoreError);
  expect((error as StoreError).code).toBe("chat-busy");
  expect((error as StoreError).status).toBe(409);
  expect(ran).toBe(false);

  await waitForTurn(h.store, chat.id, first.turnId, ["done"]);
  const second = await h.turns.submit(chat.id, "Due");
  await waitForTurn(h.store, chat.id, second.turnId, ["done"]);
});

test("withClosed con stop annulla il turno in corso e quelli in coda, poi esegue fn", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const running = await h.turns.submit(chat.id, "Uno");
  await waitForTurn(h.store, chat.id, running.turnId, ["running"]);
  const queued = await h.turns.submit(chat.id, "Due");

  let busyInside: boolean | undefined;
  const result = await h.turns.withClosed(chat.id, { stop: true }, async () => {
    busyInside = h.turns.isBusy(chat.id);
    return 7;
  });

  expect(result).toBe(7);
  expect(busyInside).toBe(false);
  const turns = (await h.store.get(chat.id)).turns;
  for (const turnId of [running.turnId, queued.turnId]) {
    expect(turns.find((item) => item.id === turnId)!.status).toBe("cancelled");
  }
});

test("durante fn un invio alla conversazione è rifiutato con 409 e non aggiunge messaggi; una seconda chiusura è rifiutata", async () => {
  const h = await setup(new FakeProvider([]));
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const before = (await h.store.get(chat.id)).messages.length;

  const outcome = await h.turns.withClosed(chat.id, {}, async () => {
    const submitted = await h.turns.submit(chat.id, "Durante").catch((reason: unknown) => reason);
    const closedAgain = await h.turns.withClosed(chat.id, {}, async () => 1).catch((reason: unknown) => reason);
    return { submitted, closedAgain };
  });

  expect(outcome.submitted).toBeInstanceOf(StoreError);
  expect((outcome.submitted as StoreError).status).toBe(409);
  expect(outcome.closedAgain).toBeInstanceOf(StoreError);
  expect((outcome.closedAgain as StoreError).message).toBe("La conversazione è chiusa");
  expect((await h.store.get(chat.id)).messages.length).toBe(before);

  const after = await h.turns.submit(chat.id, "Dopo");
  expect(after.turnId).toBeTruthy();
});

test("un invio fatto subito prima di withClosed con stop finisce annullato e nessun altro turno parte", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });

  const pending = h.turns.submit(chat.id, "Uno");
  let ran = false;
  await h.turns.withClosed(chat.id, { stop: true }, async () => {
    ran = true;
  });
  const submitted = await pending;

  expect(ran).toBe(true);
  const turn = (await h.store.get(chat.id)).turns.find((item) => item.id === submitted.turnId)!;
  expect(turn.status).toBe("cancelled");
  const runs = provider.runs;
  await sleep(30);
  expect(provider.runs).toBe(runs);
  expect(h.turns.isBusy(chat.id)).toBe(false);
});

test("isTurnRunning è vero solo mentre il turno esegue", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  const running = await h.turns.submit(chat.id, "Uno");
  await waitForTurn(h.store, chat.id, running.turnId, ["running"]);
  const queued = await h.turns.submit(chat.id, "Due");

  expect(h.turns.isTurnRunning(running.turnId)).toBe(true);
  expect(h.turns.isTurnRunning(queued.turnId)).toBe(false);
  expect(h.turns.isTurnRunning("inesistente")).toBe(false);

  await h.turns.stopConversation(chat.id);
  expect(h.turns.isTurnRunning(running.turnId)).toBe(false);
});

test("after a clear the next provider input has none of the old text and no resume", async () => {
  const provider = new FakeProvider([
    { type: "event", event: { type: "session", id: "provider-old" } },
    { type: "event", event: { type: "text", text: "ok" } },
  ]);
  const h = await setup(provider);
  const table = h.session.id;
  const chat = await h.firstConversation(table);
  const first = await h.turns.submit(chat, "Testo vecchio segreto");
  await waitForTurn(h.store, chat, first.turnId, ["done"]);
  expect((await h.store.get(chat)).providerSessionId).toBe("provider-old");

  const cleared = await h.chats.clear(table, chat, false);
  provider.steps = [{ type: "event", event: { type: "text", text: "nuovo" } }];
  const second = await h.turns.submit(cleared.chat!.id, "Domanda nuova");
  await waitForTurn(h.store, cleared.chat!.id, second.turnId, ["done"]);
  const input = provider.received.at(-1)!;
  expect(input.userPrompt).not.toContain("Testo vecchio segreto");
  expect(input.userPrompt).toContain("Domanda nuova");
  expect(input.resume).toBeUndefined();
});

test("a turn cut off by a clear with stop leaves nothing of it in the new conversation", async () => {
  const provider = new FakeProvider([{ type: "block" }]);
  const h = await setup(provider);
  const table = h.session.id;
  const chat = await h.firstConversation(table);
  const running = await h.turns.submit(chat, "Domanda in corso");
  for (let i = 0; i < 6000 && provider.runs < 1; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const cleared = await h.chats.clear(table, chat, true);
  const old = await h.store.get(chat);
  expect(old.turns.find((turn) => turn.id === running.turnId)!.status).toBe("cancelled");
  const fresh = await h.store.get(cleared.chat!.id);
  expect(fresh.messages).toEqual([]);
  expect(fresh.turns).toEqual([]);
});

/**
 * Makes every message write of the store wait its turn, in call order (as the store does per session), and
 * makes the final writes (not "streaming") take 800 ms: a partial save queued by the 500 ms timer during the
 * final write would land after it, unless the turn stops those saves before the final write.
 */
function slowFinalWrites(store: Awaited<ReturnType<typeof makeTurnHarness>>["store"]) {
  const original = store.updateMessage.bind(store);
  let chain: Promise<unknown> = Promise.resolve();
  store.updateMessage = ((sessionId: string, messageId: string, message: Parameters<typeof original>[2]) => {
    const write = chain.then(async () => {
      if (message.status !== "streaming") await sleep(800);
      return original(sessionId, messageId, message);
    });
    chain = write.catch(() => undefined);
    return write;
  }) as typeof store.updateMessage;
}

async function agentMessageOf(store: Awaited<ReturnType<typeof makeTurnHarness>>["store"], sessionId: string, turnId: string) {
  const session = await store.get(sessionId);
  return session.messages.find((message) => message.role === "agent" && message.turnId === turnId);
}

test("a partial save that the 500 ms timer started during the final write does not leave the message streaming", async () => {
  const provider = new FakeProvider([
    { type: "event", event: { type: "text", text: "Primo " } },
    { type: "event", event: { type: "text", text: "secondo" } },
  ]);
  const h = await setup(provider);
  slowFinalWrites(h.store);
  const submitted = await h.turns.submit(h.session.id, "Scrivi");
  const { turn } = await waitForTurn(h.store, h.session.id, submitted.turnId, ["done"]);
  expect(turn.status).toBe("done");
  await sleep(700);
  const message = await agentMessageOf(h.store, h.session.id, submitted.turnId);
  expect(message?.status).toBe("complete");
  expect(message?.text).toBe("Primo secondo");
});

test("a provider that fails after partial text leaves its message in error, not streaming", async () => {
  const provider = new FakeProvider([
    { type: "event", event: { type: "text", text: "Primo " } },
    { type: "event", event: { type: "text", text: "secondo" } },
    { type: "error", message: "Boom" },
  ]);
  const h = await setup(provider);
  slowFinalWrites(h.store);
  const submitted = await h.turns.submit(h.session.id, "Scrivi");
  const { turn } = await waitForTurn(h.store, h.session.id, submitted.turnId, ["error"]);
  expect(turn.status).toBe("error");
  await sleep(700);
  const message = await agentMessageOf(h.store, h.session.id, submitted.turnId);
  expect(message?.status).toBe("error");
  expect(message?.text).toContain("Primo secondo");
});

test("a cancelled turn with partial text leaves its message cancelled, not streaming", async () => {
  const provider = new FakeProvider([
    { type: "event", event: { type: "text", text: "Primo " } },
    { type: "event", event: { type: "text", text: "secondo" } },
    { type: "block" },
  ]);
  const h = await setup(provider);
  slowFinalWrites(h.store);
  const submitted = await h.turns.submit(h.session.id, "Scrivi");
  // Cancel while the 500 ms timer of the partial text is still pending (the text is not stored yet).
  await sleep(100);
  await h.turns.cancel(h.session.id, submitted.turnId);
  await waitForTurn(h.store, h.session.id, submitted.turnId, ["cancelled"]);
  await sleep(700);
  const message = await agentMessageOf(h.store, h.session.id, submitted.turnId);
  expect(message?.status).toBe("cancelled");
  expect(message?.text).toContain("Primo secondo");
});
