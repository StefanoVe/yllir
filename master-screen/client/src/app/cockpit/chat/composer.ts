import {
  Component,
  ElementRef,
  ViewChild,
  computed,
  effect,
  inject,
  output,
  signal,
  untracked,
} from "@angular/core";
import { I18n, type TranslationKey } from "../../i18n";
import { FormsModule } from "@angular/forms";
import { Icon } from "../support/icon";
import { TooltipDirective } from "../../core/tooltip.directive";
import {
  CockpitService,
  modelChoiceOf,
  type LiveModelChoice,
} from "../cockpit.service";
import { ChatSource } from "./chat-source";
export function isSubmitKey(event: KeyboardEvent) {
  return event.key === "Enter" && !event.shiftKey && !event.isComposing;
}
@Component({
  selector: "cockpit-composer",
  standalone: true,
  imports: [FormsModule, Icon, TooltipDirective],
  templateUrl: "./composer.html",
  styleUrl: "./composer.css",
})
export class Composer {
  readonly i18n = inject(I18n);
  readonly api = inject(CockpitService);
  /** The conversation the composer writes to: the selected one of the table, or the combat thread. */
  private readonly source = inject(ChatSource);
  send = output<string>();
  @ViewChild("field") field?: ElementRef<HTMLTextAreaElement>;
  /** The text of the conversation shown. */
  draft = signal("");
  /** Unsent text of the conversations not shown, by conversation id (null: the combat chat before its thread). In memory only. */
  private readonly drafts = new Map<string | null, string>();
  /** The conversation the composer shows; undefined before the first check. */
  private shown: string | null | undefined;
  /** The last replacement whose unsent text was moved: each replacement moves the text once. */
  private handled: { from: string; to: string } | null = null;
  readonly models: {
    choice: LiveModelChoice;
    label: TranslationKey;
    description: TranslationKey;
  }[] = [
    { choice: "haiku", label: "liveModel.haiku", description: "liveModel.haiku.desc" },
    { choice: "sonnet", label: "liveModel.sonnet", description: "liveModel.sonnet.desc" },
    { choice: "opus", label: "liveModel.opus", description: "liveModel.opus.desc" },
  ];
  /** The short choice of the open session's model. */
  readonly modelChoice = computed(() =>
    modelChoiceOf(this.api.session()?.model ?? ""),
  );
  constructor() {
    effect(() => {
      const id = this.source.session()?.id ?? null;
      const replacement = this.source.replacement();
      untracked(() => {
        this.showConversation(id);
        this.moveReplaced(replacement);
      });
    });
  }

  /**
   * Moves the unsent text of a conversation that a clear emptied into the one that replaces it, unless
   * the replacement has text of its own (then the old text is not kept). It waits while the emptied
   * conversation is still shown, or while no conversation is (a combat thread between two threads).
   */
  private moveReplaced(replacement: { from: string; to: string } | null) {
    if (!replacement || replacement === this.handled) return;
    if (this.shown === null || this.shown === undefined || this.shown === replacement.from) return;
    this.handled = replacement;
    const text = this.drafts.get(replacement.from) ?? "";
    this.drafts.delete(replacement.from);
    if (!text.trim()) return;
    const own = this.shown === replacement.to ? this.draft() : (this.drafts.get(replacement.to) ?? "");
    if (own.trim()) return;
    if (this.shown === replacement.to) {
      this.draft.set(text);
      this.fit();
    } else this.drafts.set(replacement.to, text);
  }

  /**
   * Shows the text of the given conversation. The text being written is kept for the one it was
   * written in. A conversation that only gets its id (the combat thread created by the first
   * message) keeps the text as it is, so what is being written is not lost.
   */
  private showConversation(id: string | null) {
    if (id === this.shown) return;
    const previous = this.shown;
    this.shown = id;
    if (previous === null) {
      this.fit();
      return;
    }
    if (previous !== undefined) this.keep(previous, this.draft());
    this.draft.set(this.drafts.get(id) ?? "");
    this.drafts.delete(id);
    this.fit();
  }

  private keep(id: string | null, text: string) {
    if (text.trim()) this.drafts.set(id, text);
    else this.drafts.delete(id);
  }

  /**
   * Puts back a message that did not reach the server, into the conversation it was sent from, in
   * front of what is written there. The conversation shown now is not touched unless it is that one.
   */
  restore(chatId: string | null, text: string) {
    if (chatId === this.shown) {
      this.draft.set(this.withText(text, this.draft()));
      this.fit();
      return;
    }
    this.drafts.set(chatId, this.withText(text, this.drafts.get(chatId) ?? ""));
  }

  private withText(text: string, current: string) {
    return current.trim() ? `${text}\n${current}` : text;
  }

  key(event: KeyboardEvent) {
    if (isSubmitKey(event)) {
      event.preventDefault();
      this.submit();
    }
  }
  submit() {
    const text = this.draft().trim();
    if (text) {
      this.send.emit(text);
      this.draft.set("");
      // An empty field is back at its minimum height (the CSS min-height).
      if (this.field) this.field.nativeElement.style.height = "";
    }
  }
  changeModel(event: Event) {
    const select = event.target as HTMLSelectElement;
    const choice = select.value as LiveModelChoice;
    this.api.setModel(choice).catch((error: unknown) => {
      // Show the reason and put the selector back on the model the session really has.
      this.api.chatError.set(error instanceof Error ? error.message : String(error));
      select.value = this.modelChoice();
    });
  }
  /** After the field has taken the text shown, sizes it to that text. */
  private fit() {
    requestAnimationFrame(() => {
      const target = this.field?.nativeElement;
      if (!target) return;
      if (target.value) this.resize(target);
      else target.style.height = "";
    });
  }

  /** Grows the field with its text; the CSS max-height (8 rows) stops it and the field scrolls. */
  resize(target: HTMLTextAreaElement) {
    target.style.height = "auto";
    target.style.height = `${target.scrollHeight}px`;
  }
}
