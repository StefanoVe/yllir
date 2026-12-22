import { readFile } from "node:fs/promises";
import type {
  CockpitAction,
  CockpitSessionView,
  LayoutItem,
} from "../../../shared/src/cockpit-types.js";
import { ActionError, parseAction } from "./actions.js";
import { StoreError, type CockpitStore } from "./store.js";
import { TurnManager } from "./turns.js";
import { LIVE_MODELS, type LiveModelChoice } from "./providers/claude.js";
import { sessionView } from "./view.js";
import type { CockpitChats } from "./chats.js";
import { chatsApi } from "./chats-api.js";
import type { CockpitBus } from "./bus.js";
import type { CockpitLive } from "./live.js";
import { cardKindFor, type CardKindDeps } from "./doc-kind.js";
import type { CockpitArchive, ImageAsset } from "./ports.js";
import { searchImages } from "./vendor/image-search.js";

const sessionsRoute = "/api/cockpit/" + "sess" + "ions";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
async function body(request: Request) {
  const length = Number(request.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES)
    throw new StoreError("Richiesta troppo grande", 413);
  const value = await request.text();
  if (new TextEncoder().encode(value).byteLength > MAX_BODY_BYTES)
    throw new StoreError("Richiesta troppo grande", 413);
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new StoreError("JSON non valido");
  }
}
function asObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new StoreError("Corpo JSON non valido");
  return value as Record<string, unknown>;
}
/** Maps the master's short model choice to the model id; a missing choice is the fallback. */
function liveModelOf(value: unknown, fallback: LiveModelChoice): string {
  if (value === undefined) return LIVE_MODELS[fallback];
  if (
    typeof value !== "string" ||
    !Object.prototype.hasOwnProperty.call(LIVE_MODELS, value)
  )
    throw new StoreError("Modello non valido");
  return LIVE_MODELS[value as LiveModelChoice];
}
/** The default models from the settings; Haiku when they are not set or cannot be read. */
async function defaultModelsOf(
  deps: CockpitApiDeps,
): Promise<{ live: LiveModelChoice; combat: LiveModelChoice }> {
  const haiku: { live: LiveModelChoice; combat: LiveModelChoice } = {
    live: "haiku",
    combat: "haiku",
  };
  try {
    return (await deps.defaultModels?.()) ?? haiku;
  } catch {
    return haiku;
  }
}
const errorResponse = (error: unknown) => {
  const status =
    error instanceof StoreError || error instanceof ActionError
      ? error.status
      : 400;
  // A refusal of the framework carries its machine code, so that the screen can name it in its language.
  const code = error instanceof StoreError && error.code ? { code: error.code } : {};
  return json(
    { error: error instanceof Error ? error.message : String(error), ...code },
    status,
  );
};

/** What the master's cards need to get the same kind and reference as the agent's. */
export interface ManualCardDeps extends CardKindDeps {
  archive: Pick<CockpitArchive, "docs">;
}

/**
 * Makes a master's module.show card identical to the agent's: the kind follows the
 * reference, and a block reference carries the stored fingerprint of its block.
 * A reference that does not resolve is left as it is: the card shows as missing.
 */
export function normalizeManualAction(
  action: CockpitAction,
  deps: ManualCardDeps,
): CockpitAction {
  if (action.type !== "module.show") return action;
  const { module } = action;
  const ref = module.ref;
  if (ref.type !== "doc" && ref.type !== "asset") return action;
  const kind = cardKindFor(module.kind, ref, deps);
  if (ref.type === "asset" || !ref.block)
    return { ...action, module: { ...module, kind } };
  const block = deps.archive.docs
    .get(ref.path)
    ?.blocks?.find(
      (item) => item.anchor === (ref.anchor ?? "") && item.n === ref.block!.n,
    );
  return {
    ...action,
    module: {
      ...module,
      kind,
      ref: block
        ? { ...ref, block: { n: ref.block.n, text: block.text } }
        : ref,
    },
  };
}

