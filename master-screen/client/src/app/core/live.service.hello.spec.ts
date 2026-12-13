import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HelloEvent } from '@shared/types';
import { LiveService } from './live.service';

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

describe('LiveService hello identity check', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    // The service opens no stream in a hidden tab, and a headless CI browser may report one: pin it visible.
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    window.history.replaceState({}, '', '/');
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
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
});
