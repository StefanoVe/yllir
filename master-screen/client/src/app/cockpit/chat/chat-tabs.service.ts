import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";
import { CockpitRequestError, CockpitService } from "../cockpit.service";
import { I18n } from "../../i18n";
import { ChatSource, type ChatThreadView } from "./chat-source";
import type { ChatMessage, ChatView, PastChat, Turn } from "@shared/cockpit-types";

const STORAGE_KEY = "yllir.cockpit.chat-tabs";
const READ_KEY = "yllir.cockpit.chat-read";
const TITLE_MAX_CHARS = 60;

/** What a tab shows while the page does not show it: working, a new answer, or a new error. */
export type ChatState = "working" | "answer" | "error";

/** The last finished answer the master has seen, per table and conversation ("" when none yet). */
type ReadMap = Record<string, Record<string, string>>;

/** The remembered conversation per table; a missing or malformed value counts as empty. */
function readChoices(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, chatId]) => typeof chatId === "string"),
    ) as Record<string, string>;
  } catch {
    return {};
  }
}

/** The read marks in browser storage; a missing or malformed value counts as empty. */
function readReads(): ReadMap {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(READ_KEY) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const reads: ReadMap = {};
    for (const [tableId, chats] of Object.entries(value)) {
      if (!chats || typeof chats !== "object" || Array.isArray(chats)) continue;
      reads[tableId] = Object.fromEntries(
        Object.entries(chats).filter(([, messageId]) => typeof messageId === "string"),
      ) as Record<string, string>;
    }
    return reads;
  } catch {
    return {};
  }
}

function writeReads(reads: ReadMap) {
  try {
    localStorage.setItem(READ_KEY, JSON.stringify(reads));
  } catch {
    /* storage unavailable */
  }
}

/** The server's title rule (titleFromText in the server's chat store): one line, cut at 60 characters. */
export function titleFromText(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(collapsed);
  if (chars.length <= TITLE_MAX_CHARS) return collapsed;
  return `${chars.slice(0, TITLE_MAX_CHARS).join("")}…`;
}