export interface CockpitApiDeps {
  store: CockpitStore;
  turns: TurnManager;
  bus: CockpitBus;
  /** Ledger and combat go through it; state reads are filled from the framework. */
  live: CockpitLive;
  resolve: Parameters<typeof sessionView>[1];
  /** The only provider of the cockpit. */
  provider: "claude";
  /** Default models of the live table and of combat, read when a session or a thread is created. */
  defaultModels?: () => Promise<{ live: LiveModelChoice; combat: LiveModelChoice }>;
  /** Categories, maps and archive of the campaign: a master's cards get the agent's kind and reference. Skipped when absent. */
  categories?: CardKindDeps["categories"];
  maps?: CardKindDeps["maps"];
  archive?: Pick<CockpitArchive, "docs">;
  /** Archive images of the campaign, for the master's image picker. */
  images?: () => ImageAsset[];
  /** Conversations of the tables. Without it a table view carries none. */
  chats?: CockpitChats;
  /** The view of any session as the screen receives it (index.ts). Without it the view is built here. */
  tableView?: (id: string) => Promise<CockpitSessionView>;
}
export function cockpitApi(deps: CockpitApiDeps) {
  /** The view of a session: a table carries its open conversations, a child its plain view. */
  const viewOf = async (id: string): Promise<CockpitSessionView> => {
    if (deps.tableView) return deps.tableView(id);
    const head = await deps.store.get(id);
    const isTable = !head.kind || head.kind === "table";
    const list = isTable && deps.chats ? await deps.chats.views(id) : undefined;
    return sessionView(await deps.live.hydrate(await deps.store.get(id)), deps.resolve, list);
  };
  // Conversations of a table and the combat chat's clear, before the table's own routes.
  const chatRoutes = chatsApi({
    store: deps.store,
    turns: deps.turns,
    live: deps.live,
    chats: deps.chats,
    combatModel: async () => LIVE_MODELS[(await defaultModelsOf(deps)).combat],
  });
  return async (request: Request): Promise<Response | null> => {
    const url = new URL(request.url);
    if (
      !url.pathname.startsWith("/api/cockpit/") &&
      url.pathname !== sessionsRoute
    )
      return null;
    try {
      if (url.pathname === sessionsRoute && request.method === "GET")
        return json(await deps.store.list());
      if (url.pathname === sessionsRoute && request.method === "POST") {
        const input = asObject(await body(request));
        // Claude is the only provider: a request for another one is refused.
        if (input.provider !== undefined && input.provider !== deps.provider)
          throw new StoreError("Provider non valido");
        if (
          typeof input.title !== "string" ||
          input.title.length < 1 ||
          input.title.length > 200
        )
          throw new StoreError("Titolo non valido");
        const defaults = await defaultModelsOf(deps);
        const session = await deps.store.create({
          title: input.title,
          provider: deps.provider,
          model: liveModelOf(input.model, defaults.live),
        });
        // The session opens the framework's live session (or joins the one already open).
        await deps.live.ensure(session.id).catch(() => {});
        return json(await viewOf(session.id), 201);
      }
      const match = url.pathname.match(
        /^\/api\/cockpit\/sessions\/([^/]+)(?:\/(.*))?$/,
      );
      if (match) {
        const id = decodeURIComponent(match[1]!);
        const route = match[2] || "";
        const conversation = await chatRoutes(id, route, request);
        if (conversation) return conversation;
        // A conversation refuses the table's routes that a fight chat can take.
        const refuseConversation = async (sessionId: string) => {
          if ((await deps.store.get(sessionId)).kind === "chat")
            throw new StoreError("Non disponibile in una conversazione", 409);
        };
        // Table-only routes: a combat thread and a conversation refuse them.
        const refuseThread = async (sessionId: string) => {
          const kind = (await deps.store.get(sessionId)).kind;
          if (kind === "combat")
            throw new StoreError("Non disponibile nella chat dello scontro", 409);
          if (kind === "chat")
            throw new StoreError("Non disponibile in una conversazione", 409);
        };
        if (route === "" && request.method === "GET")
          return json(await viewOf(id));
        if (route === "" && request.method === "PATCH") {
          const target = await deps.store.get(id);
          if (target.kind === "chat")
            throw new StoreError("Non disponibile in una conversazione", 409);
          const input = asObject(await body(request));
          const model = liveModelOf(input.model, "haiku");
          // The table's model is the only one: every conversation answers with it at its next turn.
          await deps.store.setProviderSession(id, { model });
          return json(await viewOf(id));
        }
        if (route === "" && request.method === "DELETE") {
          const target = await deps.store.get(id);
          if (target.kind === "chat")
            throw new StoreError("Non disponibile in una conversazione", 409);
          // A table cannot go while any of its conversations answers.
          const family = [target, ...(await deps.store.children(id))];
          if (family.some((session) => deps.turns.isBusy(session.id)))
            throw new StoreError("Sessione con turno in esecuzione", 409);
          await deps.store.delete(id);
          return json({ ok: true });
        }
        if (route === "events" && request.method === "GET") {
          const last =
            request.headers.get("last-event-id") ||
            url.searchParams.get("lastEventId");
          await deps.store.get(id);
          return deps.bus.subscribe(id, last, async () => ({
            type: "snapshot",
            session: await viewOf(id),
          }));
        }
        if (route === "agent/reset" && request.method === "POST") {
          // A new live game or a page refresh: the assistant starts a new conversation.
          // The chat and the state of the session stay as they are. Past conversations are not touched.
          const family = [await deps.store.get(id), ...(await deps.store.children(id))];
          let reset = false;
          for (const session of family) {
            if (session.archivedAt || deps.turns.isBusy(session.id)) continue;
            reset = true;
            if (session.providerSessionId)
              await deps.store.setProviderSession(session.id, { providerSessionId: undefined });
          }
          return json({ ok: true, reset });
        }
        if (route === "combat/thread" && request.method === "POST") {
          // A conversation has no fight chat of its own: refused before anything is created.
          await refuseConversation(id);
          const defaults = await defaultModelsOf(deps);
          return json({
            threadId: await deps.live.combatThread(id, LIVE_MODELS[defaults.combat]),
          });
        }
        if (route === "messages" && request.method === "POST") {
          const input = asObject(await body(request));
          if (
            typeof input.text !== "string" ||
            input.text.length < 1 ||
            input.text.length > 8000
          )
            throw new StoreError(
              "Il messaggio deve contenere da 1 a 8000 caratteri",
            );
          if (
            input.clientId !== undefined &&
            (typeof input.clientId !== "string" || input.clientId.length > 200)
          )
            throw new StoreError("clientId non valido");
          const target = await deps.store.get(id);
          if (!target.kind || target.kind === "table")
            throw new StoreError("Scrivi in una conversazione del tavolo", 409);
          if (target.kind === "combat" && !(await deps.live.isOpenThread(target)))
            throw new StoreError("Lo scontro è finito: la sua chat è chiusa", 409);
          if (target.archivedAt)
            throw new StoreError("La conversazione è chiusa", 409);
          return json(
            await deps.turns.submit(
              id,
              input.text,
              input.clientId as string | undefined,
            ),
            202,
          );
        }
        const cancel = route.match(/^turns\/([^/]+)\/cancel$/);
        if (cancel && request.method === "POST") {
          const target = await deps.store.get(id);
          if (!target.kind || target.kind === "table")
            throw new StoreError("Scrivi in una conversazione del tavolo", 409);
          await deps.turns.cancel(id, decodeURIComponent(cancel[1]!));
          return json({ ok: true });
        }
        if (route === "actions" && request.method === "POST") {
          await refuseThread(id);
          const input = asObject(await body(request));
          if (
            !Array.isArray(input.actions) ||
            input.actions.length < 1 ||
            input.actions.length > 20
          )
            throw new StoreError("Sono richieste da 1 a 20 azioni");
          let actions: CockpitAction[];
          try {
            actions = input.actions.map(parseAction);
          } catch (error) {
            if (error instanceof ActionError) throw error;
            throw new StoreError("Azioni non valide");
          }
          if (deps.categories && deps.maps && deps.archive) {
            const manual: ManualCardDeps = {
              categories: deps.categories,
              maps: deps.maps,
              archive: deps.archive,
            };
            actions = actions.map((action) => normalizeManualAction(action, manual));
          }
          // One group for the whole request: each action joins the group of the one before.
          let last: Awaited<ReturnType<CockpitLive["apply"]>> | undefined;
          for (const action of actions)
            last = await deps.live.apply(id, action, {
              origin: "dm",
              ...(last ? { groupId: last.group.id } : {}),
            });
          return json({
            revision: last!.session.revision,
            group: last!.group,
          });
        }
        if (route === "files" && request.method === "POST") {
          await refuseThread(id);
          const length = Number(request.headers.get("content-length") || 0);
          if (length > MAX_IMAGE_BYTES)
            throw new StoreError("Immagine troppo grande", 413);
          const bytes = new Uint8Array(await request.arrayBuffer());
          if (bytes.byteLength > MAX_IMAGE_BYTES)
            throw new StoreError("Immagine troppo grande", 413);
          const name = await deps.store.saveFile(
            id,
            bytes,
            request.headers.get("content-type") || "",
          );
          return json({ name }, 201);
        }
        const file = route.match(/^files\/([^/]+)$/);
        if (file && request.method === "GET") {
          await refuseThread(id);
          const name = decodeURIComponent(file[1]!);
          const path = await deps.store.filePath(id, name);
          const extension = name.split(".").pop() || "";
          return new Response(await readFile(path), {
            headers: {
              "Content-Type":
                IMAGE_TYPES[extension] || "application/octet-stream",
              "X-Content-Type-Options": "nosniff",
              "Cache-Control": "private, max-age=31536000, immutable",
            },
          });
        }
        if (route === "undo" && request.method === "POST") {
          await refuseThread(id);
          const input = asObject(await body(request));
          if (typeof input.groupId !== "string")
            throw new StoreError("groupId non valido");
          const session = await deps.store.undo(id, input.groupId);
          return json({ revision: session.revision });
        }
        if (route === "layout" && request.method === "POST") {
          await refuseThread(id);
          const input = asObject(await body(request));
          if (
            !Array.isArray(input.items) ||
            input.items.length < 1 ||
            input.items.length > 300
          )
            throw new StoreError("Sono richiesti da 1 a 300 elementi");
          const session = await deps.store.layout(
            id,
            input.items as LayoutItem[],
          );
          return json({ revision: session.revision });
        }
      }
      if (url.pathname === "/api/cockpit/runtime" && request.method === "GET") {
        const sessionId = url.searchParams.get("sessionId") || undefined;
        return json(await deps.turns.runtime(sessionId));
      }
      if (url.pathname === "/api/cockpit/images" && request.method === "GET") {
        const kind = url.searchParams.get("kind");
        if (kind !== "map" && kind !== "battlemap" && kind !== "image")
          throw new StoreError("Tipo di immagine non valido");
        const rawQuery = url.searchParams.get("q") ?? "";
        if (rawQuery.length > 300) throw new StoreError("Ricerca troppo lunga");
        const query = rawQuery.trim();
        // An image also lists the item cards, which the picker shows as images.
        const pool = (deps.images?.() ?? []).filter((image) =>
          kind === "image"
            ? image.kind === "image" || image.kind === "card"
            : image.kind === kind,
        );
        const ranked = query
          ? searchImages(pool, query)
          : [...pool].sort((a, b) => a.title.localeCompare(b.title));
        return json({
          images: ranked.slice(0, 30).map((image) => ({
            path: image.path,
            title: image.title,
            kind: image.kind === "card" ? "image" : image.kind,
            area: image.area,
            audience: image.audience,
          })),
        });
      }
      return json({ error: "Route cockpit inesistente" }, 404);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
