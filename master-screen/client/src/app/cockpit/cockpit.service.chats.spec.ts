import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatView, CockpitSessionView } from '@shared/cockpit-types';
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
  emit(event: unknown) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

function chat(id: string, text = ''): ChatView {
  return {
    id,
    title: `Chat ${id}`,
    createdAt: '2026-12-01T10:00:00Z',
    turns: [{ id: `t-${id}`, messageId: `m-${id}`, status: 'running' }],
    messages: [{ id: `m-${id}`, role: 'agent', text, at: '2026-12-01T10:00:00Z', turnId: `t-${id}`, status: 'streaming' }],
  };
}

function session(chats: ChatView[]): CockpitSessionView {
  return {
    id: 's1',
    title: 'Session one',
    history: [],
    messages: [],
    turns: [],
    chats,
    state: { position: { location: '', moment: '', summary: '' }, party: [], board: { modules: [], frames: [], links: [], highlightId: null }, ledger: [], combat: null },
  } as unknown as CockpitSessionView;
}

function installServer(view: CockpitSessionView) {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      if (String(input) !== '/api/cockpit/sessions/s1')
        return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
      return Promise.resolve(new Response(JSON.stringify(view), { headers: { 'content-type': 'application/json' } }));
    }),
  );
}

describe('CockpitService conversations', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal('EventSource', FakeEventSource);
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  /** Attaches session s1 with the given conversations and returns the service and its stream. */
  async function attach(chats: ChatView[]) {
    installServer(session(chats));
    const service = TestBed.inject(CockpitService);
    await service.select('s1');
    return { service, source: FakeEventSource.instances[0] };
  }

  it('routes a message to its conversation and leaves the other one identical', async () => {
    const { service, source } = await attach([chat('a'), chat('b')]);
    const before = service.session()!.chats!;

    source.emit({ type: 'message', chatId: 'b', message: { id: 'm-new', role: 'agent', text: 'Hi', at: '2026-12-01T10:01:00Z', turnId: 't-b', status: 'complete' } });

    const after = service.session()!.chats!;
    expect(after[0]).toBe(before[0]);
    expect(after[1].messages.map((m) => m.id)).toEqual(['m-b', 'm-new']);
    expect(service.session()!.messages).toEqual([]);
  });

  it('routes a delta to its conversation, appends the text and sets streaming', async () => {
    const { service, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
    const before = service.session()!.chats!;

    source.emit({ type: 'delta', chatId: 'a', messageId: 'm-a', text: ' more' });

    const after = service.session()!.chats!;
    expect(after[0].messages[0].text).toBe('One more');
    expect(after[0].messages[0].status).toBe('streaming');
    expect(after[1]).toBe(before[1]);
  });

  it('routes a turn to its conversation and leaves the other one identical', async () => {
    const { service, source } = await attach([chat('a'), chat('b')]);
    const before = service.session()!.chats!;

    source.emit({ type: 'turn', chatId: 'b', turn: { id: 't-b', messageId: 'm-b', status: 'done' } });

    const after = service.session()!.chats!;
    expect(after[1].turns).toEqual([{ id: 't-b', messageId: 'm-b', status: 'done' }]);
    expect(after[0]).toBe(before[0]);
  });

  it('ignores a message, delta or turn for an unknown conversation', async () => {
    const { service, source } = await attach([chat('a', 'One')]);
    const before = service.session();

    source.emit({ type: 'delta', chatId: 'ghost', messageId: 'm-a', text: ' lost' });
    source.emit({ type: 'turn', chatId: 'ghost', turn: { id: 't-x', messageId: 'm-x', status: 'running' } });
    source.emit({ type: 'message', chatId: 'ghost', message: { id: 'm-x', role: 'dm', text: 'x', at: '', turnId: 't-x', status: 'complete' } });

    expect(service.session()!.chats).toEqual(before!.chats);
    expect(service.session()!.chats![0].messages[0].text).toBe('One');
  });

  it('ignores a message, delta or turn without a conversation id', async () => {
    const { service, source } = await attach([chat('a', 'One')]);
    const before = service.session()!.chats;

    source.emit({ type: 'delta', messageId: 'm-a', text: ' lost' });
    source.emit({ type: 'turn', turn: { id: 't-a', messageId: 'm-a', status: 'done' } });

    expect(service.session()!.chats).toBe(before);
  });

  it('opens a conversation the page does not have yet, at the position of the tabs', async () => {
    const { service, source } = await attach([chat('a')]);

    source.emit({ type: 'chats', tabs: ['a', 'b'], opened: chat('b') });

    expect(service.session()!.chats!.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('keeps the known objects when a conversation is opened', async () => {
    const { service, source } = await attach([chat('a')]);
    const before = service.session()!.chats![0];

    source.emit({ type: 'chats', tabs: ['a', 'b'], opened: chat('b') });

    expect(service.session()!.chats![0]).toBe(before);
  });

  it('drops a closed conversation', async () => {
    const { service, source } = await attach([chat('a'), chat('b')]);

    source.emit({ type: 'chats', tabs: ['b'] });

    expect(service.session()!.chats!.map((c) => c.id)).toEqual(['b']);
  });

  it('follows the order of the tabs when they are reordered', async () => {
    const { service, source } = await attach([chat('a'), chat('b'), chat('c')]);

    source.emit({ type: 'chats', tabs: ['c', 'a', 'b'] });

    expect(service.session()!.chats!.map((c) => c.id)).toEqual(['c', 'a', 'b']);
  });

  it('skips tab ids that are neither known nor opened', async () => {
    const { service, source } = await attach([chat('a')]);

    source.emit({ type: 'chats', tabs: ['ghost', 'a'] });

    expect(service.session()!.chats!.map((c) => c.id)).toEqual(['a']);
  });

  it('publishes a replacement, and keeps it until the next one', async () => {
    const { service, source } = await attach([chat('a'), chat('b')]);
    expect(service.replaced()).toBeNull();

    source.emit({ type: 'chats', tabs: ['a', 'c'], opened: chat('c'), replaced: { from: 'b', to: 'c' } });

    expect(service.replaced()).toEqual({ from: 'b', to: 'c' });
    expect(service.session()!.chats!.map((c) => c.id)).toEqual(['a', 'c']);
  });

  it('keeps the conversations when the state changes', async () => {
    const { service, source } = await attach([chat('a'), chat('b')]);
    const before = service.session()!.chats;

    source.emit({
      type: 'state',
      revision: 2,
      state: service.session()!.state,
      history: [],
    });

    expect(service.session()!.chats).toBe(before);
  });
});
