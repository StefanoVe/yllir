import {
  AfterViewChecked,
  Component,
  ElementRef,
  Injector,
  ViewChild,
  afterNextRender,
  effect,
  inject,
  output,
  signal,
  untracked,
  computed,
} from "@angular/core";
import type { ChatView } from "@shared/cockpit-types";
import { Icon } from "../support/icon";
import { ChatTabsService, type ChatState } from "./chat-tabs.service";
import { ClearChat } from "./clear-chat";
import { PastChats } from "./past-chats";
import { I18n } from "../../i18n";
import { TooltipDirective } from "../../core/tooltip.directive";

/** Gives each instance its own ids, since the table chat and the combat chat can both be on the page. */
let instances = 0;

/**
 * The tab strip of the table's assistant: one tab per conversation, with its state, the close
 * buttons, and the actions that never scroll away (New conversation, Clear).
 */
@Component({
  selector: "cockpit-chat-tabs",
  standalone: true,
  imports: [Icon, ClearChat, PastChats, TooltipDirective],
  templateUrl: "./chat-tabs.html",
  styleUrl: "./chat-tabs.css",
})
export class ChatTabs implements AfterViewChecked {
  readonly tabs = inject(ChatTabsService);
  readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly uid = ++instances;
  readonly panelId = `cockpit-chat-panel-${this.uid}`;
  readonly textId = `cockpit-chat-close-text-${this.uid}`;
  /** The selected tab and its name when last scrolled into view: a change of the selection or of its name scrolls again. */
  private scrolledKey = "";
  /** The message field of the chat: asked to focus after a new conversation or a clear. */
  focusMessage = output<void>();
  /** The conversation whose close is asked in place, because an answer is running in it. */
  readonly asking = signal<string | null>(null);
  /** Every request of a confirmed close is in progress: the question's buttons are disabled. */
  readonly busy = signal(false);
  /** The list and the selection when the question was asked: the question closes when either changes. */
  private askedKey = "";
  private readonly listKey = computed(
    () => `${this.tabs.selectedId() ?? ""}|${this.tabs.chats().map((chat) => chat.id).join(",")}`,
  );
  @ViewChild("strip") strip?: ElementRef<HTMLElement>;
  @ViewChild("cancelButton") cancelButton?: ElementRef<HTMLButtonElement>;
  @ViewChild("pastButton") pastButton?: ElementRef<HTMLButtonElement>;
  /** The past conversations list is open. */
  readonly pastOpen = signal(false);

  constructor() {
    // The selected tab, or its name (a first message makes it wider), brings the whole tab item into view. An effect,
    // not the view hook: a change that only the signals cause does not run the view hook.
    effect(() => {
      const current = this.tabs.selectedId();
      const chat = this.tabs.chats().find((item) => item.id === current);
      const key = current ? `${current}\n${chat ? this.name(chat) : ""}` : "";
      untracked(() => {
        if (key === this.scrolledKey) return;
        this.scrolledKey = key;
        afterNextRender(() => this.scrollSelectedIntoView(), { injector: this.injector });
      });
    });
    // The question refers to one conversation of one list: when either changes, it closes without closing anything.
    effect(() => {
      const key = this.listKey();
      untracked(() => {
        if (this.asking() !== null && key !== this.askedKey) this.closeQuestion();
      });
    });

  }

  /** The chat's message list is the tab panel: its id and the selected tab's name are set here, since the chat's template is not this component's. */
  ngAfterViewChecked() {
    // The selected tab is kept in view when the selection moves (also after New conversation), once it is rendered.
    const panel = this.host.nativeElement.closest("cockpit-chat")?.querySelector<HTMLElement>(".messages");
    if (!panel) return;
    panel.id = this.panelId;
    panel.setAttribute("role", "tabpanel");
    const selected = this.tabs.selectedId();
    if (selected) panel.setAttribute("aria-labelledby", this.tabId(selected));
    else panel.removeAttribute("aria-labelledby");
  }

  tabId(chatId: string) {
    return `cockpit-chat-tab-${this.uid}-${chatId}`;
  }

  name(chat: ChatView) {
    return this.tabs.title(chat);
  }

  stateOf(chatId: string): ChatState | null {
    return this.tabs.states()[chatId] ?? null;
  }

