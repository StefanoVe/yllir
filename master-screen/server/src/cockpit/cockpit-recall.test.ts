import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { FakeProvider } from "./test-helpers/fake-provider.js";
import { makeTurnHarness } from "./test-helpers/cockpit-harness.js";
import { buildRecallBlock, RECALL_MAX_CHARS, RECALL_MAX_MESSAGES } from "./prompt.js";
import type { ChatMessage } from "../../../shared/src/cockpit-types.js";

const harnesses: Awaited<ReturnType<typeof makeTurnHarness>>[] = [];
afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
});

async function setup(provider: FakeProvider) {
  const harness = await makeTurnHarness(provider);
  harnesses.push(harness);
  return harness;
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
    if (turn && expected.includes(turn.status)) return session;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error(`Turno ${turnId} non ha raggiunto ${expected.join("/")}`);
}

/** Older messages that push the first ones out of the last 8. */
function fillers(count: number) {
  return Array.from({ length: count }, (_, index) => ({ role: "dm" as const, text: `Riempitivo ${index}` }));
}

/** A past conversation: alternating master and assistant messages, all complete. */
async function seed(
  store: Awaited<ReturnType<typeof makeTurnHarness>>["store"],
  chatId: string,
  texts: { role: "dm" | "agent"; text: string }[],
) {
  for (const [index, item] of texts.entries()) {
    await store.appendMessage(chatId, {
      id: `old-${index}`,
      role: item.role,
      text: item.text,
      at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
      turnId: "old",
      status: "complete",
    });
  }
}

const message = (index: number, text: string, role: "dm" | "agent" = "dm"): ChatMessage => ({
  id: `m${index}`,
  role,
  text,
  at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
  turnId: "t",
  status: "complete",
});

test("il blocco di richiamo tiene i messaggi più recenti, in ordine, con chi li ha scritti", () => {
  const messages = [
    message(0, "Primo"),
    message(1, "Risposta prima", "agent"),
    message(2, "Secondo"),
    message(3, "Corrente"),
  ];
  const block = buildRecallBlock(messages, "m3");
  expect(block).toContain("Primo");
  expect(block).toContain("Risposta prima");
  expect(block).toContain("Secondo");
  expect(block).not.toContain("Corrente");
  expect(block.indexOf("Primo")).toBeLessThan(block.indexOf("Secondo"));
  expect(block).toContain("- m0 · dm: Primo");
  expect(block).toContain("- m1 · agent: Risposta prima");
});

test("il blocco di richiamo conserva al massimo 40 messaggi, scartando i più vecchi", () => {
  const messages = Array.from({ length: 50 }, (_, index) => message(index, `Messaggio ${index}`));
  const block = buildRecallBlock(messages);
  expect(RECALL_MAX_MESSAGES).toBe(40);
  expect(block).toContain("Messaggio 49");
  expect(block).toContain("Messaggio 10");
  expect(block).not.toContain("Messaggio 9\n");
  expect(block).not.toContain("Messaggio 0\n");
});

test("il blocco di richiamo sta nel limite di 16000 caratteri e scarta prima i messaggi più vecchi", () => {
  const messages = Array.from({ length: 30 }, (_, index) =>
    message(index, `N${String(index).padStart(2, "0")} ${"x".repeat(990)}`),
  );
  const block = buildRecallBlock(messages);
  expect(RECALL_MAX_CHARS).toBe(16000);
  expect(block.length).toBeLessThanOrEqual(RECALL_MAX_CHARS + 200);
  expect(block).toContain("N29");
  expect(block).not.toContain("N00");
  // Kept messages are contiguous and end with the newest one.
  const kept = [...block.matchAll(/N(\d\d) /g)].map((match) => Number(match[1]));
  expect(kept.at(-1)).toBe(29);
  for (let i = 1; i < kept.length; i++) expect(kept[i]).toBe(kept[i - 1]! + 1);
});

test("un messaggio più lungo del limite è tagliato tenendo la fine, con un segno di taglio", () => {
  const long = `${"a".repeat(20000)}FINE-DEL-MESSAGGIO`;
  const block = buildRecallBlock([message(0, long)]);
  expect(block.length).toBeLessThanOrEqual(RECALL_MAX_CHARS + 200);
  expect(block).toContain("FINE-DEL-MESSAGGIO");
  expect(block).toContain("[…]");
  expect(block).not.toContain("a".repeat(20000));
});

test("il blocco di richiamo salta i messaggi in errore e quelli vuoti", () => {
  const messages = [
    message(0, "Valido"),
    { ...message(1, "Errore del modello", "agent"), status: "error" as const },
    message(2, "   "),
  ];
  const block = buildRecallBlock(messages);
  expect(block).toContain("Valido");
  expect(block).not.toContain("Errore del modello");
  expect(buildRecallBlock([message(0, "")])).toBe("");
});

