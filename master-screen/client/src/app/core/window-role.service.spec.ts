import { EnvironmentInjector, Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAIN_FLAG, WindowRoleService } from './window-role.service';

type Claim = 'auto' | 'take' | 'none';

/**
 * In-memory stand-in for the server's presence route: it keeps one mainId for the campaign and
 * answers each claim the way the server does. Several WindowRoleService instances share it.
 */
class FakeServer {
  mainId: string | null = null;
  routeMissing = false;
  readonly claims: Array<{ windowId: string; claim: Claim }> = [];

  presence(init?: RequestInit): Response {
    if (this.routeMissing) return new Response(null, { status: 404 });
    const { windowId, claim } = JSON.parse(String(init?.body)) as { windowId: string; claim: Claim };
    this.claims.push({ windowId, claim });
    if ((claim === 'auto' && this.mainId === null) || claim === 'take') this.mainId = windowId;
    return new Response(JSON.stringify({ mainId: this.mainId }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  bye(windowId: string): void {
    if (this.mainId === windowId) this.mainId = null;
  }
}

let server: FakeServer;
let fetchMock: ReturnType<typeof vi.fn>;
let beacon: ReturnType<typeof vi.fn>;
let injectors: EnvironmentInjector[];

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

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

beforeEach(() => {
  server = new FakeServer();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/presence/bye') {
      server.bye((JSON.parse(String(init?.body)) as { windowId: string }).windowId);
      return new Response(null, { status: 204 });
    }
    if (url !== '/api/presence') return new Response(null, { status: 404 });
    return server.presence(init);
  });
  vi.stubGlobal('fetch', fetchMock);
  beacon = vi.fn((url: string, data: Blob) => {
    if (url === '/api/presence/bye') void readBlob(data).then((text) => server.bye((JSON.parse(text) as { windowId: string }).windowId));
    return true;
  });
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
  delete (navigator as unknown as { sendBeacon?: unknown }).sendBeacon;
  window.history.replaceState(null, '', '/');
});

describe('WindowRoleService', () => {
  it('the first window becomes main when the server has no main', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));
    expect(server.mainId).toBe(service.windowId);
    expect(sessionStorage.getItem(MAIN_FLAG)).toBe('1');
  });

  it('a second window is waiting for the other window', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));
    expect(second.service.waitingReason()).toBe('other-window');
    expect(first.service.role()).toBe('main');
    expect(sessionStorage.getItem(MAIN_FLAG)).toBeNull();
  });

  it('useHere() makes the waiting window main, and the former main waiting once the live event arrives', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));

    second.service.useHere();
    await vi.waitFor(() => expect(second.service.role()).toBe('main'));
    expect(server.mainId).toBe(second.service.windowId);

    first.service.onMainChanged(second.service.windowId);
    expect(first.service.role()).toBe('waiting');
    expect(first.service.waitingReason()).toBe('other-window');
  });

  it('when the main window closes, the waiting one learns other-closed on its next report and stays waiting', async () => {
    vi.useFakeTimers();
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));
    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));

    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(server.mainId).toBeNull());

    await vi.advanceTimersByTimeAsync(10_000);
    await vi.waitFor(() => expect(second.service.waitingReason()).toBe('other-closed'));
    expect(second.service.role()).toBe('waiting');
  });

  it('pagehide sends the bye by fetch with keepalive, not by sendBeacon', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));
    fetchMock.mockClear();

    window.dispatchEvent(new Event('pagehide'));
    const byes = fetchMock.mock.calls.filter(([url]) => url === '/api/presence/bye');
    expect(byes).toHaveLength(1);
    expect(byes[0][1]).toMatchObject({ method: 'POST', keepalive: true });
    expect(JSON.parse(String(byes[0][1]?.body))).toEqual({ windowId: service.windowId });
    expect(beacon).not.toHaveBeenCalled();
  });

  it('pagehide then beforeunload sends only one bye', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));
    fetchMock.mockClear();

    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('beforeunload'));
    const byes = fetchMock.mock.calls.filter(([url]) => url === '/api/presence/bye');
    expect(byes).toHaveLength(1);
  });

  it('a page restored from the back-forward cache reports again and can send a bye again', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));

    window.dispatchEvent(new Event('pagehide'));
    const restored = new Event('pageshow');
    Object.defineProperty(restored, 'persisted', { value: true });
    window.dispatchEvent(restored);
    await vi.waitFor(() => expect(server.claims.at(-1)).toEqual({ windowId: service.windowId, claim: 'auto' }));

    fetchMock.mockClear();
    window.dispatchEvent(new Event('pagehide'));
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/presence/bye')).toHaveLength(1);
  });

  it('when fetch is missing, the bye goes by sendBeacon', async () => {
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));
    vi.stubGlobal('fetch', undefined);

    window.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon.mock.calls[0][0]).toBe('/api/presence/bye');
    await vi.waitFor(() => expect(server.mainId).toBeNull());
  });

  it('a waiting window reports every 10 s and a main window every 30 s', async () => {
    vi.useFakeTimers();
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));
    const second = create('/live');
    await vi.waitFor(() => expect(second.service.role()).toBe('waiting'));
    server.claims.length = 0;

    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.claims).toEqual([{ windowId: second.service.windowId, claim: 'none' }]);

    await vi.advanceTimersByTimeAsync(20_000);
    expect(server.claims.filter((c) => c.claim === 'auto')).toEqual([{ windowId: first.service.windowId, claim: 'auto' }]);
    expect(first.service.role()).toBe('main');
  });

  it('?main=1 takes main and removes the parameter at once', async () => {
    const first = create('/live');
    await vi.waitFor(() => expect(first.service.role()).toBe('main'));

    const second = create('/live?main=1');
    expect(window.location.search).not.toContain('main=1');
    await vi.waitFor(() => expect(second.service.role()).toBe('main'));
    expect(server.claims.at(-1)).toEqual({ windowId: second.service.windowId, claim: 'take' });
    expect(window.location.search).not.toContain('main=1');

    first.service.onMainChanged(second.service.windowId);
    expect(first.service.role()).toBe('waiting');
  });

  it('a reloaded main tab (session flag set) claims main with take', async () => {
    const other = create('/live');
    await vi.waitFor(() => expect(other.service.role()).toBe('main'));

    const reloaded = create('/live', true);
    await vi.waitFor(() => expect(reloaded.service.role()).toBe('main'));
    expect(server.claims.at(-1)).toEqual({ windowId: reloaded.service.windowId, claim: 'take' });
    expect(sessionStorage.getItem(MAIN_FLAG)).toBe('1');
  });

  it('the projector window is never main or waiting and only sends none claims', async () => {
    vi.useFakeTimers();
    const { service } = create('/projector');
    await vi.waitFor(() => expect(service.role()).toBe('projector'));

    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.claims.length).toBeGreaterThan(1);
    expect(server.claims.every((c) => c.claim === 'none')).toBe(true);
    expect(service.role()).toBe('projector');
  });

  it('an older server without the presence route makes the window main and stops reporting', async () => {
    vi.useFakeTimers();
    server.routeMissing = true;
    const { service } = create('/live');
    await vi.waitFor(() => expect(service.role()).toBe('main'));

    const calls = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock.mock.calls.length).toBe(calls);
    expect(service.role()).toBe('main');
  });
});
