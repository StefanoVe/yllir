import { type WritableSignal, provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowRoleService, type WindowRole } from '../../core/window-role.service';
import { CombatChatService } from './combat-chat.service';

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  onmessage: ((message: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

describe('CombatChatService window role', () => {
  let role: WritableSignal<WindowRole>;

  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(new Response(JSON.stringify({ id: 'th1', messages: [], turns: [] }), { headers: { 'content-type': 'application/json' } })),
      ),
    );
    role = signal<WindowRole>('waiting');
    TestBed.configureTestingModule({
      providers: [CombatChatService, provideZonelessChangeDetection(), { provide: WindowRoleService, useValue: { role } }],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('opens no thread stream while the window is not the main one', async () => {
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');
    TestBed.tick();
    expect(service.session()?.id).toBe('th1');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('opens the thread stream when the window becomes main, and closes it when waiting again', async () => {
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');

    role.set('main');
    TestBed.tick();
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(FakeEventSource.instances[0].url).toBe('/api/cockpit/sessions/th1/events');

    role.set('waiting');
    TestBed.tick();
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(service.session()?.id).toBe('th1');
  });
});
