import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';

export type WindowRole = 'pending' | 'projector' | 'main' | 'waiting';
export type WaitingReason = 'other-window' | 'other-closed';

export const PRESENCE_EVERY_MS = 30_000;
/** How long a waiting window waits after its queued request is granted before it checks who holds the lock. */
export const WAIT_CHECK_MS = 3_000;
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

function isAbortError(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === 'AbortError';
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
 * Only one window per campaign holds the Web Lock `yllir-main:<slug>`; the others are "waiting".
 * Every window (projector included) reports its presence to the server.
 */
@Injectable({ providedIn: 'root' })
export class WindowRoleService {
  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly role = signal<WindowRole>('pending');
  readonly waitingReason = signal<WaitingReason>('other-window');
  readonly windowId: string = newWindowId();

  private lockName = 'yllir-main:campaign';
  private releaseMain: (() => void) | null = null;
  private waitQueued = false;
  private checkTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.start().catch(() => {});
  }

  /** Waiting window: steal the main lock and become the main window. */
  useHere(): void {
    if (this.role() === 'waiting') this.takeMain(true);
  }

  private async start(): Promise<void> {
    const wantsMain = new URLSearchParams(location.search).get('main') === '1';
    if (wantsMain) this.dropMainParam();
    this.startPresence();

    if (isProjectorPath(location.pathname)) {
      this.role.set('projector');
      return;
    }
    if (!navigator.locks) {
      this.role.set('main');
      return;
    }

    let slug = 'campaign';
    try {
      slug = (await this.api.status()).campaign.slug || slug;
    } catch {
      // keep the default lock name
    }
    this.lockName = `yllir-main:${slug}`;

    if (wantsMain || hasMainFlag()) {
      this.takeMain(true);
      return;
    }

    navigator.locks
      .request(this.lockName, { ifAvailable: true }, (lock) => {
        if (lock) {
          this.becomeMain();
          return new Promise<void>((resolve) => (this.releaseMain = resolve));
        }
        this.becomeWaiting('other-window');
        this.queueWait();
        return undefined;
      })
      .catch((error: unknown) => this.onLockLost(error));
  }

  private becomeMain(): void {
    this.role.set('main');
    setMainFlag(true);
  }

  private becomeWaiting(reason: WaitingReason): void {
    this.releaseMain = null;
    this.role.set('waiting');
    this.waitingReason.set(reason);
    setMainFlag(false);
  }

  private takeMain(steal: boolean): void {
    navigator.locks
      .request(this.lockName, steal ? { steal: true } : {}, () => {
        this.becomeMain();
        return new Promise<void>((resolve) => (this.releaseMain = resolve));
      })
      .catch((error: unknown) => this.onLockLost(error));
  }

  /** Another window stole the main lock: this window waits from now on. */
  private onLockLost(error: unknown): void {
    if (isAbortError(error) && this.role() === 'main') {
      this.becomeWaiting('other-window');
      this.queueWait();
    }
  }

  /**
   * Queues behind the main lock. When the queued request is granted the lock is released at once,
   * then after WAIT_CHECK_MS the lock is queried: held by someone means 'other-window', free means 'other-closed'.
   */
  private queueWait(): void {
    if (this.waitQueued || !navigator.locks) return;
    this.waitQueued = true;
    navigator.locks
      .request(this.lockName, () => {
        this.waitQueued = false;
        this.checkTimer = setTimeout(() => {
          this.checkTimer = null;
          void this.checkClosed();
        }, WAIT_CHECK_MS);
      })
      .catch(() => {
        this.waitQueued = false;
      });
  }

  private async checkClosed(): Promise<void> {
    if (this.role() !== 'waiting') return;
    let reason: WaitingReason = 'other-closed';
    try {
      const snapshot = await navigator.locks.query?.();
      if (snapshot) reason = snapshot.held?.some((lock) => lock.name === this.lockName) ? 'other-window' : 'other-closed';
    } catch {
      // query failed: treat as closed
    }
    if (this.role() === 'waiting') this.waitingReason.set(reason);
    this.queueWait();
  }

  private dropMainParam(): void {
    const url = new URL(location.href);
    url.searchParams.delete('main');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  }

  private startPresence(): void {
    const beat = (): void => {
      fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ windowId: this.windowId }),
      }).catch(() => {});
    };
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') beat();
    };
    const onPageHide = (): void => {
      navigator.sendBeacon?.(
        '/api/presence/bye',
        new Blob([JSON.stringify({ windowId: this.windowId })], { type: 'text/plain' }),
      );
    };

    beat();
    const timer = setInterval(beat, PRESENCE_EVERY_MS);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      if (this.checkTimer) clearTimeout(this.checkTimer);
      this.checkTimer = null;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      this.releaseMain?.();
      this.releaseMain = null;
    });
  }
}