/** The last answer of the assistant that is not still being written. */
function lastFinished(chat: ChatView): ChatMessage | null {
  for (let i = chat.messages.length - 1; i >= 0; i--) {
    const message = chat.messages[i]!;
    if (message.role === "agent" && message.status !== "streaming") return message;
  }
  return null;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The table's chat: the conversation selected in the tab strip. The chat components talk to
 * it as to any ChatSource; the messages, turns and requests are those of the selected conversation.
 */
@Injectable({ providedIn: "root" })
export class ChatTabsService extends ChatSource {
  private readonly cockpit = inject(CockpitService);
  private readonly i18n = inject(I18n);
  readonly chats = computed<ChatView[]>(() => this.cockpit.session()?.chats ?? []);
  /** The choice per table, by table id. */
  private readonly choices = signal<Record<string, string>>(readChoices());
  /** A close this page started and has not had answered: the tab that takes the place of the closed one, chosen before the request. */
  private readonly closing = signal<{ tableId: string; closed: string; neighbour: string | null } | null>(null);
  /**
   * The selected conversation, derived only from what is known at once: the remembered one; else the
   * page's own replacement; else the neighbour of a close in progress; else the first. Never a first tab
   * that a change of the page is about to replace.
   */
  readonly selectedId = computed<string | null>(() => {
    const chats = this.chats();
    const tableId = this.cockpit.session()?.id;
    const remembered = tableId ? this.choices()[tableId] : undefined;
    if (remembered && chats.some((chat) => chat.id === remembered)) return remembered;
    const replaced = this.cockpit.replaced();
    if (remembered && replaced?.from === remembered && chats.some((chat) => chat.id === replaced.to))
      return replaced.to;
    const closing = this.closing();
    if (
      remembered &&
      closing &&
      closing.tableId === tableId &&
      closing.closed === remembered &&
      closing.neighbour &&
      chats.some((chat) => chat.id === closing.neighbour)
    )
      return closing.neighbour;
    return chats[0]?.id ?? null;
  });
  private readonly selectedChat = computed<ChatView | null>(
    () => this.chats().find((chat) => chat.id === this.selectedId()) ?? null,
  );
  /** Same object while the selected conversation is the same object: another tab's change does not re-render this one. */
  override readonly session = computed<ChatThreadView | null>(() => {
    const chat = this.selectedChat();
    return chat ? { id: chat.id, messages: chat.messages, turns: chat.turns } : null;
  });
  override readonly chatError = this.cockpit.chatError;
  /** The page's last replacement of an emptied conversation: the page's own, set by a clear answer or by the table's event. */
  override readonly replacement = this.cockpit.replaced;
  /** The last selected conversation and the last replacement handled, to follow a replaced tab once. */
  private lastSelected: string | null = null;
  private lastReplaced: unknown = null;
  /** Counts the selections made, so an answer does not move a tab the master picked meanwhile. */
  private selections = 0;
  /** The page shows the selected conversation: the panel is open, the phone shows the chat, the window is visible. Set by the cockpit. */
  readonly visible = signal(false);
  private readonly reads = signal<ReadMap>(readReads());
  /** What each tab shows, by conversation id. A tab with nothing to show is absent. */
  readonly states = computed<Record<string, ChatState>>(() => {
    const tableId = this.cockpit.session()?.id;
    const marks = (tableId && this.reads()[tableId]) || {};
    const selected = this.selectedId();
    const out: Record<string, ChatState> = {};
    for (const chat of this.chats()) {
      if (this.visible() && chat.id === selected) continue;
      if (chat.turns.some((turn) => turn.status === "running" || turn.status === "queued")) {
        out[chat.id] = "working";
        continue;
      }
      // A conversation without a mark is not synced yet: it is shown as read, never as new.
      if (!Object.hasOwn(marks, chat.id)) continue;
      const last = lastFinished(chat);
      if (!last || last.id === marks[chat.id]) continue;
      if (last.status === "error") out[chat.id] = "error";
      else if (last.status === "complete") out[chat.id] = "answer";
    }
    return out;
  });
  /** Some tab shows a mark: the folded panel's mark counts every tab. */
  readonly attention = computed(() => Object.keys(this.states()).length > 0);
  /** One text per new answer in a hidden tab, for the polite live region. */
  readonly announcement = signal("");
  private readonly announced = new Set<string>();
  private announceToggle = false;
  private primedTable: string | null = null;

  constructor() {
    super();
    // A conversation seen for the first time in this browser counts as read up to its last answer.
    effect(() => {
      const tableId = this.cockpit.session()?.id ?? null;
      const chats = this.chats();
      untracked(() => this.syncReads(tableId, chats));
    });
    // The selected conversation is read while the page shows it.
    effect(() => {
      const id = this.selectedId();
      const visible = this.visible();
      const chat = this.selectedChat();
      untracked(() => {
        if (!id || !visible || !chat) return;
        const last = lastFinished(chat)?.id ?? "";
        if (this.readOf(id) !== last) this.markRead(id, last);
      });
    });
    effect(() => {
      const tableId = this.cockpit.session()?.id ?? null;
      const states = this.states();
      untracked(() => {
        const chats = this.chats();
        // Answers already there when the table is shown are read, not announced: only those that finish while the page is open are.
        if (tableId !== this.primedTable) {
          this.primedTable = tableId;
          for (const chat of chats) {
            const last = lastFinished(chat);
            if (last) this.announced.add(last.id);
          }
        }
        for (const chat of chats) {
          if (states[chat.id] !== "answer") continue;
          const last = lastFinished(chat);
          if (!last || this.announced.has(last.id)) continue;
          this.announced.add(last.id);
          const text = this.i18n.t("liveAgent.tabs.announce", { name: this.title(chat) });
          // A new announcement must change the text, or a live region does not read it again: a trailing no-break space alternates.
          this.announceToggle = !this.announceToggle;
          this.announcement.set(this.announceToggle ? `${text}\u00A0` : text);
        }
      });
    });
    effect(() => {
      const selected = this.selectedId();
      const replaced = this.cockpit.replaced();
      untracked(() => {
        const previous = this.lastSelected;
        this.lastSelected = selected;
        if (replaced && replaced !== this.lastReplaced) {
          this.lastReplaced = replaced;
          // Not again when the clear answer already selected it: one selection per replacement.
          if (replaced.from === previous && selected !== replaced.to) this.select(replaced.to);
        }
      });
    });
  }

  /** Selects an open conversation of the table and remembers it; an unknown id is ignored. */
  select(chatId: string) {
    const tableId = this.cockpit.session()?.id;
    if (!tableId || !this.chats().some((chat) => chat.id === chatId)) return;
    this.selections += 1;
    this.choices.update((choices) => ({ ...choices, [tableId]: chatId }));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.choices()));
    } catch {
      /* storage unavailable */
    }
  }

  /** The tab's name: the server's title, else the first message of the master, else "New conversation". */
  title(chat: ChatView): string {
    const own = chat.title?.trim();
    if (own) return own;
    const first = chat.messages.find((message) => message.role === "dm");
    return (first && titleFromText(first.text)) || this.i18n.t("liveAgent.tabs.untitled");
  }

  /** Opens an empty conversation at the end of the strip and selects it. A failure changes nothing. */
  async open(): Promise<void> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return;
    try {
      const chat = await this.cockpit.request<ChatView>(
        `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats`,
        { method: "POST" },
      );
      if (this.cockpit.session()?.id !== tableId) return;
      const current = this.cockpit.session();
      if (current && !current.chats?.some((c) => c.id === chat.id))
        this.cockpit.session.set({ ...current, chats: [...(current.chats ?? []), chat] });
      this.cockpit.chatError.set("");
      this.select(chat.id);
    } catch (error) {
      this.cockpit.chatError.set(this.i18n.t("liveAgent.tabs.openFailed", { reason: reasonOf(error) }));
    }
  }

  /**
   * Closes one conversation of the table; its messages stay in the past conversations. "busy" when
   * an answer is running or waiting and `stop` is not true: nothing changed then. When the closed
   * tab was selected, the tab that takes its place is selected.
   */
  async close(chatId: string, stop: boolean): Promise<"done" | "busy" | "failed"> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return "done";
    const ids = this.chats().map((chat) => chat.id);
    const index = ids.indexOf(chatId);
    const neighbour = ids[index + 1] ?? ids[index - 1] ?? null;
    const wasSelected = this.selectedId() === chatId;
    const selections = this.selections;
    if (wasSelected) this.closing.set({ tableId, closed: chatId, neighbour });
    try {
      const value = await this.cockpit.request<{ tabs: string[]; chat?: ChatView }>(
        `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/${encodeURIComponent(chatId)}/close`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stop }),
        },
      );
      if (this.cockpit.session()?.id !== tableId) return "done";
      this.applyClosed(chatId, value);
      this.cockpit.chatError.set("");
      if (wasSelected && this.selections === selections) {
        const target = neighbour && value.tabs.includes(neighbour) ? neighbour : (value.chat?.id ?? value.tabs[0]);
        if (target) this.select(target);
      }
      return "done";
    } catch (error) {
      if (error instanceof CockpitRequestError && error.code === "chat-busy") return "busy";
      this.cockpit.chatError.set(this.i18n.t("liveAgent.tabs.closeFailed", { reason: reasonOf(error) }));
      return "failed";
    } finally {
      this.closing.set(null);
    }
  }

  /** Drops the closed tab from the page, unless the page already lost it (the event came first). */
  private applyClosed(closedId: string, value: { tabs: string[]; chat?: ChatView }) {
    const current = this.cockpit.session();
    if (!current?.chats?.some((chat) => chat.id === closedId)) return;
    const known = new Map<string, ChatView>(current.chats.map((chat) => [chat.id, chat]));
    if (value.chat) known.set(value.chat.id, value.chat);
    const chats = value.tabs.flatMap((id) => {
      const chat = known.get(id);
      return chat ? [chat] : [];
    });
    this.cockpit.session.set({ ...current, chats });
  }

  private readOf(chatId: string): string | undefined {
    const tableId = this.cockpit.session()?.id;
    return tableId ? this.reads()[tableId]?.[chatId] : undefined;
  }

  private markRead(chatId: string, messageId: string) {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return;
    this.reads.update((reads) => ({
      ...reads,
      [tableId]: { ...(reads[tableId] ?? {}), [chatId]: messageId },
    }));
    writeReads(this.reads());
  }

  /** Keeps the marks of the table's own conversations: new ones start as read, vanished ones are dropped. */
  private syncReads(tableId: string | null, chats: ChatView[]) {
    if (!tableId) return;
    const current = this.reads()[tableId] ?? {};
    const next: Record<string, string> = {};
    let changed = false;
    for (const chat of chats) {
      if (Object.hasOwn(current, chat.id)) next[chat.id] = current[chat.id]!;
      else {
        next[chat.id] = lastFinished(chat)?.id ?? "";
        changed = true;
      }
    }
    if (Object.keys(current).length !== Object.keys(next).length) changed = true;
    if (!changed) return;
    this.reads.update((reads) => ({ ...reads, [tableId]: next }));
    writeReads(this.reads());
  }

  override async send(text: string, clientId: string): Promise<unknown> {
    const id = this.session()?.id;
    if (!id) return;
    return this.cockpit.request(`/api/cockpit/sessions/${encodeURIComponent(id)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, clientId }),
    });
  }

  override async cancel(): Promise<void> {
    const s = this.session();
    const turn: Turn | undefined =
      s?.turns.find((t) => t.status === "running") || s?.turns.find((t) => t.status === "queued");
    if (s && turn)
      await this.cockpit.request(
        `/api/cockpit/sessions/${encodeURIComponent(s.id)}/turns/${encodeURIComponent(turn.id)}/cancel`,
        { method: "POST" },
      );
  }

  /**
   * Empties the selected conversation; the server replaces it with an empty one. The answer is
   * applied at once, so the page does not wait for the `chats` event.
   */
  override async clear(stop: boolean): Promise<"done" | "busy"> {
    const cleared = this.session()?.id;
    const tableId = this.cockpit.session()?.id;
    if (!cleared || !tableId) return "done";
    try {
      // The request names the table and the conversation it was made for: the answer is applied only to those.
      const value = await this.cockpit.request<{ tabs: string[]; chat: ChatView }>(
        `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/${encodeURIComponent(cleared)}/clear`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stop }),
        },
      );
      if (this.cockpit.session()?.id === tableId) {
        this.applyCleared(cleared, value);
        this.cockpit.chatError.set("");
      }
      return "done";
    } catch (error) {
      if (error instanceof CockpitRequestError && error.code === "chat-busy") return "busy";
      this.cockpit.chatError.set(
        this.i18n.t("liveAgent.clear.failed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      return "done";
    }
  }

  /**
   * Puts the new conversation of a cleared tab into the page, unless the page already holds it. The
   * new one is selected only when the cleared one was still the selected tab when the answer came.
   */
  private applyCleared(clearedId: string, value: { tabs: string[]; chat: ChatView }) {
    const current = this.cockpit.session();
    if (!current || current.chats?.some((chat) => chat.id === value.chat.id)) return;
    const wasSelected = this.selectedId() === clearedId;
    const known = new Map<string, ChatView>((current.chats ?? []).map((chat) => [chat.id, chat]));
    known.set(value.chat.id, value.chat);
    const chats = value.tabs.flatMap((id) => {
      const chat = known.get(id);
      return chat ? [chat] : [];
    });
    this.cockpit.session.set({ ...current, chats });
    this.cockpit.replaced.set({ from: clearedId, to: value.chat.id });
    if (wasSelected) this.select(value.chat.id);
  }

  /** The table's past conversations, newest first; null when the page moved to another table meanwhile. */
  async past(): Promise<PastChat[] | null> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return null;
    const value = await this.cockpit.request<{ chats: PastChat[] }>(
      `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/past`,
    );
    return this.cockpit.session()?.id === tableId ? value.chats : null;
  }

  /** One past conversation, to read. Null when the page moved to another table meanwhile. */
  async readPast(chatId: string): Promise<ChatView | null> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return null;
    const value = await this.cockpit.request<ChatView>(
      `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/past/${encodeURIComponent(chatId)}`,
    );
    return this.cockpit.session()?.id === tableId ? value : null;
  }

  /**
   * Reopens a past conversation as a tab and selects it. False, and nothing changed, when the page
   * moved to another table meanwhile. A refusal (a combat conversation) is thrown to the caller.
   */
  async reopen(chatId: string): Promise<boolean> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return false;
    const value = await this.cockpit.request<{ tabs: string[]; chat?: ChatView }>(
      `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/past/${encodeURIComponent(chatId)}/reopen`,
      { method: "POST" },
    );
    if (this.cockpit.session()?.id !== tableId) return false;
    // The answer is applied when the chats event has not arrived, as open() does.
    const current = this.cockpit.session();
    if (value.chat && current && !current.chats?.some((chat) => chat.id === value.chat!.id)) {
      const known = new Map<string, ChatView>((current.chats ?? []).map((chat) => [chat.id, chat]));
      known.set(value.chat.id, value.chat);
      const chats = value.tabs.flatMap((id) => {
        const chat = known.get(id);
        return chat ? [chat] : [];
      });
      this.cockpit.session.set({ ...current, chats });
    }
    this.cockpit.chatError.set("");
    if (value.chat) this.select(value.chat.id);
    return true;
  }

  /** Deletes a past conversation for good. False when the page moved to another table meanwhile; a refusal is thrown. */
  async deletePast(chatId: string): Promise<boolean> {
    const tableId = this.cockpit.session()?.id;
    if (!tableId) return false;
    await this.cockpit.request<{ ok: true }>(
      `/api/cockpit/sessions/${encodeURIComponent(tableId)}/chats/past/${encodeURIComponent(chatId)}`,
      { method: "DELETE" },
    );
    return this.cockpit.session()?.id === tableId;
  }
}
