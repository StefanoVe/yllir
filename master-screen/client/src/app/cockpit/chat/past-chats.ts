import {
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  inject,
  output,
  signal,
  viewChild,
} from "@angular/core";
import type { ChatView, PastChat } from "@shared/cockpit-types";
import { Icon } from "../support/icon";
import { ChatTabsService } from "./chat-tabs.service";
import { renderMessageMarkdown, timeLabelOf } from "./chat";
import { I18n } from "../../i18n";
import { TooltipDirective } from "../../core/tooltip.directive";

/** Gives each open list its own ids for the entries, since the dialog can be opened again. */
let instances = 0;

/**
 * The past conversations of the table: cleared or closed ones, newest first. Each can be read (also
 * the combat ones), reopened as a tab (chat only) or deleted for good, after a question in place.
 * It closes with "dismiss", or with "reopened" when a conversation was reopened as a tab.
 */
@Component({
  selector: "cockpit-past-chats",
  standalone: true,
  imports: [Icon, TooltipDirective],
  templateUrl: "./past-chats.html",
  // The message rendering is the chat's own: its styles apply here too, under this component's scope.
  styleUrls: ["../modals/modal.css", "../chat/chat.css", "./past-chats.css"],
})
export class PastChats implements OnInit {
  readonly tabs = inject(ChatTabsService);
  readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly uid = ++instances;
  /** "dismiss" closes the list; "reopened" closes it because a conversation was reopened as a tab. */
  close = output<"dismiss" | "reopened">();
  private readonly dialog = viewChild<ElementRef<HTMLElement>>("dialog");
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>("closeButton");
  private readonly backButton = viewChild<ElementRef<HTMLButtonElement>>("backButton");
  private readonly cancelButton = viewChild<ElementRef<HTMLButtonElement>>("cancelButton");

  /** The list, once loaded. */
  readonly chats = signal<PastChat[]>([]);
  /** True until the first list (or a failed one) has arrived. */
  readonly loading = signal(true);
  /** The list could not be loaded: the text, and Try again. */
  readonly loadError = signal("");
  /** A failed read, reopen or delete: the text, shown inside the list. */
  readonly error = signal("");
  /** The conversation being read; null while the list is shown. */
  readonly reading = signal<PastChat | null>(null);
  readonly readView = signal<ChatView | null>(null);
  readonly readLoading = signal(false);
  /** The entry whose delete question is open: one question at a time. */
  readonly confirmDelete = signal("");
  /** A request of this dialog is in progress: its buttons are disabled. */
  readonly busy = signal(false);

  ngOnInit() {
    void this.load();
    afterNextRender(() => this.closeButton()?.nativeElement.focus(), { injector: this.injector });
  }

