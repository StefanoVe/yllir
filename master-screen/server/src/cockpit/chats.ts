import type {
  ChatMessage,
  ChatView,
  CockpitEvent,
  CockpitSession,
  PastChat,
} from "../../../shared/src/cockpit-types.js";
import { titleFromText } from "../chat/store.js";
import { convertTable } from "./chats-convert.js";
import { StoreError, type CockpitStore } from "./store.js";
import type { TurnManager } from "./turns.js";

/** The name of a conversation: its first master message, as the home chat names one. "" until then. */
export function chatTitle(messages: ChatMessage[]): string {
  const first = messages.find((m) => m.role === "dm");
  return first ? titleFromText(first.text) : "";
}

export function chatView(chat: CockpitSession): ChatView {
  return {
    id: chat.id,
    title: chatTitle(chat.messages),
    createdAt: chat.createdAt,
    messages: chat.messages,
    turns: chat.turns,
  };
}

export interface CockpitChatsDeps {
  store: CockpitStore;
  ready?: () => Promise<void>;
  /** Closes a conversation for new messages while it is cleared or closed (see TurnManager.withClosed). */
  turns?: Pick<TurnManager, "withClosed" | "isBusy">;
  /** Sends the `chats` event of a table to its stream. */
  publish?: (tableId: string, event: CockpitEvent) => void;
}

const notFound = () => new StoreError("Conversazione non trovata", 404);
const now = () => new Date().toISOString();

export class CockpitChats {
  private store: CockpitStore;
  private ready?: () => Promise<void>;
  private turns?: Pick<TurnManager, "withClosed" | "isBusy">;
  private publish?: (tableId: string, event: CockpitEvent) => void;
  private queues = new Map<string, Promise<unknown>>();
  /** Tables whose tabs were checked in this process. */
  private checked = new Set<string>();

  constructor(deps: CockpitChatsDeps) {
    this.store = deps.store;
    this.ready = deps.ready;
    this.turns = deps.turns;
    this.publish = deps.publish;
  }

  /** Open conversations of a table, after conversion and repair. */
  async ensureTabs(tableId: string): Promise<string[]> {
    return this.run(tableId, () => this.ensureLocked(tableId));
  }

  /** Open conversations of a table as the screen receives them, in tab order. */
  async views(tableId: string): Promise<ChatView[]> {
    return this.run(tableId, async () => {
      const tabs = await this.ensureLocked(tableId);
      const chats = await Promise.all(tabs.map((id) => this.store.get(id)));
      return chats.map(chatView);
    });
  }

  /** Opens an empty conversation, last in the strip. */
  async open(tableId: string): Promise<ChatView> {
    return this.run(tableId, async () => {
      const tabs = await this.ensureLocked(tableId);
      const chat = await this.create(await this.table(tableId));
      const next = [...tabs, chat.id];
      await this.store.setTabs(tableId, next);
      const opened = chatView(chat);
      this.emit(tableId, { type: "chats", tabs: next, opened });
      return opened;
    });
  }

  /**
   * Archives the conversation and puts an empty one in its place, in the same tab. An empty
   * conversation is kept as it is.
   */
  async clear(tableId: string, chatId: string, stop = false): Promise<{ tabs: string[]; chat: ChatView }> {
    return this.run(tableId, async () => {
      const tabs = await this.ensureLocked(tableId);
      await this.openChat(tableId, chatId, tabs);
      return this.closed(chatId, stop, async () => {
        const old = await this.store.get(chatId);
        if (old.messages.length === 0) return { tabs, chat: chatView(old) };
        const fresh = await this.create(await this.table(tableId));
        const next = tabs.map((id) => (id === chatId ? fresh.id : id));
        await this.store.setTabs(tableId, next);
        await this.store.patchChat(chatId, { archivedAt: now(), recall: undefined });
        const opened = chatView(fresh);
        this.emit(tableId, { type: "chats", tabs: next, opened, replaced: { from: chatId, to: fresh.id } });
        return { tabs: next, chat: opened };
      });
    });
  }

  /**
   * Takes the conversation out of the strip. With messages it is archived; an empty one is
   * deleted. Closing the last tab opens an empty conversation in its place, unless it is empty
   * already: then nothing changes.
   */
  async close(tableId: string, chatId: string, stop = false): Promise<{ tabs: string[]; chat?: ChatView }> {
    return this.run(tableId, async () => {
      const tabs = await this.ensureLocked(tableId);
      await this.openChat(tableId, chatId, tabs);
      return this.closed(chatId, stop, async () => {
        const old = await this.store.get(chatId);
        const rest = tabs.filter((id) => id !== chatId);
        const empty = old.messages.length === 0;
        if (rest.length === 0 && empty) return { tabs };
        if (rest.length === 0) {
          const fresh = await this.create(await this.table(tableId));
          await this.store.setTabs(tableId, [fresh.id]);
          await this.store.patchChat(chatId, { archivedAt: now(), recall: undefined });
          const opened = chatView(fresh);
          this.emit(tableId, { type: "chats", tabs: [fresh.id], opened, replaced: { from: chatId, to: fresh.id } });
          return { tabs: [fresh.id], chat: opened };
        }
        await this.store.setTabs(tableId, rest);
        if (empty) await this.store.delete(chatId);
        else await this.store.patchChat(chatId, { archivedAt: now(), recall: undefined });
        this.emit(tableId, { type: "chats", tabs: rest });
        return { tabs: rest };
      });
    });
  }

