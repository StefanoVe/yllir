import { DestroyRef, Injectable, effect, inject, signal, untracked } from "@angular/core";
import { I18n } from "../../i18n";
import { WindowRoleService } from "../../core/window-role.service";
import { CockpitRequestError } from "../cockpit.service";
import { ChatSource, type ChatThreadView } from "../chat/chat-source";
import type { CockpitEvent, CockpitSessionView } from "@shared/cockpit-types";

/**
 * The agent chat of the combat: a separate server session, the thread of the active
 * combat. It follows the thread's own event stream and shows only what the server sent.
 */
@Injectable()
export class CombatChatService extends ChatSource {
  override readonly session = signal<ChatThreadView | null>(null);
  override readonly chatError = signal("");
  override readonly replacement = signal<{ from: string; to: string } | null>(null);
  private tableId: string | null = null;
  /** The thread a clear made here is emptying, until the new thread is bound: the replacement is named when it is. */
  private clearedFrom: string | null = null;
  private source: EventSource | null = null;
  private generation = 0;
  /** The thread being loaded, so repeated binds to it do not start another load. */
  private pending: string | null = null;
  /** The bound thread, kept while its stream is closed for a hidden tab. */
  private boundThread: string | null = null;
  private readonly i18n = inject(I18n);
  private readonly windowRole = inject(WindowRoleService);

  constructor() {
    super();
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    inject(DestroyRef).onDestroy(() =>
      document.removeEventListener("visibilitychange", this.onVisibilityChange),
    );
    // Only the main window holds the thread stream; a window that stops being main closes it,
    // and the main window that gets it back resumes it like a visible tab does.
    effect(() => {
      const main = this.windowRole.role() === "main";
      untracked(() => {
        if (!main) this.closeStream();
        else if (document.visibilityState !== "hidden") this.reopen();
      });
    });
  }

