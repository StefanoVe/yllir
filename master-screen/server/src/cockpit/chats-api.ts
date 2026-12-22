// Routes of the conversations of a table and of the combat chat's clear (contracts/api.md, "New routes").
import { StoreError, type CockpitStore } from "./store.js";
import type { CockpitChats } from "./chats.js";
import type { CockpitLive } from "./live.js";
import type { TurnManager } from "./turns.js";

const CONVERSATION_ONLY = "Non disponibile in una conversazione";

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export interface ChatsApiDeps {
  store: CockpitStore;
  turns: Pick<TurnManager, "withClosed">;
  live: CockpitLive;
  /** Without it the conversation routes are not served (the combat clear still is). */
  chats?: CockpitChats;
  /** Model of a new combat chat when the old one has none. */
  combatModel: () => Promise<string>;
}

/** The `stop` of a clear or close: a boolean when present, false when the body is empty. */
async function stopOf(request: Request): Promise<boolean> {
  const text = await request.text();
  if (text.trim() === "") return false;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    throw new StoreError("JSON non valido");
  }
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new StoreError("Corpo JSON non valido");
  const stop = (input as Record<string, unknown>).stop;
  if (stop === undefined) return false;
  if (typeof stop !== "boolean") throw new StoreError("stop non valido");
  return stop;
}

/**
 * Serves the conversation routes of a table and the combat clear. Returns null for any other
 * route, so the caller goes on. A conversation id on any of these routes is refused with 409.
 */
export function chatsApi(deps: ChatsApiDeps) {
  return async (id: string, route: string, request: Request): Promise<Response | null> => {
    const method = request.method;
    const combatClear = route === "combat/thread/clear" && method === "POST";
    const chatRoute =
      (route === "chats" && method === "POST") ||
      /^chats\/past(\/[^/]+(\/reopen)?)?$/.test(route) ||
      /^chats\/[^/]+\/(clear|close)$/.test(route);
    if (!combatClear && !chatRoute) return null;
    if (!combatClear && !deps.chats) return null;

    const kind = (await deps.store.get(id)).kind;
    if (kind === "chat" || kind === "combat") throw new StoreError(CONVERSATION_ONLY, 409);

    if (combatClear) {
      const stop = await stopOf(request);
      const oldId = await deps.live.currentThreadId(id);
      const fallback = await deps.combatModel();
      const threadId = await deps.turns.withClosed(oldId, { stop }, () =>
        deps.live.clearCombatThread(id, oldId, fallback),
      );
      return json({ threadId });
    }

    const chats = deps.chats!;
    if (route === "chats") return json(await chats.open(id), 201);

    const past = route.match(/^chats\/past(?:\/([^/]+))?$/);
    if (past) {
      if (!past[1]) return method === "GET" ? json({ chats: await chats.past(id) }) : null;
      const chatId = decodeURIComponent(past[1]);
      if (method === "GET") return json(await chats.pastChat(id, chatId));
      if (method === "DELETE") {
        await chats.remove(id, chatId);
        return json({ ok: true });
      }
      return null;
    }
    const reopen = route.match(/^chats\/past\/([^/]+)\/reopen$/);
    if (reopen && method === "POST")
      return json(await chats.reopen(id, decodeURIComponent(reopen[1]!)));

    const action = route.match(/^chats\/([^/]+)\/(clear|close)$/);
    if (action && method === "POST") {
      const chatId = decodeURIComponent(action[1]!);
      const stop = await stopOf(request);
      return json(
        action[2] === "clear"
          ? await chats.clear(id, chatId, stop)
          : await chats.close(id, chatId, stop),
      );
    }
    return null;
  };
}
