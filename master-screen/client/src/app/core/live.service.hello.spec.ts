import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HelloEvent, StatusResponse } from '@shared/types';
import { ApiService } from './api.service';
import { LiveService, reloadAsWaiting } from './live.service';
import { WindowRoleService } from './window-role.service';
import { MAIN_FLAG } from './window-role.service';

/** A minimal EventSource: records the listeners the service adds so a test can fire them. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readonly listeners = new Map<string, (message: MessageEvent) => void>();
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(name: string, listener: (message: MessageEvent) => void): void {
    this.listeners.set(name, listener);
  }
  close(): void {
    this.closed = true;
  }
}

function sendHello(source: FakeEventSource, hello: HelloEvent): void {
  source.listeners.get('hello')?.({ data: JSON.stringify(hello) } as MessageEvent);
}

const first: HelloEvent = { serverTime: '2026-12-13T10:00:00Z', screenVersion: '1.0.0', campaignSlug: 'camp' };

/** The page's own identity from GET /status; `pending` keeps it unresolved unless a test sets it. */
const api = { status: vi.fn<() => Promise<StatusResponse>>() };

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('LiveService hello identity check', () => {
  beforeEach(() => {
    api.status.mockImplementation(() => new Promise<StatusResponse>(() => {}));
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    // The service opens no stream in a hidden tab, and a headless CI browser may report one: pin it visible.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    window.history.replaceState({}, '', '/');
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: ApiService, useValue: api }, { provide: WindowRoleService, useValue: { role: signal('main'), onMainChanged: () => {} } }],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    TestBed.resetTestingModule();
  });

  it('first hello stores the identity and does not reload', () => {
    const live = TestBed.inject(LiveService);
    const reload = vi.fn();
    live.reload = reload;

    sendHello(FakeEventSource.instances[0], first);

    expect(reload).not.toHaveBeenCalled();
    expect(live.updateReady()).toBe(false);
    expect(live.otherCampaign()).toBe(false);
  });

  it('a hello with another screenVersion reloads once', () => {
    const live = TestBed.inject(LiveService);
    const reload = vi.fn();
    live.reload = reload;
    const source = FakeEventSource.instances[0];

    sendHello(source, first);
    sendHello(source, { ...first, screenVersion: '1.1.0' });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a hello with another campaignSlug sets otherCampaign, closes the stream and does not reload', () => {
    const live = TestBed.inject(LiveService);
    const reload = vi.fn();
    live.reload = reload;
    const source = FakeEventSource.instances[0];

    sendHello(source, first);
    sendHello(source, { ...first, campaignSlug: 'other' });

    expect(live.otherCampaign()).toBe(true);
    expect(reload).not.toHaveBeenCalled();
    expect(source.closed).toBe(true);
  });

  it('a window that waited through an update reloads on its first hello when the page already knew the old version', async () => {
    api.status.mockResolvedValue({ screenVersion: '1.0.0', campaign: { slug: 's' } } as unknown as StatusResponse);
    const live = TestBed.inject(LiveService);
    const reload = vi.fn();
    live.reload = reload;
    await flush();

    sendHello(FakeEventSource.instances[0], { ...first, campaignSlug: 's', screenVersion: '1.1.0' });

    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('without a status answer the first hello only sets the baseline, and a later different one reloads', async () => {
    api.status.mockRejectedValue(new Error('offline'));
    const live = TestBed.inject(LiveService);
    const reload = vi.fn();
    live.reload = reload;
    const source = FakeEventSource.instances[0];
    await flush();

    sendHello(source, first);
    expect(reload).not.toHaveBeenCalled();
    sendHello(source, { ...first, screenVersion: '1.1.0' });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('reloadAsWaiting', () => {
  it('removes the main-window flag before reloading', () => {
    const storage = { removeItem: vi.fn() } as unknown as Storage;
    const doReload = vi.fn(() => expect(storage.removeItem).toHaveBeenCalledWith(MAIN_FLAG));

    reloadAsWaiting(doReload, storage);

    expect(storage.removeItem).toHaveBeenCalledWith('yllir.mainWindow');
    expect(doReload).toHaveBeenCalledTimes(1);
  });

  it('still reloads when storage throws', () => {
    const storage = {
      removeItem: () => {
        throw new Error('blocked');
      },
    } as unknown as Storage;
    const doReload = vi.fn();

    reloadAsWaiting(doReload, storage);

    expect(doReload).toHaveBeenCalledTimes(1);
  });
});
