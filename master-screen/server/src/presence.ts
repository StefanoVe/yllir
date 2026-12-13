// Presence of the browser windows: which windows are still open, even with no live stream.
// Windows POST a beat every 30 s and a bye when closed; a window counts as open for
// PRESENCE_WINDOW_MS after its last beat. Owner: server skeleton.

/** A window is open for this long after its last beat. */
export const PRESENCE_WINDOW_MS = 180_000;

export class Presence {
  private readonly seen = new Map<string, number>();
  private readonly listeners: Array<() => void> = [];

  constructor(private readonly now: () => number = Date.now) {}

  /** Records that window `id` is open now. */
  beat(id: string): void {
    this.seen.set(id, this.now());
    this.notify();
  }

  /** Forgets window `id` (it was closed). Unknown ids are ignored. */
  bye(id: string): void {
    this.seen.delete(id);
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

  private notify(): void {
    for (const cb of [...this.listeners]) cb();
  }
}
