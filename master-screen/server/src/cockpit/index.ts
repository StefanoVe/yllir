// Cockpit server: the live table's session store, event bus, turns, tools and MCP endpoint,
// wired to the host through the ports (ports.ts) and to the framework through `framework`.
// Claude is the only provider.
import { CockpitBus } from "./bus.js";
import { CockpitStore } from "./store.js";
import { createResolver, type TrackCache } from "./resolvers.js";
import { createAssetIndex } from "./asset-index.js";
import { createCockpitTools } from "./tools.js";
import { LayoutsStore } from "./layouts-store.js";
import { TurnTokens, mcpHandler } from "./mcp.js";
import { TurnManager } from "./turns.js";
import { cockpitApi } from "./api.js";
import { sessionView, stateView } from "./view.js";
import { CockpitChats } from "./chats.js";
import type { Resolver } from "./view.js";
import type { Provider } from "./providers/provider.js";
import type { CockpitPorts, ImageAsset, MapAsset, PlotGraph } from "./ports.js";
import type { CockpitSession, ProviderId } from "../../../shared/src/cockpit-types.js";
import { CockpitLive } from "./live.js";
import { unavailableFramework, type CockpitFramework } from "./framework.js";
import { readCampaignConfig, type CampaignConfig } from "./campaign-config.js";
import { buildCombatSystemPrompt, buildSystemPrompt } from "./prompt.js";
import type { SheetDeps } from "./authoring.js";
import { CardInterpreter } from "./card-interpreter.js";
import { LIVE_MODELS, type LiveModelChoice } from "./providers/claude.js";

export interface CreateCockpitOptions {
  /** Campaign folder: the sheets are written under it, and the store's default container. */
  root: string;
  /** Where the sessions are stored, e.g. <campaign>/.campaign/state/live/cockpit. */
  sessionsRoot: string;
  /** Loopback port of this server: the MCP URL handed to the provider is built from it. */
  port: number;
  provider: Provider;
  ports: CockpitPorts;
  /** Ledger, combat and engine. Without it every ledger, combat and sheet call answers "not supported". */
  framework?: CockpitFramework;
  /** Language and game system for the prompt. Read from campaign.yaml under `root` when omitted. */
  campaign?: CampaignConfig;
  /** Default models of the live table and of combat. Haiku for both when omitted. */
  defaultModels?: () => Promise<{ live: LiveModelChoice; combat: LiveModelChoice }>;
}

