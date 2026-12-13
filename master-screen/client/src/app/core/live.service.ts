import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { Observable, Subject, filter, map } from 'rxjs';
import type { LiveEvent } from '@shared/types';
import { type BootIdentity, helloAction, isTyping } from './hello-check';
import { ApiService } from './api.service';
import { MAIN_FLAG, WindowRoleService } from './window-role.service';

const EVENT_NAMES = [
  'hello', 'files', 'changes', 'conversations', 'message', 'delta', 'turn', 'open', 'status', 'live', 'music', 'musicstate', 'settings', 'window',
] as const satisfies readonly LiveEvent['event'][];

export type LiveData<K extends LiveEvent['event']> = Extract<LiveEvent, { event: K }>['data'];

/**
 * Reloads the page as a window that is no longer main: the sessionStorage flag is removed first, so the
 * window the launcher opens after an update keeps the main role. A manual reload (F5) does not go through here.
 */
export function reloadAsWaiting(doReload: () => void, storage: Storage | undefined = globalThis.sessionStorage): void {
  try {
    storage?.removeItem(MAIN_FLAG);
  } catch {
    // storage unavailable: nothing to give up
  }
  doReload();
}

function isHidden(): boolean {
  return document.visibilityState === 'hidden';
}

/** Delay before reconnect attempt `attempt` (0-based): 500 ms, doubling, capped at 15 s. */
export function reconnectDelay(attempt: number, baseMs = 500, maxMs = 15_000): number {
  const n = Math.min(Math.max(0, Math.floor(attempt)), 30);
  return Math.min(maxMs, baseMs * 2 ** n);
}

/**
 * The single EventSource on /api/events. It is closed while the tab is hidden, so
 * background master tabs do not hold browser connections (the projector needs them),
 * and it reopens when the tab is visible again. Any drop closes the stream and
 * reconnects with backoff. Because an EventSource cannot send Last-Event-ID after a
 * manual reconnect, `resync$` fires on every reconnect (and on the reopen after a
 * hidden tab) so listeners refetch what they show.
 */
@Injectable({ providedIn: 'root' })
export class LiveService {
  readonly connected = signal(false);
  /** True when a newer master screen is running on the server, and the master is typing: offer a reload. */
  readonly updateReady = signal(false);
  /** True when the server now serves another campaign: the stream is closed and not reopened. */
  readonly otherCampaign = signal(false);
  /** Replaceable in tests. */
  reload: () => void = () => reloadAsWaiting(() => location.reload());

  private readonly events = new Subject<LiveEvent>();
  private readonly resyncs = new Subject<void>();
  /** Emits after every reconnect (not on the first connect): refetch the visible state. */
  readonly resync$: Observable<void> = this.resyncs.asObservable();

  private source: EventSource | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private everConnected = false;
  /** True when the stream was closed because the tab is hidden, and must reopen when visible. */
  private paused = false;
  /** Identity seen at the first hello of this page; later hellos are compared with it. */
  private boot: BootIdentity | null = null;
  /** Set when the server serves another campaign: connect() then does nothing. */
  private stopped = false;
  /** True only in the main window: the other windows hold no live stream (browser connection limit). */
  private allowed = false;
  private readonly role = inject(WindowRoleService);
  private readonly api = inject(ApiService);

  constructor() {
    const destroyRef = inject(DestroyRef);
    // Baseline from the page itself: a window that waited through an update must not take the new server's first hello as its baseline.
    this.api
      .status()
      .then((s) => {
        if (this.boot === null) this.boot = { screenVersion: s.screenVersion, campaignSlug: s.campaign.slug };
      })
      .catch(() => {});
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    destroyRef.onDestroy(() => {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.close();
    });
    this.paused = isHidden();
    effect(() => {
      const ok = this.role.role() === 'main';
      untracked(() => this.setAllowed(ok));
    });
    this.setAllowed(this.role.role() === 'main');
  }

  /** Opens the stream when this window becomes the main one, closes it when it stops being main. */
  private setAllowed(ok: boolean): void {
    if (ok && !this.allowed) {
      this.allowed = true;
      this.attempt = 0;
      this.connect();
    } else if (!ok && this.allowed) {
      this.allowed = false;
      this.close();
      this.connected.set(false);
    }
  }

  private readonly onVisibilityChange = (): void => {
    if (isHidden()) {
      this.paused = true;
      this.close();
      return;
    }
    if (!this.paused) return;
    this.paused = false;
    this.attempt = 0;
    this.connect();
  };

  on<K extends LiveEvent['event']>(name: K): Observable<LiveData<K>> {
    return this.events.pipe(
      filter((event): event is Extract<LiveEvent, { event: K }> => event.event === name),
      map((event) => event.data as LiveData<K>),
    );
  }

  private connect(): void {
    if (!this.allowed) return;
    if (this.stopped) return;
    // The projector window holds no live stream: browsers allow only ~6 HTTP/1.1 connections per origin,
    // and the images it must show would queue behind this one. Same test as app.ts `isProjector`.
    if (typeof EventSource === 'undefined') return;
    if (location.pathname === '/projector' || location.pathname.startsWith('/projector/')) return;
    // A hidden tab opens no stream; the visibilitychange listener reopens it when the tab is visible.
    if (isHidden()) return;
    const source = new EventSource('/api/events');
    this.source = source;
    source.onopen = () => {
      this.attempt = 0;
      this.connected.set(true);
      if (this.everConnected) this.resyncs.next();
      this.everConnected = true;
    };
    source.onerror = () => this.lose();
    for (const name of EVENT_NAMES) {
      source.addEventListener(name, (message) => this.dispatch(name, message as MessageEvent));
    }
  }

  private dispatch(name: (typeof EVENT_NAMES)[number], message: MessageEvent): void {
    let data: unknown;
    try {
      data = JSON.parse(String(message.data));
    } catch {
      return;
    }
    if (name === 'hello') this.checkHello(data);
    if (name === 'window') this.checkWindow(data);
    this.events.next({ event: name, data } as LiveEvent);
  }

  private checkWindow(data: unknown): void {
    if (typeof data !== 'object' || data === null || !('mainId' in data)) return;
    const { mainId } = data as { mainId: unknown };
    if (typeof mainId === 'string' || mainId === null) this.role.onMainChanged(mainId);
  }

  private checkHello(data: unknown): void {
    if (typeof data !== 'object' || data === null) return;
    const { screenVersion, campaignSlug } = data as Record<string, unknown>;
    if (typeof screenVersion !== 'string' || typeof campaignSlug !== 'string') return;
    const hello: BootIdentity = { screenVersion, campaignSlug };
    if (this.boot === null) {
      this.boot = hello;
      return;
    }
    switch (helloAction(this.boot, hello, isTyping())) {
      case 'reload':
        this.reload();
        break;
      case 'offer-reload':
        this.updateReady.set(true);
        break;
      case 'other-campaign':
        this.otherCampaign.set(true);
        this.stopped = true;
        this.close();
        break;
      case 'none':
        break;
    }
  }

  private lose(): void {
    this.connected.set(false);
    this.close();
    const delay = reconnectDelay(this.attempt);
    this.attempt += 1;
    this.timer = setTimeout(() => this.connect(), delay);
  }

  private close(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.source?.close();
    this.source = null;
  }
}
