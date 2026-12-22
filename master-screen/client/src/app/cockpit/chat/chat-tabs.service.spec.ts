import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effect } from '@angular/core';
import type { ChatMessage, ChatView, CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { ChatTabsService } from './chat-tabs.service';

const STORAGE_KEY = 'yllir.cockpit.chat-tabs';
const READ_KEY = 'yllir.cockpit.chat-read';

function agentMessage(id: string, status: ChatMessage['status'] = 'complete', text = 'Answer'): ChatMessage {
  return { id, role: 'agent', text, at: '2026-12-01T10:05:00Z', turnId: `t-${id}`, status };
}

function dmMessage(id: string, text: string): ChatMessage {
  return { id, role: 'dm', text, at: '2026-12-01T10:00:00Z', turnId: `t-${id}`, status: 'complete' };
}

/** Answers every request of the table with one status and body; returns the requests recorded. */
function replyAll(status: number, body: unknown) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body as string | undefined });
      return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    }),
  );
  return calls;
}

/** Answers the next request only when the returned function is called, so the test can change the page meanwhile. */
function replyGated(body: unknown, status = 200) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }),
  );
  return release;
}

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
    turns: [],
    messages: text ? [{ id: `m-${id}`, role: 'agent', text, at: '2026-12-01T10:00:00Z', turnId: `t-${id}`, status: 'complete' }] : [],
  };
}

function session(id: string, chats: ChatView[]): CockpitSessionView {
  return {
    id,
    title: 'Table',
    history: [],
    messages: [],
    turns: [],
    chats,
    state: { position: { location: '', moment: '', summary: '' }, party: [], board: { modules: [], frames: [], links: [], highlightId: null }, ledger: [], combat: null },
  } as unknown as CockpitSessionView;
}

/** Answers the table's own requests and records them; any other URL is a 404, as the visibility spec does. */
function installServer(view: CockpitSessionView) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('/api/cockpit/sessions/')) {
        return Promise.resolve(new Response(JSON.stringify({ error: 'not found' }), { status: 404, headers: { 'content-type': 'application/json' } }));
      }
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body as string | undefined });
      const body = url === '/api/cockpit/sessions/t1' ? view : {};
      return Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
    }),
  );
  return calls;
}

/** Attaches the table t1 with the given conversations, as the page does on load. */
async function attach(chats: ChatView[]) {
  const calls = installServer(session('t1', chats));
  const cockpit = TestBed.inject(CockpitService);
  await cockpit.select('t1');
  const tabs = TestBed.inject(ChatTabsService);
  // The read marks of the first load are set by an effect, as in the page: flush it before the test changes anything.
  TestBed.tick();
  return { cockpit, tabs, calls, source: FakeEventSource.instances[0] };
}

