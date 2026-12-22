import { signal, type Signal, type WritableSignal } from "@angular/core";
import type { ChatMessage, Turn } from "@shared/cockpit-types";

/** What the chat shows and does: the table session or a combat thread. */
export interface ChatThreadView {
  id: string;
  messages: ChatMessage[];
  turns: Turn[];
}

/** The thread a chat component talks to. The table provides CockpitService, the combat overlay its own thread. */
export abstract class ChatSource {
  abstract readonly session: Signal<ChatThreadView | null>;
  abstract readonly chatError: WritableSignal<string>;
  /**
   * The last time a conversation was emptied and replaced by an empty one: `from` is the cleared one,
   * `to` the one that replaces it. A new object each time, so each replacement is handled once.
   * Nothing is replaced unless a source says so.
   */
  readonly replacement: Signal<{ from: string; to: string } | null> = signal(null);
  abstract send(text: string, clientId: string): Promise<unknown>;
  abstract cancel(): Promise<void>;
  /**
   * Empties the conversation. "busy" when an answer is running or waiting and `stop` is not true:
   * nothing changed then. A failure is reported through chatError and resolves to "done".
   */
  abstract clear(stop: boolean): Promise<"done" | "busy">;
}
