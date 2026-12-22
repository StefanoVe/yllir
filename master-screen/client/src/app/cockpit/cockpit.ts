import {
  Component,
  DestroyRef,
  HostListener,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from "@angular/core";
import { Icon } from "./support/icon";
import { CockpitService } from "./cockpit.service";
import type { SourceRef } from "@shared/cockpit-types";
import { Board } from "./board/board";
import { Chat } from "./chat/chat";
import { ChatTabs } from "./chat/chat-tabs";
import { ChatSource } from "./chat/chat-source";
import { ChatTabsService } from "./chat/chat-tabs.service";
import { TurnStatus } from "./chat/turn-status";
import { DocumentModal } from "./modals/document-modal";
import { SessionModal } from "./modals/session-modal";
import { DocumentsService } from "./support/documents.service";
import { ViewerService } from "./support/viewer.service";
import { CombatOverlay } from "./combat/combat-overlay";
import { CombatDock } from "./combat/combat-dock";
import { I18n } from "../i18n";

const CHAT_WIDTH_KEY = "yllir.cockpit.chat-width";
const CHAT_COLLAPSED_KEY = "yllir.cockpit.chat-collapsed";
const MIN_CHAT = 320;
const MAX_CHAT = 640;

/**
 * Mission control, the live table (`/live`). The open session is kept by the service;
 * everything opened from here is a modal on top.
 */
@Component({
  selector: "app-cockpit",
  imports: [Board, Chat, ChatTabs, TurnStatus, Icon, DocumentModal, SessionModal, CombatOverlay, CombatDock],
  templateUrl: "./cockpit.html",
  styleUrl: "./cockpit.css",
  providers: [{ provide: ChatSource, useExisting: ChatTabsService }],
})
export class Cockpit implements OnInit, OnDestroy {
  api = inject(CockpitService);
  tabs = inject(ChatTabsService);
  readonly i18n = inject(I18n);
  private documents = inject(DocumentsService);
  private viewer = inject(ViewerService);
  chatWidth = signal(384);
  /** The assistant folded into a 48px strip. Per browser; the width is kept while collapsed. */
  chatCollapsed = signal(false);
  mobile = signal<"board" | "chat">("board");
  unread = signal(0);
  loadError = signal("");
  /** The window is visible (a hidden window does not read answers). */
  private readonly documentVisible = signal(document.visibilityState !== "hidden");
  /** The desktop layout (the chat beside the board); below it the phone layout shows one pane. */
  private readonly wide = signal(true);
  /** The running turn of any conversation, else the first queued one. */
  active = computed(() => {
    const turns = this.tabs.chats().flatMap((chat) => chat.turns);
    return (
      turns.find((t) => t.status === "running") ||
      turns.find((t) => t.status === "queued") ||
      null
    );
  });
  openSource = (source: SourceRef) => this.openSourceRef(source);

  constructor() {
    const destroyed = inject(DestroyRef);
    const media =
      typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 1100px)") : null;
    if (media) {
      this.wide.set(media.matches);
      const onMedia = () => this.wide.set(media.matches);
      media.addEventListener("change", onMedia);
      destroyed.onDestroy(() => media.removeEventListener("change", onMedia));
    }
    const onVisibility = () => this.documentVisible.set(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onVisibility);
    destroyed.onDestroy(() => document.removeEventListener("visibilitychange", onVisibility));
    // The selected conversation is read while the page shows the chat: unfolded on desktop, the chat pane on the phone.
    effect(() => {
      const shown =
        this.documentVisible() && (this.wide() ? !this.chatCollapsed() : this.mobile() === "chat");
      this.tabs.visible.set(shown);
    });
  }

  ngOnInit() {
    try {
      const saved = Number(localStorage.getItem(CHAT_WIDTH_KEY));
      if (saved >= MIN_CHAT && saved <= MAX_CHAT) this.chatWidth.set(saved);
      this.chatCollapsed.set(localStorage.getItem(CHAT_COLLAPSED_KEY) === "1");
    } catch {}
    void this.start();
  }

  /** Opens the last session used (or the most recent one), or shows the sessions list when there is none. */
  private async start() {
    try {
      const id = await this.api.defaultSessionId();
      if (id) {
        await this.api.resetAgent(id).catch(() => undefined);
        await this.api.select(id);
      } else this.api.modal.set({ kind: "sessions" });
    } catch {
      this.loadError.set(this.i18n.t("liveAgent.sessionNotFound"));
    }
  }

  ngOnDestroy() {
    this.tabs.visible.set(false);
    this.api.modal.set(null);
    this.api.destroy();
  }

  openSessions() {
    this.api.modal.set({ kind: "sessions" });
  }

  @HostListener("window:cockpit-open", ["$event"]) onOpen(event: Event) {
    this.openSourceRef((event as CustomEvent<SourceRef>).detail);
  }

  private openSourceRef(source: SourceRef) {
    if (/\.(?:png|jpe?g|webp|svg|gif)$/i.test(source.path))
      this.viewer.openImage(this.documents.asset(source.path));
    else if (/\.pdf$/i.test(source.path))
      this.viewer.openPdf(this.documents.asset(source.path));
    else this.api.modal.set({ kind: "document", source });
  }

  /** Folds or unfolds the assistant. Never called automatically: new messages only mark the strip. */
  toggleChat() {
    const next = !this.chatCollapsed();
    this.chatCollapsed.set(next);
    try {
      localStorage.setItem(CHAT_COLLAPSED_KEY, next ? "1" : "0");
    } catch {}
  }
  /** Ctrl+. (Cmd+. on macOS) folds or unfolds the assistant, except while typing in a text field. */
  @HostListener("window:keydown", ["$event"]) onShortcut(event: KeyboardEvent) {
    if (event.key !== "." || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest?.("input, textarea, select") || target?.isContentEditable) return;
    event.preventDefault();
    this.toggleChat();
  }
  beginDrag(event: PointerEvent) {
    if (this.chatCollapsed()) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }
  moveDrag(event: PointerEvent) {
    if (!event.buttons || this.chatCollapsed()) return;
    const rect = (
      event.currentTarget as HTMLElement
    ).parentElement!.getBoundingClientRect();
    this.setChatWidth(rect.right - event.clientX);
  }
  dragKey(event: KeyboardEvent) {
    if (this.chatCollapsed()) return;
    const delta =
      event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
    if (!delta) return;
    event.preventDefault();
    this.setChatWidth(this.chatWidth() + delta);
  }
  private setChatWidth(value: number) {
    this.chatWidth.set(Math.min(MAX_CHAT, Math.max(MIN_CHAT, value)));
    try {
      localStorage.setItem(CHAT_WIDTH_KEY, String(this.chatWidth()));
    } catch {}
  }

  arrived(count: number) {
    if (this.mobile() === "board") this.unread.update((value) => value + count);
  }
  showChat() {
    this.mobile.set("chat");
    this.unread.set(0);
  }
}
