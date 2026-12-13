import { type WritableSignal, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveService } from './live.service';
import { type WindowRole, WindowRoleService } from './window-role.service';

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

describe('LiveService window role', () => {
  let role: WritableSignal<WindowRole>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    window.history.replaceState({}, '', '/');
    role = signal<WindowRole>('waiting');
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: WindowRoleService, useValue: { role } }],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('opens no stream while the window is not the main one', () => {
    TestBed.inject(LiveService);
    TestBed.tick();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('opens one stream when the window becomes main, and closes it when it is waiting again', () => {
    const live = TestBed.inject(LiveService);

    role.set('main');
    TestBed.tick();
    expect(FakeEventSource.instances.map((s) => s.url)).toEqual(['/api/events']);
    expect(FakeEventSource.instances[0].closed).toBe(false);

    role.set('waiting');
    TestBed.tick();
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(live.connected()).toBe(false);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it('reopens when the window is main again, and resyncs once it connects', () => {
    const live = TestBed.inject(LiveService);
    const resyncs: void[] = [];
    live.resync$.subscribe(() => resyncs.push(undefined));
    role.set('main');
    TestBed.tick();
    FakeEventSource.instances[0].onopen?.();

    role.set('waiting');
    TestBed.tick();
    role.set('main');
    TestBed.tick();

    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1].closed).toBe(false);
    FakeEventSource.instances[1].onopen?.();
    expect(resyncs).toHaveLength(1);
  });

  it('a waiting window opens no stream when it becomes visible', () => {
    TestBed.inject(LiveService);
    TestBed.tick();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