describe('ChatTabsService', () => {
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

  it('selects the first tab by default', async () => {
    const { tabs } = await attach([chat('a'), chat('b')]);
    expect(tabs.selectedId()).toBe('a');
    expect(tabs.session()?.id).toBe('a');
  });

  it('has no selection and no session without a table', () => {
    const tabs = TestBed.inject(ChatTabsService);
    expect(tabs.selectedId()).toBeNull();
    expect(tabs.session()).toBeNull();
  });

  it('remembers the choice per table and reads it back in a new instance', async () => {
    const { tabs } = await attach([chat('a'), chat('b')]);
    tabs.select('b');
    expect(tabs.selectedId()).toBe('b');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    const again = await attach([chat('a'), chat('b')]);

    expect(again.tabs.selectedId()).toBe('b');
  });

  it('ignores a choice for an unknown conversation', async () => {
    const { tabs } = await attach([chat('a'), chat('b')]);
    tabs.select('ghost');
    expect(tabs.selectedId()).toBe('a');
  });

  it('falls back to the first tab when the remembered conversation is gone', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ t1: 'gone' }));
    const { tabs } = await attach([chat('a'), chat('b')]);
    expect(tabs.selectedId()).toBe('a');
  });

  it('treats a malformed storage value as empty', async () => {
    localStorage.setItem(STORAGE_KEY, '{not json');
    const { tabs } = await attach([chat('a'), chat('b')]);
    expect(tabs.selectedId()).toBe('a');
  });

  it('treats a storage value of the wrong shape as empty', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(['b']));
    const { tabs } = await attach([chat('a'), chat('b')]);
    expect(tabs.selectedId()).toBe('a');
  });

  it('follows the selected conversation when it is replaced', async () => {
    const { tabs, source } = await attach([chat('a'), chat('b')]);
    tabs.select('b');
    TestBed.tick();

    source.emit({ type: 'chats', tabs: ['a', 'c'], opened: chat('c'), replaced: { from: 'b', to: 'c' } });
    TestBed.tick();

    expect(tabs.selectedId()).toBe('c');
    expect(tabs.session()?.id).toBe('c');
  });

  it('does not move when another conversation is replaced', async () => {
    const { tabs, source } = await attach([chat('a'), chat('b')]);
    tabs.select('b');
    TestBed.tick();

    source.emit({ type: 'chats', tabs: ['c', 'b'], opened: chat('c'), replaced: { from: 'a', to: 'c' } });
    TestBed.tick();

    expect(tabs.selectedId()).toBe('b');
  });

  it('sends the message to the selected conversation', async () => {
    const { tabs, calls } = await attach([chat('a'), chat('b')]);
    tabs.select('b');

    await tabs.send('Hello', 'c1');

    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toBe('/api/cockpit/sessions/b/messages');
    expect(JSON.parse(post!.body!)).toEqual({ text: 'Hello', clientId: 'c1' });
  });

  it('cancels the running turn of the selected conversation', async () => {
    const running = { ...chat('b'), turns: [{ id: 't-q', messageId: 'm', status: 'queued' as const }, { id: 't-r', messageId: 'm', status: 'running' as const }] };
    const { tabs, source, calls } = await attach([chat('a'), running]);
    tabs.select('b');
    source.emit({ type: 'turn', chatId: 'b', turn: { id: 't-r', messageId: 'm', status: 'running' } });

    await tabs.cancel();

    const post = calls.find((c) => c.method === 'POST');
    expect(post?.url).toBe('/api/cockpit/sessions/b/turns/t-r/cancel');
  });

  it('cancels the first queued turn when none is running', async () => {
    const queued = { ...chat('b'), turns: [{ id: 't-q', messageId: 'm', status: 'queued' as const }] };
    const { tabs, calls } = await attach([chat('a'), queued]);
    tabs.select('b');

    await tabs.cancel();

    expect(calls.find((c) => c.method === 'POST')?.url).toBe('/api/cockpit/sessions/b/turns/t-q/cancel');
  });

  it('keeps the same session object while another conversation gets a delta', async () => {
    const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
    tabs.select('b');
    const before = tabs.session();

    source.emit({ type: 'delta', chatId: 'a', messageId: 'm-a', text: ' more' });

    expect(tabs.session()).toBe(before);
    expect(tabs.session()?.messages[0].text).toBe('Two');
  });

  it('exposes the table chat error signal', async () => {
    const { tabs, cockpit } = await attach([chat('a')]);
    expect(tabs.chatError).toBe(cockpit.chatError);
  });

  describe('clear', () => {
    /** Answers the next requests with the given reply, after attach() has set the table up. */
    function replyWith(status: number, body: unknown) {
      const calls: { url: string; method: string; body?: string }[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
          calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body as string | undefined });
          return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
        }),
      );
      return calls;
    }

    it('clears the selected conversation and applies the new one at once', async () => {
      const { tabs } = await attach([chat('a'), chat('b', 'Two')]);
      tabs.select('b');
      const calls = replyWith(200, { tabs: ['a', 'c'], chat: chat('c') });

      const result = await tabs.clear(false);

      expect(result).toBe('done');
      expect(calls).toEqual([
        { url: '/api/cockpit/sessions/t1/chats/b/clear', method: 'POST', body: JSON.stringify({ stop: false }) },
      ]);
      expect(tabs.selectedId()).toBe('c');
      expect(tabs.session()?.messages).toEqual([]);
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'c']);
    });

    it('sends stop: true when the running answer is to be stopped', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      const calls = replyWith(200, { tabs: ['c'], chat: chat('c') });

      await tabs.clear(true);

      expect(JSON.parse(calls[0]!.body!)).toEqual({ stop: true });
    });

    it('reports busy and changes nothing when the server refuses with chat-busy', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      replyWith(409, { error: 'An answer is running.', code: 'chat-busy' });

      const result = await tabs.clear(false);

      expect(result).toBe('busy');
      expect(tabs.chatError()).toBe('');
      expect(tabs.session()?.id).toBe('a');
      expect(tabs.session()?.messages.map((m) => m.text)).toEqual(['One']);
    });

    /** Answers the next request only when `release` is called, so the test can change the page meanwhile. */
    function replyLater(body: unknown) {
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          await gate;
          return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        }),
      );
      return release;
    }

    it('does not write the cleared table tabs into a table the page moved to', async () => {
      const { tabs, cockpit } = await attach([chat('a'), chat('b')]);
      tabs.select('b');
      const release = replyLater({ tabs: ['a', 'c'], chat: chat('c') });

      const pending = tabs.clear(false);
      cockpit.session.set(session('t2', [chat('x')]));
      release();
      await pending;

      expect(cockpit.session()?.id).toBe('t2');
      expect(cockpit.session()?.chats?.map((c) => c.id)).toEqual(['x']);
    });

    it('keeps the tab the master moved to during the clear', async () => {
      const { tabs } = await attach([chat('a'), chat('b')]);
      tabs.select('b');
      const release = replyLater({ tabs: ['a', 'c'], chat: chat('c') });

      const pending = tabs.clear(false);
      tabs.select('a');
      release();
      await pending;

      expect(tabs.selectedId()).toBe('a');
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'c']);
    });

    it('removes an old error on a successful clear', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      cockpit.chatError.set('old error');
      replyWith(200, { tabs: ['a'], chat: chat('c') });

      await tabs.clear(false);

      expect(tabs.chatError()).toBe('');
    });

    it('keeps an old error when the page moved to another table during a successful clear', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      cockpit.chatError.set('old error');
      const release = replyLater({ tabs: ['c'], chat: chat('c') });

      const pending = tabs.clear(false);
      cockpit.session.set(session('t2', [chat('x')]));
      release();
      await pending;

      expect(tabs.chatError()).toBe('old error');
    });

    it('keeps the messages and says why when the clear fails', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      replyWith(500, { error: 'disk full' });

      const result = await tabs.clear(false);

      expect(result).toBe('done');
      expect(tabs.chatError()).toBe('The conversation could not be cleared: disk full');
      expect(tabs.session()?.messages.map((m) => m.text)).toEqual(['One']);
    });
  });

  describe('open', () => {
    it('adds an empty conversation last and selects it', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      const calls = replyAll(201, chat('n'));

      await tabs.open();

      expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/cockpit/sessions/t1/chats']]);
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'n']);
      expect(tabs.selectedId()).toBe('n');
    });

    it('does not add the conversation twice when its event came first', async () => {
      const { tabs, source } = await attach([chat('a')]);
      const release = replyGated(chat('n'), 201);

      const pending = tabs.open();
      source.emit({ type: 'chats', tabs: ['a', 'n'], opened: chat('n') });
      release();
      await pending;

      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'n']);
      expect(tabs.selectedId()).toBe('n');
    });

    it('reports a failure in chatError and changes nothing', async () => {
      const { tabs } = await attach([chat('a')]);
      replyAll(500, { error: 'disk full' });

      await tabs.open();

      expect(tabs.chatError()).toBe('The conversation could not be opened: disk full');
      expect(tabs.chats().map((c) => c.id)).toEqual(['a']);
      expect(tabs.selectedId()).toBe('a');
    });
  });

  describe('close', () => {
    it('closes the selected middle tab, selects the next one and keeps the others', async () => {
      const { tabs } = await attach([chat('a'), chat('b', 'Two'), chat('c')]);
      tabs.select('b');
      const calls = replyAll(200, { tabs: ['a', 'c'] });

      const result = await tabs.close('b', false);

      expect(result).toBe('done');
      expect(calls[0]).toMatchObject({ url: '/api/cockpit/sessions/t1/chats/b/close', method: 'POST' });
      expect(JSON.parse(calls[0]!.body!)).toEqual({ stop: false });
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'c']);
      expect(tabs.selectedId()).toBe('c');
    });

    it('selects the previous tab when the last one is closed', async () => {
      const { tabs } = await attach([chat('a'), chat('b'), chat('c')]);
      tabs.select('c');
      replyAll(200, { tabs: ['a', 'b'] });

      await tabs.close('c', false);

      expect(tabs.selectedId()).toBe('b');
    });

    it('leaves the selection alone when another tab was closed', async () => {
      const { tabs } = await attach([chat('a'), chat('b'), chat('c')]);
      replyAll(200, { tabs: ['a', 'b'] });

      await tabs.close('c', false);

      expect(tabs.selectedId()).toBe('a');
    });

    it('selects the replacement when the only tab is closed', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      replyAll(200, { tabs: ['n'], chat: chat('n') });

      await tabs.close('a', false);

      expect(tabs.chats().map((c) => c.id)).toEqual(['n']);
      expect(tabs.selectedId()).toBe('n');
    });

    it('reports busy and changes nothing when the server refuses with chat-busy', async () => {
      const { tabs } = await attach([chat('a'), chat('b', 'Two')]);
      replyAll(409, { error: 'An answer is running.', code: 'chat-busy' });

      const result = await tabs.close('b', false);

      expect(result).toBe('busy');
      expect(tabs.chatError()).toBe('');
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'b']);
    });

    it('sends stop: true when the answer is to be stopped', async () => {
      const { tabs } = await attach([chat('a'), chat('b')]);
      const calls = replyAll(200, { tabs: ['a'] });

      await tabs.close('b', true);

      expect(JSON.parse(calls[0]!.body!)).toEqual({ stop: true });
    });

    it('keeps the tab the master picked during the close', async () => {
      const { tabs } = await attach([chat('a'), chat('b'), chat('c')]);
      tabs.select('b');
      const release = replyGated({ tabs: ['a', 'c'] });

      const pending = tabs.close('b', false);
      tabs.select('a');
      release();
      await pending;

      expect(tabs.selectedId()).toBe('a');
    });

    it('selects the neighbour when the event with the change came first', async () => {
      const { tabs, source } = await attach([chat('a'), chat('b'), chat('c')]);
      tabs.select('b');
      const release = replyGated({ tabs: ['a', 'c'] });

      const pending = tabs.close('b', false);
      source.emit({ type: 'chats', tabs: ['a', 'c'] });
      release();
      await pending;

      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'c']);
      expect(tabs.selectedId()).toBe('c');
    });

    it('ignores an answer when the page moved to another table', async () => {
      const { tabs, cockpit } = await attach([chat('a'), chat('b')]);
      const release = replyGated({ tabs: ['a'] });

      const pending = tabs.close('b', false);
      cockpit.session.set(session('t2', [chat('x')]));
      release();
      await pending;

      expect(cockpit.session()?.id).toBe('t2');
      expect(cockpit.session()?.chats?.map((c) => c.id)).toEqual(['x']);
    });

    it('reports a failure in chatError and changes nothing', async () => {
      const { tabs } = await attach([chat('a'), chat('b')]);
      replyAll(500, { error: 'disk full' });

      const result = await tabs.close('b', false);

      expect(result).toBe('failed');
      expect(tabs.chatError()).toBe('The conversation could not be closed: disk full');
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'b']);
    });
  });

  describe('title', () => {
    it('uses the server title when there is one', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      expect(tabs.title(tabs.chats()[0]!)).toBe('Chat a');
    });

    it('takes the first message of the master when the title is empty, cut at 60 characters', async () => {
      const long = 'x'.repeat(70);
      const { tabs } = await attach([{ ...chat('a'), title: '', messages: [dmMessage('d1', `  ${long}  `)] }]);
      expect(tabs.title(tabs.chats()[0]!)).toBe(`${'x'.repeat(60)}…`);
    });

    it('is "New conversation" while it is empty and untitled', async () => {
      const { tabs } = await attach([{ ...chat('a'), title: '' }]);
      expect(tabs.title(tabs.chats()[0]!)).toBe('New conversation');
    });

    it('takes its name from the first message as soon as it arrives, without a new title', async () => {
      const { tabs, source } = await attach([{ ...chat('a'), title: '' }]);

      source.emit({ type: 'message', chatId: 'a', message: dmMessage('d1', 'Who runs the inn?') });

      expect(tabs.title(tabs.chats()[0]!)).toBe('Who runs the inn?');
    });
  });

  describe('states', () => {
    it('marks nothing at the first load, even with answers in the conversations', async () => {
      const { tabs } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      TestBed.tick();
      expect(tabs.states()).toEqual({});
    });

    it('marks a working tab even when it is hidden', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'turn', chatId: 'a', turn: { id: 't-r', messageId: 'm', status: 'running' } });
      expect(tabs.states()).toEqual({ a: 'working' });
    });

    it('marks a queued turn as working too', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'turn', chatId: 'a', turn: { id: 't-q', messageId: 'm', status: 'queued' } });
      expect(tabs.states()).toEqual({ a: 'working' });
    });

    it('marks a new answer in a hidden tab', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      expect(tabs.states()).toEqual({ a: 'answer' });
    });

    it('marks an error answer in a hidden tab as error', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2', 'error') });
      expect(tabs.states()).toEqual({ a: 'error' });
    });

    it('shows nothing for the selected tab while the page shows it', async () => {
      const { tabs, source } = await attach([chat('a', 'One')]);
      tabs.visible.set(true);
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();
      expect(tabs.states()).toEqual({});
    });

    it('keeps an answer in the selected tab unread while the panel is folded', async () => {
      const { tabs, source } = await attach([chat('a', 'One')]);
      tabs.visible.set(false);
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();
      expect(tabs.states()).toEqual({ a: 'answer' });
    });

    it('reads the selected tab once it is visible, and the mark goes away', async () => {
      const { tabs, source } = await attach([chat('a', 'One')]);
      tabs.visible.set(false);
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();
      tabs.visible.set(true);
      TestBed.tick();

      expect(tabs.states()).toEqual({});
      expect(JSON.parse(localStorage.getItem(READ_KEY)!)).toEqual({ t1: { a: 'm-a2' } });
    });

    it('keeps the mark after a reload', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({});
      const withAnswer = { ...chat('a', 'One'), messages: [...chat('a', 'One').messages, agentMessage('m-a2')] };
      const again = await attach([withAnswer, chat('b', 'Two')]);

      expect(again.tabs.states()).toEqual({ a: 'answer' });
    });

    it('drops the marks of conversations that no longer exist in the table', async () => {
      localStorage.setItem(READ_KEY, JSON.stringify({ t1: { a: 'm-a', gone: 'x' } }));
      await attach([chat('a', 'One')]);
      TestBed.tick();
      expect(JSON.parse(localStorage.getItem(READ_KEY)!)).toEqual({ t1: { a: 'm-a' } });
    });

    it('treats a malformed read storage as empty', async () => {
      localStorage.setItem(READ_KEY, '{not json');
      const { tabs } = await attach([chat('a', 'One')]);
      TestBed.tick();
      expect(tabs.states()).toEqual({});
    });

    it('raises attention while any tab has a mark, and drops it when the marks are read', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();
      expect(tabs.attention()).toBe(true);

      tabs.select('a');
      tabs.visible.set(true);
      TestBed.tick();
      expect(tabs.attention()).toBe(false);
    });

    it('announces a new answer in a hidden tab once', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      TestBed.tick();
      expect(tabs.announcement().trim()).toBe('New answer in Chat a');

      tabs.announcement.set('');
      TestBed.tick();
      expect(tabs.announcement()).toBe('');
    });
  });

  describe('review: selection, announcements, errors', () => {
    /** Records every value of selectedId, as an effect of the page reads it. */
    function recordSelection(tabs: ChatTabsService) {
      const seen: (string | null)[] = [];
      TestBed.runInInjectionContext(() => {
        effect(() => {
          seen.push(tabs.selectedId());
        });
      });
      return seen;
    }

    /** Three tabs: the first with an unread answer, the third selected and visible. */
    async function thirdSelectedWithFirstUnread() {
      const setup = await attach([chat('a', 'One'), chat('b', 'Two'), chat('c', 'Three')]);
      setup.source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2') });
      setup.tabs.select('c');
      setup.tabs.visible.set(true);
      TestBed.tick();
      return setup;
    }

    it('clear: the event before the answer never selects the first tab, and its mark stays', async () => {
      const { tabs, source } = await thirdSelectedWithFirstUnread();
      const seen = recordSelection(tabs);
      const release = replyGated({ tabs: ['a', 'b', 'n'], chat: chat('n') });

      const pending = tabs.clear(false);
      source.emit({ type: 'chats', tabs: ['a', 'b', 'n'], opened: chat('n'), replaced: { from: 'c', to: 'n' } });
      TestBed.tick();
      release();
      await pending;
      TestBed.tick();

      expect(seen).not.toContain('a');
      expect(tabs.selectedId()).toBe('n');
      expect(tabs.states()).toEqual({ a: 'answer' });
    });

    it('close of the middle tab: the event before the answer never selects the first tab', async () => {
      const { tabs, source } = await thirdSelectedWithFirstUnread();
      tabs.select('b');
      TestBed.tick();
      const seen = recordSelection(tabs);
      const release = replyGated({ tabs: ['a', 'c'] });

      const pending = tabs.close('b', false);
      source.emit({ type: 'chats', tabs: ['a', 'c'] });
      TestBed.tick();
      release();
      await pending;
      TestBed.tick();

      expect(seen).not.toContain('a');
      expect(tabs.selectedId()).toBe('c');
      expect(tabs.states()).toEqual({ a: 'answer' });
    });

    it('close of the last tab: the event before the answer never selects the first tab', async () => {
      const { tabs, source } = await thirdSelectedWithFirstUnread();
      const seen = recordSelection(tabs);
      const release = replyGated({ tabs: ['a', 'b'] });

      const pending = tabs.close('c', false);
      source.emit({ type: 'chats', tabs: ['a', 'b'] });
      TestBed.tick();
      release();
      await pending;
      TestBed.tick();

      expect(seen).not.toContain('a');
      expect(tabs.selectedId()).toBe('b');
      expect(tabs.states()).toEqual({ a: 'answer' });
    });

    it('announces two answers of the same hidden tab with two different texts', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a2', 'complete', 'Same') });
      TestBed.tick();
      const first = tabs.announcement();
      source.emit({ type: 'message', chatId: 'a', message: agentMessage('m-a3', 'complete', 'Same') });
      TestBed.tick();

      expect(tabs.announcement()).not.toBe(first);
      expect(tabs.announcement().trim()).toBe('New answer in Chat a');
    });

    it('does not announce the answers that were unread when the page loaded', async () => {
      localStorage.setItem(READ_KEY, JSON.stringify({ t1: { a: 'm-a' } }));
      const withAnswer = { ...chat('a', 'One'), messages: [...chat('a', 'One').messages, agentMessage('m-a2')] };
      const { tabs } = await attach([withAnswer, chat('b', 'Two')]);
      TestBed.tick();

      expect(tabs.states()).toEqual({ a: 'answer' });
      expect(tabs.announcement()).toBe('');
    });

    it('removes an old error on a successful open', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      cockpit.chatError.set('old error');
      replyAll(201, chat('n'));

      await tabs.open();

      expect(tabs.chatError()).toBe('');
    });

    it('keeps an old error when the page moved to another table during a successful open', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      cockpit.chatError.set('old error');
      const release = replyGated(chat('n'), 201);

      const pending = tabs.open();
      cockpit.session.set(session('t2', [chat('x')]));
      release();
      await pending;

      expect(tabs.chatError()).toBe('old error');
    });

    it('removes an old error on a successful close', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      cockpit.chatError.set('old error');
      replyAll(200, { tabs: ['a'] });

      await tabs.close('b', false);

      expect(tabs.chatError()).toBe('');
    });

    it('keeps an old error when the page moved to another table during a successful close', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      cockpit.chatError.set('old error');
      const release = replyGated({ tabs: ['a'] });

      const pending = tabs.close('b', false);
      cockpit.session.set(session('t2', [chat('x')]));
      release();
      await pending;

      expect(tabs.chatError()).toBe('old error');
    });
  });

  describe('past conversations', () => {
    const pastList = [{ id: 'p', kind: 'chat', title: 'Past', archivedAt: '2026-12-10T10:00:00Z', messageCount: 2 }];

    it('lists the past conversations of the table with one GET', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      const calls = replyAll(200, { chats: pastList });

      expect(await tabs.past()).toEqual(pastList);
      expect(calls.map((c) => [c.method, c.url])).toEqual([['GET', '/api/cockpit/sessions/t1/chats/past']]);
    });

    it('ignores the list when the page moved to another table meanwhile', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      const release = replyGated({ chats: pastList });

      const pending = tabs.past();
      cockpit.session.set(session('t2', [chat('x')]));
      release();

      expect(await pending).toBeNull();
    });

    it('reads one past conversation with one GET', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      const calls = replyAll(200, { ...chat('p', 'Past'), messages: [agentMessage('m1')] });

      expect((await tabs.readPast('p'))?.id).toBe('p');
      expect(calls.map((c) => [c.method, c.url])).toEqual([['GET', '/api/cockpit/sessions/t1/chats/past/p']]);
    });

    it('reopens a past conversation: it is added, selected, and the request is sent once', async () => {
      const { tabs, calls } = await attach([chat('a', 'One')]);
      const requests = replyAll(200, { tabs: ['a', 'p'], chat: chat('p', 'Past') });

      expect(await tabs.reopen('p')).toBe(true);

      expect(requests.map((c) => [c.method, c.url])).toEqual([['POST', '/api/cockpit/sessions/t1/chats/past/p/reopen']]);
      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'p']);
      expect(tabs.selectedId()).toBe('p');
      expect(calls.length).toBe(1);
    });

    it('does not add a reopened conversation twice when its event came first', async () => {
      const { tabs, source } = await attach([chat('a', 'One')]);
      const release = replyGated({ tabs: ['a', 'p'], chat: chat('p', 'Past') });

      const pending = tabs.reopen('p');
      source.emit({ type: 'chats', tabs: ['a', 'p'], opened: chat('p', 'Past') });
      release();
      await pending;

      expect(tabs.chats().map((c) => c.id)).toEqual(['a', 'p']);
      expect(tabs.selectedId()).toBe('p');
    });

    it('reopens nothing and reports false when the page moved to another table', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      const release = replyGated({ tabs: ['a', 'p'], chat: chat('p', 'Past') });

      const pending = tabs.reopen('p');
      cockpit.session.set(session('t2', [chat('x')]));
      release();

      expect(await pending).toBe(false);
      expect(cockpit.session()?.chats?.map((c) => c.id)).toEqual(['x']);
    });

    it('throws the refusal of a reopen and changes nothing', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      replyAll(409, { error: 'Combat conversations cannot be reopened' });

      await expect(tabs.reopen('p')).rejects.toThrow('Combat conversations cannot be reopened');
      expect(tabs.chats().map((c) => c.id)).toEqual(['a']);
    });

    it('deletes a past conversation for good with one DELETE', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      const calls = replyAll(200, { ok: true });

      expect(await tabs.deletePast('p')).toBe(true);
      expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/cockpit/sessions/t1/chats/past/p']]);
    });

    it('reports false when the table changed during a delete', async () => {
      const { tabs, cockpit } = await attach([chat('a', 'One')]);
      const release = replyGated({ ok: true });

      const pending = tabs.deletePast('p');
      cockpit.session.set(session('t2', []));
      release();

      expect(await pending).toBe(false);
    });

    it('throws a refused delete', async () => {
      const { tabs } = await attach([chat('a', 'One')]);
      replyAll(409, { error: 'Conversation is open' });

      await expect(tabs.deletePast('p')).rejects.toThrow('Conversation is open');
    });
  });

  describe('replacement', () => {
    it('names the replacement of a clear, and selects the new conversation', async () => {
      const { tabs } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      replyAll(200, { tabs: ['n', 'b'], chat: chat('n') });

      await tabs.clear(false);

      expect(tabs.replacement()).toEqual({ from: 'a', to: 'n' });
      expect(tabs.selectedId()).toBe('n');
    });

    it('names the replacement once when the event came first, and the selection stays on the new conversation', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      const release = replyGated({ tabs: ['n', 'b'], chat: chat('n') });

      const pending = tabs.clear(false);
      source.emit({ type: 'chats', tabs: ['n', 'b'], opened: chat('n'), replaced: { from: 'a', to: 'n' } });
      const first = tabs.replacement();
      release();
      await pending;

      expect(tabs.replacement()).toBe(first);
      expect(tabs.selectedId()).toBe('n');
    });

    it('does not move the selection when another conversation was cleared', async () => {
      const { tabs, source } = await attach([chat('a', 'One'), chat('b', 'Two')]);
      tabs.select('b');
      source.emit({ type: 'chats', tabs: ['n', 'b'], opened: chat('n'), replaced: { from: 'a', to: 'n' } });

      expect(tabs.selectedId()).toBe('b');
    });
  });
});
