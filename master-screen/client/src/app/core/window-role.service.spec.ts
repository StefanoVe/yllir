import { EnvironmentInjector, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiService } from './api.service';
import { MAIN_FLAG, PRESENCE_EVERY_MS, WAIT_CHECK_MS, WindowRoleService } from './window-role.service';

interface Holder {
  token: object;
  abort: (error: unknown) => void;
}

/** Minimal in-memory navigator.locks: ifAvailable, steal, and queued requests. */
class FakeLocks {
  readonly held = new Map<string, Holder>();
  readonly requested: string[] = [];
  private readonly queues = new Map<string, Array<() => void>>();

  query(): Promise<{ held: Array<{ name: string }>; pending: Array<{ name: string }> }> {
    return Promise.resolve({ held: [...this.held.keys()].map((name) => ({ name })), pending: [] });
  }

  request(name: string, optionsOrCallback: unknown, maybeCallback?: unknown): Promise<unknown> {
    const isFn = typeof optionsOrCallback === 'function';
    const options = (isFn ? {} : (optionsOrCallback ?? {})) as { ifAvailable?: boolean; steal?: boolean };
    const callback = (isFn ? optionsOrCallback : maybeCallback) as (lock: unknown) => unknown;
    this.requested.push(name);

    if (options.ifAvailable && this.held.has(name)) {
      return Promise.resolve().then(() => callback(null));
    }

    return new Promise((resolve, reject) => {
      const grant = (): void => {
        const token = {};
        const finish = (): void => {
          if (this.held.get(name)?.token !== token) return;
          this.held.delete(name);
          this.queues.get(name)?.shift()?.();
        };
        this.held.set(name, { token, abort: reject });
        let result: unknown;
        try {
          result = callback({ name });
        } catch (error) {
          finish();
          reject(error);
          return;
        }
        Promise.resolve(result).then(
          (value) => {
            finish();
            resolve(value);
          },
          (error) => {
            finish();
            reject(error);
          },
        );
      };

      if (options.steal) {
        const current = this.held.get(name);
        if (current) {
          this.held.delete(name);
          current.abort(new DOMException('stolen', 'AbortError'));
        }
        grant();
      } else if (this.held.has(name)) {
        const queue = this.queues.get(name) ?? [];
        queue.push(grant);
        this.queues.set(name, queue);
      } else {
        grant();
      }
    });
  }
}

const apiStub = { status: async () => ({ campaign: { slug: 's' } }) };

let locks: FakeLocks;
let fetchMock: ReturnType<typeof vi.fn>;
let beacon: ReturnType<typeof vi.fn>;
let injectors: EnvironmentInjector[];

/**
 * Creates one WindowRoleService in its own injector, so that it can be destroyed on its own.
 * `reload` sets the session flag, as a reload of a tab that was main would; otherwise the tab starts without it.
 */
function create(path: string, reload = false): { service: WindowRoleService; injector: EnvironmentInjector } {
  window.history.replaceState(null, '', path);
  if (reload) sessionStorage.setItem(MAIN_FLAG, '1');
  else sessionStorage.removeItem(MAIN_FLAG);
  const injector = Injector.create({
    providers: [{ provide: WindowRoleService, useClass: WindowRoleService }],
    parent: TestBed.inject(EnvironmentInjector),
  }) as EnvironmentInjector;
  injectors.push(injector);
  return { service: injector.get(WindowRoleService), injector };
}

const presenceBeats = (): number =>
  fetchMock.mock.calls.filter((call) => call[0] === '/api/presence').length;

beforeEach(() => {
  TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: apiStub }] });
  locks = new FakeLocks();
  Object.defineProperty(navigator, 'locks', { value: locks, configurable: true });
  fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  beacon = vi.fn().mockReturnValue(true);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  injectors = [];
  sessionStorage.clear();
  window.history.replaceState(null, '', '/live');
});

afterEach(() => {
  for (const injector of injectors) {
    try {
      injector.destroy();
    } catch {
      // already destroyed by the test
    }
  }
  vi.useRealTimers();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  delete (navigator as unknown as { locks?: unknown }).locks;
  delete (navigator as unknown as { sendBeacon?: unknown }).sendBeacon;
  window.history.replaceState(null, '', '/');
});

describe('WindowRoleService', () => {
  it('becomes main when the lock is free', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).not.toBe('pending'));
    expect(service.role()).toBe('main');
  });

  it('a second window is waiting for the other window', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));
    expect(second.service.waitingReason()).toBe('other-window');
    expect(first.service.role()).toBe('main');
  });

  it('?main=1 steals the lock and removes the parameter', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live?main=1');
    expect(window.location.search).not.toContain('main=1');
    await vi.waitFor(() => expect(second.service.role()).toBe('main'));
    await vi.waitFor(() => expect(first.service.role()).toBe('waiting'));
    expect(first.service.waitingReason()).toBe('other-window');
    expect(window.location.search).not.toContain('main=1');
  });

  it('useHere() on a waiting window makes it main and the former main waiting', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));

    second.service.useHere();
    await vi.waitFor(() => expect(second.service.role()).toBe('main'));
    await vi.waitFor(() => expect(first.service.role()).toBe('waiting'));
  });

  it('when the main window closes, the waiting one reports other-closed after the check and stays waiting', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));
    await vi.waitFor(() => expect(locks.held.size).toBe(1));

    first.injector.destroy();
    await vi.waitFor(() => expect(second.service.waitingReason()).toBe('other-closed'), { timeout: WAIT_CHECK_MS + 2000 });
    expect(second.service.role()).toBe('waiting');
  }, WAIT_CHECK_MS + 5000);

  it('a reloaded main window (session flag set) starts as main while another window holds the lock', async () => {
    const other = create('/live');
    await vi.waitFor(() => expect(other.service.role()).toBe('main'));

    const reloaded = create('/live', true);
    await vi.waitFor(() => expect(reloaded.service.role()).toBe('main'));
    await vi.waitFor(() => expect(other.service.role()).toBe('waiting'));
    expect(other.service.waitingReason()).toBe('other-window');
  });

  it('a waiting window keeps other-window when another window takes the lock within the check', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));

    first.injector.destroy();
    await vi.waitFor(() => expect(locks.held.size).toBe(0));
    const third = create('/live');
    await vi.waitFor(() => expect(third.service.role()).toBe('main'));

    await new Promise((resolve) => setTimeout(resolve, WAIT_CHECK_MS + 200));
    expect(second.service.role()).toBe('waiting');
    expect(second.service.waitingReason()).toBe('other-window');
  }, WAIT_CHECK_MS + 5000);

  it('the projector window is never main or waiting and takes no lock', async () => {
    const { service } = create('/projector');
    await vi.waitFor(() => expect(service.role()).toBe('projector'));
    expect(locks.requested).toHaveLength(0);
  });

  it('without navigator.locks the window is main', async () => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));
  });

  it('reports presence at start, every interval, and says bye on pagehide', async () => {
    vi.useFakeTimers();
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).not.toBe('pending'));

    expect(fetchMock).toHaveBeenCalledWith('/api/presence', expect.objectContaining({ method: 'POST' }));
    const beforeInterval = presenceBeats();
    expect(beforeInterval).toBeGreaterThanOrEqual(1);

    vi.advanceTimersByTime(PRESENCE_EVERY_MS);
    expect(presenceBeats()).toBe(beforeInterval + 1);

    window.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledWith('/api/presence/bye', expect.any(Blob));
  });
});