  /** The archived conversations of a table that hold a message, newest first. */
  async past(tableId: string): Promise<PastChat[]> {
    return this.run(tableId, async () => {
      await this.ensureLocked(tableId);
      return (await this.store.children(tableId))
        .filter((chat) => chat.archivedAt && chat.messages.length > 0)
        .sort((a, b) => b.archivedAt!.localeCompare(a.archivedAt!))
        .map((chat) => ({
          id: chat.id,
          kind: chat.kind as "chat" | "combat",
          title: chatTitle(chat.messages),
          archivedAt: chat.archivedAt!,
          messageCount: chat.messages.length,
        }));
    });
  }

  /** An archived conversation, to read. */
  async pastChat(tableId: string, chatId: string): Promise<ChatView> {
    return this.run(tableId, async () => {
      await this.ensureLocked(tableId);
      const chat = await this.childOf(tableId, chatId, true);
      if (!chat.archivedAt) throw notFound();
      return chatView(chat);
    });
  }

  /** Puts an archived conversation back as the last tab. A combat chat stays read-only. */
  async reopen(tableId: string, chatId: string): Promise<{ tabs: string[]; chat: ChatView }> {
    return this.run(tableId, async () => {
      const tabs = await this.ensureLocked(tableId);
      const chat = await this.childOf(tableId, chatId, true);
      if (chat.kind === "combat")
        throw new StoreError("La chat di uno scontro si può solo leggere", 409);
      if (!chat.archivedAt) throw new StoreError("La conversazione è già aperta", 409);
      const reopened = await this.store.patchChat(chatId, { archivedAt: undefined, recall: true });
      const next = [...tabs, chatId];
      await this.store.setTabs(tableId, next);
      const opened = chatView(reopened);
      this.emit(tableId, { type: "chats", tabs: next, opened });
      return { tabs: next, chat: opened };
    });
  }

  /** Deletes an archived conversation for good. An open one must be closed first. */
  async remove(tableId: string, chatId: string): Promise<void> {
    return this.run(tableId, async () => {
      await this.ensureLocked(tableId);
      const chat = await this.childOf(tableId, chatId, true);
      if (!chat.archivedAt)
        throw new StoreError("La conversazione è aperta: chiudila prima di eliminarla", 409);
      await this.store.delete(chatId);
    });
  }

  /** Same pattern as CockpitStore.enqueue: one task at a time per table. Helpers below never take it. */
  private async run<T>(tableId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(tableId) || Promise.resolve();
    const current = prev.catch(() => {}).then(fn);
    this.queues.set(tableId, current);
    try {
      return await current;
    } finally {
      if (this.queues.get(tableId) === current) this.queues.delete(tableId);
    }
  }

  private async table(tableId: string): Promise<CockpitSession> {
    const session = await this.store.get(tableId);
    if (session.kind && session.kind !== "table")
      throw new StoreError("Non è una sessione del tavolo", 400);
    return session;
  }

  /** A child of the table of the given kind (a chat, or a combat chat too). Any other id is not found. */
  private async childOf(tableId: string, chatId: string, combatToo = false): Promise<CockpitSession> {
    const found = await this.store.get(chatId).catch(() => undefined);
    const kinds = combatToo ? ["chat", "combat"] : ["chat"];
    if (!found || found.parentId !== tableId || !kinds.includes(found.kind ?? "")) throw notFound();
    return found;
  }

  /** An open conversation of the table: listed in its tabs. */
  private async openChat(tableId: string, chatId: string, tabs: string[]): Promise<CockpitSession> {
    if (!tabs.includes(chatId)) throw notFound();
    return this.childOf(tableId, chatId);
  }

  /** Runs fn while the conversation takes no new message; a busy one needs stop. */
  private closed<T>(chatId: string, stop: boolean, fn: () => Promise<T>): Promise<T> {
    return this.turns ? this.turns.withClosed(chatId, { stop }, fn) : fn();
  }

  private emit(tableId: string, event: CockpitEvent) {
    this.publish?.(tableId, event);
  }

  private async ensureLocked(tableId: string): Promise<string[]> {
    let table = await this.table(tableId);
    if (table.tabs === undefined) {
      await this.ready?.();
      await convertTable(this.store, tableId);
      table = await this.table(tableId);
    } else if (this.checked.has(tableId)) {
      return table.tabs;
    }

    const current = table.tabs ?? [];
    const children = await this.store.children(tableId, "chat");
    const open = new Map(children.filter((c) => !c.archivedAt).map((c) => [c.id, c]));
    const kept: string[] = [];
    for (const id of current) {
      if (open.has(id) && !kept.includes(id)) kept.push(id);
    }
    const listed = new Set(kept);
    const unlisted = [...open.values()]
      .filter((c) => !listed.has(c.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    // An empty conversation nobody lists was created by a crash before its tab was saved: it goes.
    for (const chat of unlisted) if (chat.messages.length === 0) await this.store.delete(chat.id);
    let tabs = [...kept, ...unlisted.filter((c) => c.messages.length > 0).map((c) => c.id)];
    if (tabs.length === 0) tabs = [(await this.create(table)).id];

    if (!sameList(tabs, current)) await this.store.setTabs(tableId, tabs);
    this.checked.add(tableId);
    return tabs;
  }

  /** Creates an empty conversation of the table. */
  private async create(table: CockpitSession): Promise<CockpitSession> {
    return this.store.create({
      title: "",
      provider: table.provider,
      model: table.model,
      kind: "chat",
      parentId: table.id,
    });
  }
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