test("il prompt di una conversazione riaperta contiene l'id di un vecchio messaggio del master", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "ok" } }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  await seed(h.store, chat.id, [{ role: "dm", text: "Il patto è sigillato" }, ...fillers(10)]);
  await h.store.patchChat(chat.id, { recall: true });
  const submitted = await h.turns.submit(chat.id, "E ora?");
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);
  expect(provider.received.at(-1)!.userPrompt).toContain("- old-0 · dm: Il patto è sigillato");
});

test("la prima risposta dopo una riapertura senza memoria ha i messaggi precedenti", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "ok" } }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  // Older than the last 8 messages: only the recall block can bring it back.
  await seed(h.store, chat.id, [
    { role: "dm", text: "Ricordi la locanda Ardente?" },
    { role: "agent", text: "Sì, era il covo dei contrabbandieri." },
    ...fillers(10),
  ]);
  await h.store.patchChat(chat.id, { recall: true });
  const submitted = await h.turns.submit(chat.id, "E ora?");
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);
  const input = provider.received.at(-1)!;
  expect(input.userPrompt).toContain("locanda Ardente");
  expect(input.userPrompt).toContain("covo dei contrabbandieri");
});

test("il turno successivo alla prima risposta completa non ha più il blocco di richiamo", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "ok" } }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  await seed(h.store, chat.id, [{ role: "dm", text: "Messaggio di ieri" }]);
  await h.store.patchChat(chat.id, { recall: true });
  const first = await h.turns.submit(chat.id, "Primo dopo la riapertura");
  await waitForTurn(h.store, chat.id, first.turnId, ["done"]);
  expect((await h.store.get(chat.id)).recall).toBe(undefined);
  const second = await h.turns.submit(chat.id, "Secondo");
  await waitForTurn(h.store, chat.id, second.turnId, ["done"]);
  const input = provider.received.at(-1)!;
  expect(input.userPrompt).toContain("RECENT MESSAGES:");
  expect(input.userPrompt).toContain("Messaggio di ieri");
  expect(input.userPrompt).not.toContain("EARLIER MESSAGES");
});

test("se la ripresa fallisce e si riparte da zero, la nuova richiesta usa il blocco di richiamo", async () => {
  const provider = new FakeProvider(
    [{ type: "error", message: "Sessione scaduta" }],
    [{ type: "event", event: { type: "text", text: "ok" } }],
  );
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  await seed(h.store, chat.id, [{ role: "dm", text: "Ricordi il patto con la strega?" }, ...fillers(10)]);
  await h.store.setProviderSession(chat.id, { providerSessionId: "vecchia-sessione" });
  await h.store.patchChat(chat.id, { recall: true });
  const submitted = await h.turns.submit(chat.id, "Continuiamo");
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);
  expect(provider.received.length).toBe(2);
  expect(provider.received[0]!.resume).toBe("vecchia-sessione");
  expect(provider.received[1]!.resume).toBe(undefined);
  expect(provider.received[1]!.userPrompt).toContain("patto con la strega");
});

test("una risposta in errore o annullata lascia il blocco di richiamo attivo", async () => {
  const failing = new FakeProvider([{ type: "error", message: "Modello non disponibile" }]);
  const h = await setup(failing);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  await seed(h.store, chat.id, [{ role: "dm", text: "Messaggio precedente" }]);
  await h.store.patchChat(chat.id, { recall: true });
  const failed = await h.turns.submit(chat.id, "Riprova");
  await waitForTurn(h.store, chat.id, failed.turnId, ["error"]);
  expect((await h.store.get(chat.id)).recall).toBe(true);

  const blocking = new FakeProvider([{ type: "block" }]);
  const h2 = await setup(blocking);
  const chat2 = await h2.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h2.session.id });
  await seed(h2.store, chat2.id, [{ role: "dm", text: "Altro messaggio" }]);
  await h2.store.patchChat(chat2.id, { recall: true });
  const cancelled = await h2.turns.submit(chat2.id, "Annullami");
  await waitForTurn(h2.store, chat2.id, cancelled.turnId, ["running"]);
  await h2.turns.stopConversation(chat2.id);
  expect((await h2.store.get(chat2.id)).recall).toBe(true);
});

test("una conversazione senza richiamo non cambia: il prompt ha solo gli ultimi 8 messaggi", async () => {
  const provider = new FakeProvider([{ type: "event", event: { type: "text", text: "ok" } }]);
  const h = await setup(provider);
  const chat = await h.store.create({ title: "", provider: "claude", model: "fake-model", kind: "chat", parentId: h.session.id });
  await seed(h.store, chat.id, Array.from({ length: 10 }, (_, index) => ({ role: "dm" as const, text: `Vecchio ${index}` })));
  const submitted = await h.turns.submit(chat.id, "Nuovo");
  await waitForTurn(h.store, chat.id, submitted.turnId, ["done"]);
  const input = provider.received.at(-1)!;
  expect(input.userPrompt).toContain("RECENT MESSAGES:");
  expect(input.userPrompt).toContain("Vecchio 9");
  expect(input.userPrompt).not.toContain("Vecchio 1\n");
  expect(input.userPrompt).not.toContain("EARLIER MESSAGES");
});