  /**
   * A hidden tab closes the thread stream. A visible one refetches the thread (this
   * stream sends no snapshot on connect) and then reopens it, unless the generation moved on.
   */
  private readonly onVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") {
      this.closeStream();
      return;
    }
    this.reopen();
  };

  private reopen(): void {
    const threadId = this.boundThread;
    if (!threadId || this.source || this.pending) return;
    void this.resume(threadId);
  }

  private async resume(threadId: string): Promise<void> {
    const generation = this.generation;
    try {
      const view = await this.request<CockpitSessionView>(
        `/api/cockpit/sessions/${encodeURIComponent(threadId)}`,
      );
      if (generation !== this.generation || this.boundThread !== threadId) return;
      this.session.set({ id: threadId, messages: view.messages, turns: view.turns });
      this.openStream(threadId);
    } catch {
      /* the thread is gone or the server is down: the chat keeps what it shows */
    }
  }

  /** Follows the given combat thread of the table; a null thread clears the chat. */
  async bind(tableId: string | null, threadId: string | null): Promise<void> {
    this.tableId = tableId;
    if (threadId && (threadId === this.session()?.id || threadId === this.pending)) return;
    const previous = this.session()?.id ?? null;
    const generation = ++this.generation;
    this.closeStream();
    this.pending = threadId;
    this.boundThread = threadId;
    this.session.set(null);
    if (!threadId) {
      this.clearedFrom = null;
      return;
    }
    const view = await this.request<CockpitSessionView>(
      `/api/cockpit/sessions/${encodeURIComponent(threadId)}`,
    );
    if (generation !== this.generation) return;
    this.pending = null;
    this.session.set({ id: threadId, messages: view.messages, turns: view.turns });
    // The thread that replaces the one a clear made here empties: named once, whether the table or the clear answer brought it.
    if (this.clearedFrom && previous === this.clearedFrom && threadId !== previous) {
      this.replacement.set({ from: previous, to: threadId });
      this.clearedFrom = null;
    }
    this.openStream(threadId);
  }

  private openStream(threadId: string): void {
    if (document.visibilityState === "hidden") return;
    if (this.windowRole.role() !== "main") return;
    this.closeStream();
    const source = new EventSource(
      `/api/cockpit/sessions/${encodeURIComponent(threadId)}/events`,
    );
    this.source = source;
    source.onmessage = (message: MessageEvent) => {
      let event: CockpitEvent;
      try {
        event = JSON.parse(String(message.data)) as CockpitEvent;
      } catch {
        return; // malformed frame
      }
      if (source === this.source) this.apply(event);
    };
  }

  /** The id of the combat thread, created by the server when the combat has none yet. */
  async ensureThread(): Promise<string | null> {
    const current = this.session();
    if (current) return current.id;
    if (!this.tableId) return null;
    const { threadId } = await this.request<{ threadId: string }>(
      `/api/cockpit/sessions/${encodeURIComponent(this.tableId)}/combat/thread`,
      { method: "POST" },
    );
    await this.bind(this.tableId, threadId);
    return threadId;
  }

  override async send(text: string, clientId: string): Promise<unknown> {
    const id = await this.ensureThread();
    if (!id) return;
    return this.request<unknown>(
      `/api/cockpit/sessions/${encodeURIComponent(id)}/messages`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, clientId }),
      },
    );
  }

  override async cancel(): Promise<void> {
    const s = this.session();
    const turn =
      s?.turns.find((t) => t.status === "running") ||
      s?.turns.find((t) => t.status === "queued");
    if (s && turn)
      await this.request(
        `/api/cockpit/sessions/${encodeURIComponent(s.id)}/turns/${encodeURIComponent(turn.id)}/cancel`,
        { method: "POST" },
      );
  }

  destroy(): void {
    this.generation++;
    this.pending = null;
    this.boundThread = null;
    this.clearedFrom = null;
    this.session.set(null);
    this.closeStream();
  }

  /** Empties the combat conversation; the server answers with the new thread, which the chat follows at once. */
  override async clear(stop: boolean): Promise<"done" | "busy"> {
    const tableId = this.tableId;
    const cleared = this.session();
    if (!tableId || !cleared) return "done";
    this.clearedFrom = cleared.id;
    try {
      const { threadId } = await this.request<{ threadId: string }>(
        `/api/cockpit/sessions/${encodeURIComponent(tableId)}/combat/thread/clear`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ stop }),
        },
      );
      // Only while the page is still on the table the request was made for.
      if (this.tableId === tableId) {
        await this.bind(tableId, threadId);
        this.chatError.set("");
      } else this.clearedFrom = null;
      return "done";
    } catch (error) {
      this.clearedFrom = null;
      if (error instanceof CockpitRequestError && error.code === "chat-busy") return "busy";
      this.chatError.set(
        this.i18n.t("liveAgent.clear.failed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      return "done";
    }
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const r = await fetch(path, init);
    const v = (await r.json()) as { error?: string; code?: unknown };
    if (!r.ok)
      throw new CockpitRequestError(
        v.error || this.i18n.t("liveAgent.requestFailed", { status: r.status }),
        typeof v.code === "string" ? v.code : undefined,
      );
    return v as T;
  }

  private closeStream() {
    this.source?.close();
    this.source = null;
  }

  private update(change: (s: ChatThreadView) => ChatThreadView) {
    this.session.update((s) => (s ? change(s) : s));
  }

  private apply(event: CockpitEvent) {
    if (event.type === "snapshot") {
      const current = this.session();
      if (current)
        this.session.set({
          id: current.id,
          messages: event.session.messages,
          turns: event.session.turns,
        });
    } else if (event.type === "message")
      this.update((s) => ({
        ...s,
        messages: [...s.messages.filter((m) => m.id !== event.message.id), event.message],
      }));
    else if (event.type === "delta")
      this.update((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.id === event.messageId
            ? { ...m, text: m.text + event.text, status: "streaming" }
            : m,
        ),
      }));
    else if (event.type === "turn")
      this.update((s) => ({
        ...s,
        turns: [...s.turns.filter((t) => t.id !== event.turn.id), event.turn],
      }));
    else if (event.type === "deleted") {
      this.boundThread = null;
      this.session.set(null);
      this.closeStream();
    }
  }
}
