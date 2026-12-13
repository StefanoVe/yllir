import { Injectable, signal } from "@angular/core";

/** Shared view state of the board: where it is centred, and a card to bring into view next time it is shown. */
@Injectable({ providedIn: "root" })
export class BoardViewService {
  /** The board's visible centre in board coordinates, written by the canvas, read by whoever adds a card by hand. */
  readonly center = signal<{ x: number; y: number }>({ x: 0, y: 0 });
  /** A card to centre the next time the board is shown (e.g. after the document window closes), or null. */
  readonly pendingFocus = signal<string | null>(null);

  setCenter(point: { x: number; y: number }): void {
    this.center.set({ x: Math.round(point.x), y: Math.round(point.y) });
  }

  focusLater(id: string): void {
    this.pendingFocus.set(id);
  }

  takePendingFocus(): string | null {
    const id = this.pendingFocus();
    this.pendingFocus.set(null);
    return id;
  }
}
