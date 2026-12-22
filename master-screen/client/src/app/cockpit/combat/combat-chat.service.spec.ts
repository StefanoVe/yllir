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
  emit(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function json(value: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } }));
}

const STAMP = '2026-11-12T10:00:00Z';

/** The reply of the combat clear route: a new thread on success, or a refusal. */
interface ClearReply {
  status: number;
  body: unknown;
  /** When given, the reply waits for it to resolve, so the test can change the page meanwhile. */
  gate?: Promise<void>;
}

function installServer(clear: ClearReply = { status: 200, body: { threadId: 'th2' } }) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      if (url === '/api/cockpit/sessions/t1/combat/thread' && method === 'POST') return json({ threadId: 'th1' });
      if (url === '/api/cockpit/sessions/th1' && method === 'GET') return json({ id: 'th1', messages: [], turns: [] });
      if (url === '/api/cockpit/sessions/th1/messages' && method === 'POST') return json({});
      if (url === '/api/cockpit/sessions/t1/combat/thread/clear' && method === 'POST') {
        const reply = json(clear.body, clear.status);
        return clear.gate ? clear.gate.then(() => reply) : reply;
      }
      if (url === '/api/cockpit/sessions/th2' && method === 'GET') return json({ id: 'th2', messages: [], turns: [] });
      return json({ error: 'not found' }, 404);
    }),
  );
  return calls;
}

describe('CombatChatService', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    TestBed.configureTestingModule({ providers: [CombatChatService, { provide: WindowRoleService, useValue: { role: signal('main') } }] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates the combat thread on the first message, then sends the message to it', async () => {
    const calls = installServer();
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', null);

    await service.send('Find the map', 'c1');

    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      'POST /api/cockpit/sessions/t1/combat/thread',
      'GET /api/cockpit/sessions/th1',
      'POST /api/cockpit/sessions/th1/messages',
    ]);
    expect(calls.at(-1)?.body).toEqual({ text: 'Find the map', clientId: 'c1' });
    expect(service.session()?.id).toBe('th1');
    expect(FakeEventSource.instances.at(-1)?.url).toBe('/api/cockpit/sessions/th1/events');
  });

  it('applies a message event and then a delta event to the thread', async () => {
    installServer();
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');
    const source = FakeEventSource.instances.at(-1)!;

    source.emit({
      type: 'message',
      message: { id: 'm1', role: 'agent', text: 'Hel', at: STAMP, turnId: 'turn1', status: 'streaming' },
    });
    source.emit({ type: 'delta', messageId: 'm1', text: 'lo' });

    expect(service.session()?.messages.map((m) => m.text)).toEqual(['Hello']);
    expect(service.session()?.messages[0]?.status).toBe('streaming');
  });

  it('clears the thread and closes its stream when bound to no thread', async () => {
    installServer();
    const service = TestBed.inject(CombatChatService);
    await service.bind('t1', 'th1');
    const source = FakeEventSource.instances.at(-1)!;

    await service.bind('t1', null);

    expect(service.session()).toBeNull();
    expect(source.closed).toBe(true);
  });

  describe('clear', () => {
    it('clears the combat thread and follows the new one at once', async () => {
      const calls = installServer();
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      const result = await service.clear(false);

      expect(result).toBe('done');
      expect(calls.find((call) => call.url === '/api/cockpit/sessions/t1/combat/thread/clear')).toEqual({
        url: '/api/cockpit/sessions/t1/combat/thread/clear',
        method: 'POST',
        body: { stop: false },
      });
      expect(service.session()?.id).toBe('th2');
      expect(FakeEventSource.instances.at(-1)?.url).toBe('/api/cockpit/sessions/th2/events');
    });

    it('sends stop: true when the running answer is to be stopped', async () => {
      const calls = installServer();
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      await service.clear(true);

      expect(calls.find((call) => call.url.endsWith('/clear'))?.body).toEqual({ stop: true });
    });

    it('reports busy and keeps the thread when the server refuses with chat-busy', async () => {
      installServer({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } });
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      const result = await service.clear(false);

      expect(result).toBe('busy');
      expect(service.session()?.id).toBe('th1');
      expect(service.chatError()).toBe('');
    });

    it('does not bind to the new thread once the page has left the table', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const calls = installServer({ status: 200, body: { threadId: 'th2' }, gate });
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      const pending = service.clear(false);
      await service.bind('t9', null);
      release();
      await pending;

      expect(service.session()).toBeNull();
      expect(calls.some((call) => call.url === '/api/cockpit/sessions/th2')).toBe(false);
    });

    it('removes an old error on a successful clear', async () => {
      installServer();
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');
      service.chatError.set('old error');

      await service.clear(false);

      expect(service.chatError()).toBe('');
    });

    it('keeps the thread and says why when the clear fails', async () => {
      installServer({ status: 500, body: { error: 'boom' } });
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      const result = await service.clear(false);

      expect(result).toBe('done');
      expect(service.session()?.id).toBe('th1');
      expect(service.chatError()).toBe('The conversation could not be cleared: boom');
    });
  });

  describe('replacement', () => {
    it('names the replacement when its own clear binds the new thread', async () => {
      installServer();
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      await service.clear(false);

      expect(service.replacement()).toEqual({ from: 'th1', to: 'th2' });
    });

    it('names the replacement when the table brings the new thread before the clear answer', async () => {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      installServer({ status: 200, body: { threadId: 'th2' }, gate });
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      const pending = service.clear(false);
      await service.bind('t1', 'th2');
      release();
      await pending;

      expect(service.session()?.id).toBe('th2');
      expect(service.replacement()).toEqual({ from: 'th1', to: 'th2' });
    });

    it('names nothing when the table brings a new thread without a clear made here', async () => {
      installServer();
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      await service.bind('t1', 'th2');

      expect(service.session()?.id).toBe('th2');
      expect(service.replacement()).toBeNull();
    });

    it('names nothing when the clear is refused', async () => {
      installServer({ status: 409, body: { error: 'busy', code: 'chat-busy' } });
      const service = TestBed.inject(CombatChatService);
      await service.bind('t1', 'th1');

      await service.clear(false);

      expect(service.replacement()).toBeNull();
    });
  });
});
