import type { CockpitSession } from "../../../shared/src/cockpit-types.js";
import type { CockpitStore } from "./store.js";

/**
 * Moves the chat of a table written before tabs into one conversation (research R3).
 * Safe to run again after a crash: each step is found or skipped by what is already saved.
 */
export async function convertTable(store: CockpitStore, tableId: string): Promise<void> {
  const table = await store.get(tableId);
  if (table.tabs !== undefined) return;

  const children = await store.children(tableId, "chat");
  let chat = children.find((c) => c.migratedFrom === tableId);
  if (!chat) {
    // A crash between create and patchChat leaves an empty child without migratedFrom.
    const leftover = children.find((c) => c.migratedFrom === undefined && c.messages.length === 0);
    chat = leftover ?? (await createChat(store, table));
    await store.patchChat(chat.id, { migratedFrom: tableId });
  }

  await store.importChat(chat.id, {
    messages: table.messages,
    turns: table.turns,
    providerSessionId: table.providerSessionId,
  });
  await store.releaseChat(tableId, [chat.id]);
}

async function createChat(store: CockpitStore, table: CockpitSession): Promise<CockpitSession> {
  return store.create({
    title: "",
    provider: table.provider,
    model: table.model,
    kind: "chat",
    parentId: table.id,
  });
}
