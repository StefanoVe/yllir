import { type WritableSignal, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CockpitSessionView } from '@shared/cockpit-types';
import { WindowRoleService, type WindowRole } from '../core/window-role.service';
import { CockpitService } from './cockpit.service';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((message: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

function session(id: string): CockpitSessionView {
  return {
    id,
    title: 'Session one',
    history: [],
    messages: [],
    turns: [],
    state: { position: { location: '', moment: '', summary: '' }, party: [], board: { modules: [], frames: [], links: [], highlightId: null }, ledger: [], combat: null },
  } as unknown as CockpitSessionView;
}

describe('CockpitService window role', () => {
  let role: WritableSignal<WindowRole>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(JSON.stringify(session('s1')), { headers: { 'content-type': 'application/json' } }))),
    );
    role = signal<WindowRole>('main');
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: WindowRoleService, useValue: { role } }],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('opens no session stream while the window is not the main one', async () => {
    role.set('waiting');
    const service = TestBed.inject(CockpitService);
    await service.select('s1');
    TestBed.tick();
    expect(service.session()?.id).toBe('s1');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('opens the attached session stream when the window becomes main, and closes it when waiting again', async () => {
    role.set('waiting');
    const service = TestBed.inject(CockpitService);
    await service.select('s1');

    role.set('main');
    TestBed.tick();
    expect(FakeEventSource.instances.map((s) => s.url)).toEqual(['/api/cockpit/sessions/s1/events']);

    role.set('waiting');
    TestBed.tick();
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(service.session()?.id).toBe('s1');
    expect(FakeEventSource.instances).toHaveLength(1);
  });
});