export function createCockpit(options: CreateCockpitOptions) {
  const { ports } = options;
  const framework = options.framework ?? unavailableFramework();
  const campaign = options.campaign ?? readCampaignConfig(options.root);
  const bus = new CockpitBus();
  let resolve: Resolver = () => ({ title: "" });
  let live: CockpitLive;
  // State events are published in order: each one waits for the previous, because the
  // ledger and combat are filled from the framework before they are sent.
  let publishing: Promise<void> = Promise.resolve();
  const publishState = (session: CockpitSession, group?: CockpitSession["history"][number]) => {
    publishing = publishing
      .then(async () => {
        const full = await live.hydrate(session);
        bus.publish(session.id, {
          type: "state",
          revision: session.revision,
          state: stateView(full.state, resolve, session.id),
          history: session.history,
          ...(group ? { group } : {}),
        });
      })
      .catch((error: unknown) => console.error("[cockpit] stato:", error));
  };
  const layouts = new LayoutsStore(options.root, { sessionsRoot: options.sessionsRoot });
  const store = new CockpitStore(options.root, {
    sessionsRoot: options.sessionsRoot,
    onChange(session, change) {
      // A conversation of a table: its messages and turns reach the table's stream, tagged
      // with the conversation. Its state and deletion stay silent there (contracts/api.md).
      if (session.kind === "chat" && session.parentId) {
        if (change.kind === "message")
          bus.publish(session.parentId, { type: "message", message: change.message, chatId: session.id });
        else if (change.kind === "turn")
          bus.publish(session.parentId, { type: "turn", turn: change.turn, chatId: session.id });
        return;
      }
      if (change.kind === "state") publishState(session, change.group);
      else if (change.kind === "message")
        bus.publish(session.id, { type: "message", message: change.message });
      else if (change.kind === "turn")
        bus.publish(session.id, { type: "turn", turn: change.turn });
      else bus.publish(session.id, { type: "deleted" });
    },
  });
  /**
   * The view of any session as the screen receives it. A table carries its open conversations;
   * the conversations are read (and converted, once) before the table, so the table is read after.
   */
  const tableView = async (id: string) => {
    const head = await store.get(id);
    if (head.kind && head.kind !== "table")
      return sessionView(await live.hydrate(head), resolve);
    const list = await chats.views(id);
    return sessionView(await live.hydrate(await store.get(id)), resolve, list);
  };
  live = new CockpitLive(store, framework, ports.battle);
  // A fight's chat that is replaced publishes the table's state, like any other change.
  live.setPublish((tableId) => {
    store
      .get(tableId)
      .then(publishState)
      .catch((error: unknown) => console.error("[cockpit] stato:", error));
  });
  const tracks: TrackCache = new Map();
  // Fill the track cache from the whole library whenever it (re)loads, so music
  // cards keep their titles across server restarts.
  let libraryVersion = -1;
  ports.music.subscribe?.((state) => {
    if (state.phase !== "ready" || state.libraryVersion === libraryVersion)
      return;
    libraryVersion = state.libraryVersion ?? libraryVersion;
    ports.music
      .library()
      .then((all) => {
        for (const track of all) tracks.set(track.id, track);
      })
      .catch((error) => console.error("[cockpit] libreria musicale:", error));
  });
  const assets = createAssetIndex({
    version: () => ports.archive.version(),
    docs: () => ports.archive.docs.values(),
    listMaps: (docs) => ports.listMaps(docs),
    listImages: (docs, maps) => ports.listImages(docs, maps),
    // An image card resolved before the index was ready shows as missing: republish it.
    onChange: () => republishAll(),
  });
  const maps = assets.maps;
  const images = assets.images;
  let plotVersion = "";
  let plotGraph: PlotGraph = ports.buildPlotGraph(ports.archive.docs.values());
  const getPlotGraph = () => {
    if (plotVersion !== ports.archive.version()) {
      plotGraph = ports.buildPlotGraph(ports.archive.docs.values());
      plotVersion = ports.archive.version();
    }
    return plotGraph;
  };
  resolve = createResolver({
    archive: ports.archive,
    maps,
    images,
    tracks,
  });
  const sheetsFor = (sessionId: string): SheetDeps => ({
    root: options.root,
    categories: ports.categories,
    framework,
    docs: () => ports.archive.docs,
    language: campaign.language,
    refresh: () => ports.archive.refresh(),
    created: async () => (await store.sideGet(sessionId)).sheets,
    remember: async (sheet) => {
      await store.sideUpdate(sessionId, (side) => ({
        ...side,
        sheets: [...side.sheets.filter((item) => item.path !== sheet.path), sheet],
      }));
    },
  });
  const tools = createCockpitTools({
    store,
    archive: ports.archive,
    maps,
    images,
    tracks,
    getPlotGraph,
    resolve,
    bus,
    music: ports.music,
    categories: ports.categories,
    live,
    sheets: sheetsFor,
    battle: ports.battle,
    layouts,
  });
  const tokens = new TurnTokens();
  const mcp = mcpHandler({ tokens, tools });
  const mcpUrl = `http://127.0.0.1:${options.port}/mcp/cockpit`;
  const providerId: ProviderId = "claude";
  const providers: Partial<Record<ProviderId, Provider>> = {
    [providerId]: options.provider,
  };
  const turns = new TurnManager({
    store,
    bus,
    providers,
    tokens,
    resolve,
    getPlotGraph,
    mcpUrl,
    systemPrompt: buildSystemPrompt({
      language: campaign.language,
      systemName: campaign.systemName,
    }),
    combatSystemPrompt: buildCombatSystemPrompt({
      language: campaign.language,
      systemName: campaign.systemName,
    }),
    hydrate: (session) => live.hydrate(session),
    combatRules: async () => (await ports.battle?.rules?.()) ?? { conditions: [], durations: [], turnOrder: 'initiative' },
  });
  // Conversations: a clear or close waits for the answer to stop through the turns.
  const chats = new CockpitChats({
    store,
    ready: () => turns.ready(),
    turns,
    publish: (tableId, event) => bus.publish(tableId, event),
  });
  const api = cockpitApi({
    store,
    turns,
    bus,
    resolve,
    live,
    chats,
    tableView,
    provider: providerId,
    defaultModels: options.defaultModels,
    categories: ports.categories,
    maps,
    archive: ports.archive,
    images,
  });
  // Republishes every session's state (a change from the terminal, or a card that arrived).
  const republishAll = () => {
    void store
      .list()
      .then((sessions) => Promise.all(sessions.map((item) => store.get(item.id))))
      .then((sessionsNow) => sessionsNow.forEach((session) => publishState(session)))
      .catch(() => {});
  };
  // A change made from the terminal (session log, combat) shows on the desk at once.
  const unwatch = framework.watch?.(republishAll);
  // Action cards of the creatures of a fight: a cheap model per sheet, published as they arrive.
  const cards = new CardInterpreter({
    provider: options.provider,
    tokens,
    mcpUrl,
    battle: ports.battle,
    model: LIVE_MODELS.haiku,
    language: campaign.language,
    systemName: campaign.systemName,
    onChange: republishAll,
    log: (message) => console.error("[cockpit] " + message),
  });
  live.setCards(cards);
  return {
    /** SSE of one session, for the per-tab live stream. */
    async events(sessionId: string, lastEventId: string | null) {
      await store.get(sessionId);
      return bus.subscribe(sessionId, lastEventId, async () => ({
        type: "snapshot" as const,
        session: await tableView(sessionId),
      }));
    },
    async handle(request: Request): Promise<Response | null> {
      const url = new URL(request.url);
      if (url.pathname === "/mcp/cockpit") return mcp(request);
      return api(request);
    },
    /** Cancels the running and queued turns of every session; the table keeps working afterwards. */
    cancelAllTurns: () => turns.cancelAll(),
    async close() {
      unwatch?.();
      cards.close();
      await turns.close();
      tokens.close();
      bus.close();
      await store.close();
      await options.provider.close().catch(() => {});
    },
  };
}

export type Cockpit = ReturnType<typeof createCockpit>;
