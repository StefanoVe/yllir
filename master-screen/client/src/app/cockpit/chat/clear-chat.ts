import {
  Component,
  ElementRef,
  Injector,
  ViewChild,
  afterNextRender,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from "@angular/core";
import { Icon } from "../support/icon";
import { ChatSource } from "./chat-source";
import { I18n } from "../../i18n";
import { TooltipDirective } from "../../core/tooltip.directive";

/** Gives each instance its own id, since the table chat and the combat drawer can both be on the page. */
let instances = 0;

/**
 * The Clear action of a conversation: empties the selected conversation. When the assistant is
 * still answering, it asks in place first; a confirmed clear stops the answer.
 */
@Component({
  selector: "cockpit-clear-chat",
  standalone: true,
  imports: [Icon, TooltipDirective],
  templateUrl: "./clear-chat.html",
  styleUrl: "./clear-chat.css",
})
export class ClearChat {
  readonly api = inject(ChatSource);
  readonly i18n = inject(I18n);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly textId = `clear-confirm-text-${++instances}`;
  /** The conversation the question was opened for; a clear only ever empties this one. */
  private askedFor: string | null = null;
  /** The conversation was cleared: the parent moves the focus to the message field. */
  cleared = output<void>();
  /** The question "stop and clear?" is open, because an answer is still running. */
  readonly asking = signal(false);
  /** A request is in progress: every button is disabled. */
  readonly busy = signal(false);
  /** Nothing to clear: no conversation, or no message in it. */
  readonly empty = computed(() => !this.api.session()?.messages.length);
  readonly disabled = computed(() => !this.api.session() || this.empty() || this.busy());
  @ViewChild("clearButton") clearButton?: ElementRef<HTMLButtonElement>;
  @ViewChild("cancelButton") cancelButton?: ElementRef<HTMLButtonElement>;

  constructor() {
    // The question belongs to one conversation: when the page shows another, it closes without clearing.
    effect(() => {
      const id = this.api.session()?.id ?? null;
      untracked(() => {
        if (this.asking() && id !== this.askedFor) this.close();
      });
    });
  }

  /** First press: clears, or asks when the assistant is answering. */
  async press() {
    await this.run(false);
  }

  /** The confirmation's "Stop and clear". */
  async confirm() {
    await this.run(true);
  }

  /** Cancel, or Escape: nothing changes and the focus goes back to the button. */
  cancel() {
    if (this.busy()) return;
    this.close();
    this.clearButton?.nativeElement.focus();
  }

  private close() {
    this.asking.set(false);
    this.askedFor = null;
  }

  private async run(stop: boolean) {
    if (this.busy() || this.disabled()) return;
    const asked = this.api.session()?.id ?? null;
    // The question was opened for another conversation: close it, clear nothing.
    if (this.asking() && asked !== this.askedFor) {
      this.close();
      return;
    }
    this.busy.set(true);
    let result: "done" | "busy";
    try {
      result = await this.api.clear(stop);
    } catch (error) {
      this.api.chatError.set(
        this.i18n.t("liveAgent.clear.failed", {
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
      result = "done";
    } finally {
      this.busy.set(false);
    }
    if (result === "busy") {
      // The page moved to another conversation while the answer came: the question would not refer to the shown one.
      if (this.api.session()?.id !== asked) {
        this.close();
        return;
      }
      this.asking.set(true);
      this.askedFor = asked;
      afterNextRender(() => this.cancelButton?.nativeElement.focus(), { injector: this.injector });
      return;
    }
    this.close();
    // Emitted only when this clear replaced the conversation, and the page still shows its replacement:
    // a failed clear keeps the messages, and a page moved to another conversation keeps its focus.
    const now = this.api.session();
    if (asked && now?.id !== asked && !now?.messages.length) this.cleared.emit();
    else this.keepFocusHere();
  }

  /** Gives the focus back to the button only when it was lost (the confirmation closed under it); never takes it from elsewhere. */
  private keepFocusHere() {
    const active = document.activeElement;
    if (!active || active === document.body || this.host.nativeElement.contains(active))
      this.clearButton?.nativeElement.focus();
  }
}