  async load() {
    this.loading.set(true);
    this.loadError.set("");
    try {
      const chats = await this.tabs.past();
      if (chats === null) return this.close.emit("dismiss");
      this.chats.set(chats);
    } catch (error) {
      this.loadError.set(this.i18n.t("liveAgent.past.loadFailed", { reason: reasonOf(error) }));
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Tab stays inside the dialog: from its last element it goes to the first, from the first Shift+Tab goes
   * to the last, and a focus outside it is brought to the first element. Disabled and hidden elements are skipped.
   */
  @HostListener("document:keydown", ["$event"]) trapTab(event: Event) {
    if ((event as KeyboardEvent).key !== "Tab") return;
    const root = this.dialog()?.nativeElement;
    if (!root) return;
    const items = Array.from(
      root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    ).filter((el) => !(el as HTMLButtonElement).disabled && !el.closest('[hidden], [aria-hidden="true"]'));
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const shift = (event as KeyboardEvent).shiftKey;
    if (!active || !root.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (shift && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!shift && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  /** Escape cancels an open delete question first; otherwise it closes the dialog. */
  @HostListener("document:keydown.escape") escape() {
    if (this.confirmDelete()) this.cancelDelete();
    else this.dismiss();
  }

  dismiss() {
    this.close.emit("dismiss");
  }

  nameOf(chat: PastChat): string {
    return chat.title.trim() || this.i18n.t("liveAgent.past.untitled");
  }

  /** Local date and time of the archiving: "today" with the time, else the day and the time. */
  dateLabel(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const locale = this.i18n.language() === "it" ? "it" : "en";
    const time = timeLabelOf(iso);
    const today = new Date().toDateString() === date.toDateString();
    const day = today
      ? this.i18n.t("liveAgent.today")
      : date.toLocaleDateString(locale, { day: "numeric", month: "short" });
    return `${day} ${time}`;
  }

  countLabel(count: number): string {
    return count === 1
      ? this.i18n.t("liveAgent.past.messagesOne")
      : this.i18n.t("liveAgent.past.messagesMany", { n: count });
  }

  readId(chatId: string) {
    return `past-read-${this.uid}-${chatId}`;
  }

  /** Read: the messages in this dialog, read only. Combat conversations are read this way only. */
  async read(chat: PastChat) {
    this.error.set("");
    this.reading.set(chat);
    this.readView.set(null);
    this.readLoading.set(true);
    // The Read button leaves the page with the list: the focus goes to the back button of the reading view.
    afterNextRender(() => this.backButton()?.nativeElement.focus(), { injector: this.injector });
    try {
      const view = await this.tabs.readPast(chat.id);
      if (view === null) return this.close.emit("dismiss");
      if (this.reading()?.id === chat.id) this.readView.set(view);
    } catch (error) {
      this.reading.set(null);
      this.error.set(this.i18n.t("liveAgent.past.readFailed", { reason: reasonOf(error) }));
      // The list is back: the focus returns to the entry's Read button.
      afterNextRender(() => document.getElementById(this.readId(chat.id))?.focus(), { injector: this.injector });
    } finally {
      this.readLoading.set(false);
    }
  }

  /** Back to the list; the focus returns to the entry that was read. */
  backToList() {
    const chat = this.reading();
    this.reading.set(null);
    this.readView.set(null);
    afterNextRender(
      () => {
        if (chat) document.getElementById(this.readId(chat.id))?.focus();
      },
      { injector: this.injector },
    );
  }

  /** Reopen: the conversation becomes a tab, selected; the dialog closes and the message field gets the focus. */
  async reopen(chat: PastChat) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    try {
      const applied = await this.tabs.reopen(chat.id);
      this.close.emit(applied ? "reopened" : "dismiss");
    } catch (error) {
      this.error.set(this.i18n.t("liveAgent.past.reopenFailed", { reason: reasonOf(error) }));
    } finally {
      this.busy.set(false);
    }
  }

  /** The first press of Delete asks in place; the question's own Delete confirms. */
  askDelete(chat: PastChat) {
    this.error.set("");
    this.confirmDelete.set(chat.id);
    afterNextRender(() => this.cancelButton()?.nativeElement.focus(), { injector: this.injector });
  }

  cancelDelete() {
    const id = this.confirmDelete();
    this.confirmDelete.set("");
    if (id) afterNextRender(() => document.getElementById(this.readId(id))?.focus(), { injector: this.injector });
  }

  /** Deletes for good. The focus goes to the next entry, else the previous one, else the close button. */
  async remove(chat: PastChat) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set("");
    const index = this.chats().findIndex((item) => item.id === chat.id);
    try {
      const done = await this.tabs.deletePast(chat.id);
      if (!done) return this.close.emit("dismiss");
      const rest = this.chats().filter((item) => item.id !== chat.id);
      this.chats.set(rest);
      this.confirmDelete.set("");
      const next = rest[index] ?? rest[index - 1] ?? null;
      afterNextRender(
        () => {
          if (next) document.getElementById(this.readId(next.id))?.focus();
          else this.closeButton()?.nativeElement.focus();
        },
        { injector: this.injector },
      );
    } catch (error) {
      this.error.set(this.i18n.t("liveAgent.past.deleteFailed", { reason: reasonOf(error) }));
    } finally {
      this.busy.set(false);
    }
  }

  markdown(text: string) {
    return renderMessageMarkdown(text);
  }

  timeOf(at: string) {
    return timeLabelOf(at);
  }

  /** The conversation's own links open nothing here: the read view has no live chat behind it. */
  stopLinks(event: MouseEvent) {
    if ((event.target as HTMLElement).closest("a[data-source-path]")) event.preventDefault();
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
