import { Injectable, computed, inject, signal } from "@angular/core";
import { OverlayService } from "../support/overlay.service";
import type { FightCard } from "./combat-model";

const OVERLAY_ID = "combat";

/** `open` shows the fight overlay, `minimized` keeps it in the dock, `closed` hides it completely. */
export type CombatDisplay = "open" | "minimized" | "closed";

/**
 * Display state of the combat overlay. It starts closed (also after a reload) and opens by itself
 * only when a fight starts in the session on screen and it was closed. A minimized fight stays
 * minimized when a new one starts; it is closed when the fight ends or the session changes.
 */
@Injectable({ providedIn: "root" })
export class CombatOverlayService {
  readonly state = signal<CombatDisplay>("closed");
  readonly open = computed(() => this.state() === "open");
  /** The card the master clicked the swords button on, if the overlay was opened from a card. */
  readonly clicked = signal<FightCard | null>(null);
  private readonly overlay = inject(OverlayService);
  private sessionId: string | null = null;
  private wasActive = false;

  openFor(card: FightCard): void {
    this.clicked.set(card);
    this.restore();
  }

  /** Shows the fight overlay again, from the dock, the board pill or a card. */
  restore(): void {
    this.state.set("open");
    this.overlay.push(OVERLAY_ID);
  }

  /** Hides the overlay into the dock; the fight keeps running. */
  minimize(): void {
    this.state.set("minimized");
    this.overlay.remove(OVERLAY_ID);
  }

  close(): void {
    this.state.set("closed");
    this.overlay.remove(OVERLAY_ID);
  }

  /** Called whenever the open session or its combat changes. */
  sync(sessionId: string | null, active: boolean): void {
    const previous = this.sessionId;
    const sameSession = sessionId === previous;
    this.sessionId = sessionId;
    if (!sameSession) {
      // Switching session never opens the overlay; it belongs to the session it was opened on.
      if (previous !== null) this.close();
      this.wasActive = active;
      return;
    }
    if (active && !this.wasActive && this.state() === "closed") this.restore();
    if (!active && this.wasActive) this.close();
    this.wasActive = active;
  }
}
