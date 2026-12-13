import { Injectable, signal } from "@angular/core";

/** How long a toast stays on screen unless the caller asks otherwise. */
export const TOAST_DEFAULT_MS = 2500;

/** One short status line at a time. A new message replaces the current one and restarts the timer. */
@Injectable({ providedIn: "root" })
export class ToastService {
  readonly message = signal<string | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  show(text: string, ms = TOAST_DEFAULT_MS): void {
    clearTimeout(this.timer);
    this.message.set(text);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.message.set(null);
    }, ms);
  }

  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.message.set(null);
  }
}
