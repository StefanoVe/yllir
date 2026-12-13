// Presence of the browser windows: which windows are still open, even with no live stream,
// and which one of them is the main window of the campaign.
// Windows POST a beat every 30 s and a bye when closed; a window counts as open for
// PRESENCE_WINDOW_MS after its last beat. Exactly one window is main at a time, across browsers:
// the server decides it from the claims of the windows. Owner: server skeleton.

/** A window is open for this long after its last beat. */
export const PRESENCE_WINDOW_MS = 180_000;

/**
 * The main window is gone after this long without a beat. The main window beats every 30 s while
 * visible and at most about once a minute when hidden (browser timer throttling), so 90 s without
 * a beat means it is gone.
 */
export const MAIN_FRESH_MS = 90_000;

/**
 * How a window asks for the main role on a beat:
 * 'auto' takes it when nobody holds it or the holder has expired, 'take' takes it always,
 * 'none' only beats.
 */
export type MainClaim = 'auto' | 'take' | 'none';

export class Presence {
  private readonly seen = new Map<string, number>();
  private readonly listeners: Array<() => void> = [];
  private readonly mainListeners: Array<(mainId: string | null) => void> = [];
  private mainId: string | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  /** Records that window `id` is open now. */
  beat(id: string): void {
    this.record(id);
  }

  /**
   * Records a beat of window `id` and applies its main claim. Returns the main window id after
   * the change (null when nobody is main).
   */
  claim(id: string, claim: MainClaim): string | null {
    this.dropStaleMain();
    this.record(id);
    if (claim === 'take') {
      this.setMain(id);
    } else if (claim === 'auto' && this.mainId === null) {
      this.setMain(id);
    }
    // 'auto' with another window as main, or with this window already main: nothing changes.
    return this.mainId;
  }

  /** The id of the main window, or null when none. */
  getMainId(): string | null {
    this.dropStaleMain();
    return this.mainId;
  }

  /** Forgets window `id` (it was closed). Unknown ids are ignored. */
  bye(id: string): void {
    this.seen.delete(id);
    if (this.mainId === id) this.setMain(null);
    this.notify();
  }

  /** True when a live stream is open (streamCount > 0) or a window beat within the last PRESENCE_WINDOW_MS. Drops expired ids. */
  isAlive(streamCount: number): boolean {
    const current = this.now();
    for (const [id, last] of [...this.seen]) {
      if (current - last >= PRESENCE_WINDOW_MS) this.seen.delete(id);
    }
    return streamCount > 0 || this.seen.size > 0;
  }

  /** Calls cb after every beat or bye. */
  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  /** Calls cb with the new main id whenever it changes value (not when it stays the same). */
  onMainChange(cb: (mainId: string | null) => void): void {
    this.mainListeners.push(cb);
  }

  /** Stores the beat of window `id` and notifies the onChange listeners. */
  private record(id: string): void {
    this.seen.set(id, this.now());
    this.notify();
  }

  /** Clears the main when its last beat is older than MAIN_FRESH_MS (or missing). */
  private dropStaleMain(): void {
    if (this.mainId === null) return;
    const last = this.seen.get(this.mainId);
    if (last === undefined || this.now() - last >= MAIN_FRESH_MS) this.setMain(null);
  }

  private setMain(id: string | null): void {
    if (this.mainId === id) return;
    this.mainId = id;
    for (const cb of [...this.mainListeners]) cb(id);
  }

  private notify(): void {
    for (const cb of [...this.listeners]) cb();
  }
}
