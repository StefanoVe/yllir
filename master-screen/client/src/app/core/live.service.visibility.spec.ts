import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveService } from './live.service';
import { WindowRoleService } from './window-role.service';

/** Records every EventSource the service opens, and whether it was closed. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.closed = true;
  }
}

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('LiveService visibility', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.stubGlobal('EventSource', FakeEventSource);
    window.history.replaceState({}, '', '/');
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), { provide: WindowRoleService, useValue: { role: signal('main'), onMainChanged: () => {} } }] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    // The last test leaves the address on /projector: other spec files share this page, so put it back.
    window.history.replaceState({}, '', '/');
    TestBed.resetTestingModule();
  });

  it('opens nothing when the tab is hidden at start, and opens once it is visible', () => {
    visibility = 'hidden';
    TestBed.inject(LiveService);
    expect(FakeEventSource.instances).toHaveLength(0);

    setVisibility('visible');
    expect(FakeEventSource.instances.map((s) => s.url)).toEqual(['/api/events']);
  });

  it('closes the stream when the tab becomes hidden', () => {
    TestBed.inject(LiveService);
    const source = FakeEventSource.instances[0];

    setVisibility('hidden');

    expect(source.closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('reopens /api/events when visible again and emits resync$ after the reopen connects', () => {
    const live = TestBed.inject(LiveService);
    const resyncs: void[] = [];
    live.resync$.subscribe(() => resyncs.push(undefined));
    FakeEventSource.instances[0].onopen?.();

    setVisibility('hidden');
    expect(resyncs).toHaveLength(0);
    setVisibility('visible');

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toBe('/api/events');
    FakeEventSource.instances[1].onopen?.();
    expect(resyncs).toHaveLength(1);
  });

  it('does not reopen when the tab becomes visible while already connected', () => {
    TestBed.inject(LiveService);
    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].closed).toBe(false);
  });

  it('a hidden tab does not reopen from a pending reconnect timer', () => {
    vi.useFakeTimers();
    TestBed.inject(LiveService);
    FakeEventSource.instances[0].onerror?.();
    expect(FakeEventSource.instances).toHaveLength(1);

    setVisibility('hidden');
    vi.advanceTimersByTime(60_000);

    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('the projector route still opens no stream, even when the tab toggles', () => {
    window.history.replaceState({}, '', '/projector');
    TestBed.inject(LiveService);
    setVisibility('hidden');
    setVisibility('visible');
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
