import { DestroyRef, Injectable, inject, signal } from '@angular/core';

export type WindowRole = 'pending' | 'projector' | 'main' | 'waiting';
export type WaitingReason = 'other-window' | 'other-closed';
/** What this window asks the server for: 'auto' takes main only when there is none, 'take' takes it now, 'none' only reports. */
type Claim = 'auto' | 'take' | 'none';

export const PRESENCE_EVERY_MS = 30_000;
/** Tick of the presence timer: waiting and pending windows report every tick, main and projector every third one. */
const TICK_MS = 10_000;
/** sessionStorage flag: this tab was main, so a reload of it stays main. */
export const MAIN_FLAG = 'yllir.mainWindow';

function newWindowId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `w-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

function isProjectorPath(path: string): boolean {
  return path === '/projector' || path.startsWith('/projector/');
}

function setMainFlag(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(MAIN_FLAG, '1');
    else sessionStorage.removeItem(MAIN_FLAG);
  } catch {
    // storage blocked: a reload simply will not keep main
  }
}

function hasMainFlag(): boolean {
  try {
    return sessionStorage.getItem(MAIN_FLAG) === '1';
  } catch {
    return false;
  }
}

/**
 * Decides whether this window is the "main" master screen window of the campaign.
 * The server holds the single main window of the campaign (POST /api/presence answers the current mainId);
 * the others are "waiting". Every window (projector included) reports its presence to the server.
 */
@Injectable({ providedIn: 'root' })
export class WindowRoleService {
  private readonly destroyRef = inject(DestroyRef);

  readonly role = signal<WindowRole>('pending');
  readonly waitingReason = signal<WaitingReason>('other-window');
  readonly windowId: string = newWindowId();

  /** Set when the server has no presence route (an older server): this window is main and stops arbitrating. */
  private legacy = false;
  private tickCount = 0;

  constructor() {
    this.start();
  }

  /** Waiting window: asks the server to make this window the main one now. */
  useHere(): void {
    if (this.role() === 'waiting') void this.report('take');
  }

  /** Called by LiveService when the server announces a change of main on the live stream. */
  onMainChanged(mainId: string | null): void {
    if (this.role() === 'pending' || this.role() === 'projector') return;
    this.apply(mainId);
  }

  private start(): void {
    const wantsMain = new URLSearchParams(location.search).get('main') === '1';
    if (wantsMain) this.dropMainParam();
    const flagged = hasMainFlag();
    this.startPresence();

    if (isProjectorPath(location.pathname)) {
      this.role.set('projector');
      void this.report('none');
      return;
    }
    const firstClaim: Claim = wantsMain || flagged ? 'take' : 'auto';
    void this.report(firstClaim);
  }

  /** Sends one presence report and applies the mainId the server answers with. */
  private async report(claim: Claim): Promise<void> {
    if (this.legacy) return;
    let response: Response;
    try {
      response = await fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ windowId: this.windowId, claim }),
      });
    } catch {
      return; // network error: keep the current role
    }
    if (!response.ok) {
      if (response.status === 404) {
        this.legacy = true;
        this.role.set('main');
      }
      return;
    }
    let mainId: unknown;
    try {
      mainId = ((await response.json()) as { mainId?: unknown }).mainId;
    } catch {
      return;
    }
    if (typeof mainId === 'string' || mainId === null) this.apply(mainId);
  }

  /** Applies the server's answer: this window is main exactly when the server names it. */
  private apply(mainId: string | null): void {
    if (this.role() === 'projector') return;
    if (mainId === this.windowId) {
      this.role.set('main');
      setMainFlag(true);
      return;
    }
    this.role.set('waiting');
    this.waitingReason.set(mainId === null ? 'other-closed' : 'other-window');
    setMainFlag(false);
  }

  private tick(): void {
    this.tickCount += 1;
    const everyThird = this.tickCount % (PRESENCE_EVERY_MS / TICK_MS) === 0;
    switch (this.role()) {
      case 'projector':
        if (everyThird) void this.report('none');
        return;
      case 'main':
        if (everyThird) void this.report('auto');
        return;
      default:
        // waiting learns news every tick; pending retries as a plain report until the first answer arrives
        void this.report('none');
    }
  }

  private dropMainParam(): void {
    const url = new URL(location.href);
    url.searchParams.delete('main');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }

  /**
   * Tells the server this window is gone. fetch with keepalive is the main path (WebKit drops sendBeacon on
   * page exit); sendBeacon is used only when fetch is missing or throws synchronously.
   */
  private sendBye(): void {
    const body = JSON.stringify({ windowId: this.windowId });
    if (typeof fetch === 'function') {
      try {
        fetch('/api/presence/bye', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body,
        }).catch(() => {});
        return;
      } catch {
        // fetch threw synchronously: fall back to sendBeacon below
      }
    }
    navigator.sendBeacon?.('/api/presence/bye', new Blob([body], { type: 'text/plain' }));
  }

  private startPresence(): void {
    /** Set once the bye of this page is sent; reset when the page comes back from the back-forward cache. */
    let byeSent = false;
    const reportVisible = (): void => {
      void this.report(this.role() === 'main' ? 'auto' : 'none');
    };
    const onVisibility = (): void => {
      if (document.visibilityState !== 'visible') return;
      reportVisible();
    };
    const onPageHide = (): void => {
      if (byeSent) return;
      byeSent = true;
      this.sendBye();
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      if (!event.persisted) return;
      byeSent = false;
      reportVisible();
    };

    const timer = setInterval(() => this.tick(), TICK_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    window.addEventListener('pageshow', onPageShow);

    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    });
  }
}
