import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CombatChatService } from './combat-chat.service';
import { WindowRoleService } from '../../core/window-role.service';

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

let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

const STAMP = '2026-11-12T10:00:00Z';

/** The thread th1 starts with no messages; a later GET returns one, as if the thread changed while hidden. */
function installServer(calls: string[]) {
  let loads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);
      if (url === '/api/cockpit/sessions/th1' && method === 'GET') {
        loads += 1;
        const messages = loads === 1 ? [] : [{ id: 'm9', role: 'agent', text: 'Missed while hidden', at: STAMP, turnId: 'turn1', status: 'complete' }];
        return Promise.resolve(new Response(JSON.stringify({ id: 'th1', messages, turns: [] }), { headers: { 'content-type': 'application/json' } }));
      }
      return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
    }),
  );
}

describe('CombatChatService visibility', () => {
  let calls: string[];

  beforeEach(() => {
    FakeEventSource.instances = [];
    calls = [];
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    vi.stubGlobal('EventSource', FakeEventSource);
    installServer(calls);
    TestBed.configureTestingModule({ providers: [CombatChatService, { provide: WindowRoleService, useValue: { role: signal('main') } }] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (document as unknown as { visibilityState?: unknown }).visibilityState;
    TestBed.resetTestingModule();
  });

  it('closes the thread stream when the tab becomes hidden', async () => {
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');
    const source = FakeEventSource.instances[0];

    setVisibility('hidden');

    expect(source.closed).toBe(true);
    expect(service.session()?.id).toBe('th1');
  });

  it('refetches the thread and reopens its stream when visible again', async () => {
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');
    setVisibility('hidden');

    setVisibility('visible');

    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(calls.filter((c) => c === 'GET /api/cockpit/sessions/th1')).toHaveLength(2);
    expect(FakeEventSource.instances[1].url).toBe('/api/cockpit/sessions/th1/events');
    expect(service.session()?.messages.map((m) => m.text)).toEqual(['Missed while hidden']);
  });

  it('does nothing on becoming visible when no thread is bound', () => {
    TestBed.inject(CombatChatService);
    setVisibility('hidden');
    setVisibility('visible');
    expect(calls).toEqual([]);
    expect(FakeEventSource.instances).toHaveLength(0);
  });
});