  markIcon(state: ChatState) {
    return state === "working" ? "activity" : state === "answer" ? "message" : "warning";
  }

  markText(state: ChatState) {
    return this.i18n.t(
      state === "working"
        ? "liveAgent.tabs.markWorking"
        : state === "answer"
          ? "liveAgent.tabs.markAnswer"
          : "liveAgent.tabs.markError",
    );
  }

  select(chatId: string) {
    this.tabs.select(chatId);
  }

  /** Arrow keys, Home and End move the selection and the focus; Delete closes the focused tab. */
  onKeydown(event: KeyboardEvent) {
    const chats = this.tabs.chats();
    if (!chats.length) return;
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[role="tab"]');
    const focused = chats.findIndex((chat) => this.tabId(chat.id) === target?.id);
    const current = focused >= 0 ? focused : Math.max(0, chats.findIndex((chat) => chat.id === this.tabs.selectedId()));
    let next: number;
    switch (event.key) {
      case "ArrowRight":
        next = (current + 1) % chats.length;
        break;
      case "ArrowLeft":
        next = (current - 1 + chats.length) % chats.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = chats.length - 1;
        break;
      case "Delete":
        if (focused < 0) return;
        event.preventDefault();
        void this.requestClose(chats[focused]!.id);
        return;
      default:
        return;
    }
    event.preventDefault();
    this.select(chats[next]!.id);
    document.getElementById(this.tabId(chats[next]!.id))?.focus();
  }

  /** New conversation: opens it, selects it, and asks for the message field. */
  async newConversation() {
    const before = this.tabs.chats().length;
    await this.tabs.open();
    if (this.tabs.chats().length > before) this.focusMessage.emit();
  }

  /** Opens the list of past conversations of the table. */
  openPast() {
    this.pastOpen.set(true);
  }

  /**
   * The list closed. A conversation reopened as a tab gives the focus to the message field; otherwise
   * the focus goes back to the button that opened the list.
   */
  closePast(result: "dismiss" | "reopened") {
    this.pastOpen.set(false);
    if (result === "reopened") {
      afterNextRender(() => this.focusMessage.emit(), { injector: this.injector });
    } else this.pastButton?.nativeElement.focus();
  }

  /** Closes a tab. Asks in place only when the server says an answer is running there. */
  async requestClose(chatId: string) {
    if (this.busy() || this.asking() !== null) return;
    const result = await this.tabs.close(chatId, false);
    if (result === "busy") {
      this.askQuestion(chatId);
      return;
    }
    // Only a tab that really closed gives the focus to the one that takes its place.
    if (result === "done") this.focusSelected();
  }

  /** The question's "Stop and close": closes the conversation, stopping its answer. */
  async confirmClose() {
    const chatId = this.asking();
    if (chatId === null || this.busy()) return;
    if (this.listKey() !== this.askedKey) {
      this.closeQuestion();
      return;
    }
    this.busy.set(true);
    let result: "done" | "busy" | "failed";
    try {
      result = await this.tabs.close(chatId, true);
    } finally {
      this.busy.set(false);
    }
    this.closeQuestion();
    if (result === "done") this.focusSelected();
  }

  /** Cancel, or Escape: nothing changes and the focus goes back to the tab. */
  cancelQuestion() {
    if (this.busy()) return;
    const chatId = this.asking();
    this.closeQuestion();
    if (chatId !== null) document.getElementById(this.tabId(chatId))?.focus();
  }

  private askQuestion(chatId: string) {
    this.askedKey = this.listKey();
    this.asking.set(chatId);
    afterNextRender(() => this.cancelButton?.nativeElement.focus(), { injector: this.injector });
  }

  private closeQuestion() {
    this.asking.set(null);
    this.askedKey = "";
  }

  /** After a close the selected tab takes the focus, as the one that takes the place of the closed one. */
  private focusSelected() {
    afterNextRender(
      () => {
        const id = this.tabs.selectedId();
        if (id) document.getElementById(this.tabId(id))?.focus();
      },
      { injector: this.injector },
    );
  }

  /** The whole selected tab (name, mark and close button), so the close button is not cut off at the edge. */
  private scrollSelectedIntoView() {
    this.strip?.nativeElement
      .querySelector<HTMLElement>(".tab-item.selected")
      // Optional call: test environments without layout (jsdom) have no scrollIntoView.
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
}
