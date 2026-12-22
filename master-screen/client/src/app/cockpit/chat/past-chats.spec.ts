import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatView, CockpitSessionView, PastChat } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { PastChats } from './past-chats';
import { ChatTabsService } from './chat-tabs.service';

function chat(id: string, title = `Chat ${id}`, messages: ChatMessage[] = []): ChatView {
  return { id, title, createdAt: '2026-12-01T10:00:00Z', turns: [], messages };
}

function message(id: string, role: ChatMessage['role'], text: string): ChatMessage {
  return { id, role, text, at: '2026-12-01T10:00:00Z', turnId: `t-${id}`, status: 'complete' };
}

function session(chats: ChatView[], id = 't1'): CockpitSessionView {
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

const PAST: PastChat[] = [
  { id: 'p1', kind: 'chat', title: 'Dragon plan', archivedAt: '2026-12-10T18:30:00Z', messageCount: 1 },
  { id: 'p2', kind: 'combat', title: '', archivedAt: '2026-12-09T20:00:00Z', messageCount: 3 },
  { id: 'p3', kind: 'chat', title: 'Old notes', archivedAt: '2026-12-01T09:00:00Z', messageCount: 2 },
];

type Reply = { status: number; body: unknown } | 'hang';

/** Answers by "METHOD path"; an unknown request is a 404. Returns the requests recorded. */
function route(replies: Record<string, Reply | Reply[]>) {
  const calls: { url: string; method: string; body?: string }[] = [];
  const counts = new Map<string, number>();
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: init?.body as string | undefined });
      const key = `${method} ${url}`;
      const list = replies[key];
      const n = counts.get(key) ?? 0;
      counts.set(key, n + 1);
      const reply: Reply = list === undefined ? { status: 404, body: { error: 'not found' } } : Array.isArray(list) ? list[Math.min(n, list.length - 1)]! : list;
      if (reply === 'hang') return new Promise<Response>(() => {});
      return Promise.resolve(new Response(JSON.stringify(reply.body), { status: reply.status, headers: { 'content-type': 'application/json' } }));
    }),
  );
  return calls;
}

describe('PastChats', () => {
  let fixture: ComponentFixture<PastChats>;
  let cockpit: CockpitService;
  let tabs: ChatTabsService;
  let closed: string[];

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const rows = (): HTMLElement[] => Array.from(root().querySelectorAll<HTMLElement>('.past-row'));
  const row = (title: string): HTMLElement => rows().find((r) => r.textContent?.includes(title))!;
  const buttonIn = (el: HTMLElement, label: string) =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label) ?? null;
  const button = (label: string) => buttonIn(root(), label);
  const text = () => root().textContent ?? '';
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    }
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const escape = async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  };
  const create = async (replies: Record<string, Reply | Reply[]>) => {
    const calls = route(replies);
    fixture = TestBed.createComponent(PastChats);
    fixture.componentInstance.close.subscribe((result: string) => closed.push(result));
    fixture.detectChanges();
    await settle();
    return calls;
  };

  beforeEach(() => {
    closed = [];
    TestBed.configureTestingModule({});
    cockpit = TestBed.inject(CockpitService);
    cockpit.session.set(session([chat('a', 'Open chat')]));
    tabs = TestBed.inject(ChatTabsService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  it('shows the list as a modal dialog and loads it once when it opens', async () => {
    const calls = await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });

    expect(root().querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    expect(root().querySelector('.cockpit-scrim')).not.toBeNull();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['GET', '/api/cockpit/sessions/t1/chats/past']]);
    expect(document.activeElement).toBe(root().querySelector('.past-close'));
  });

  it('shows the loading state while the list is on its way', async () => {
    await create({ 'GET /api/cockpit/sessions/t1/chats/past': 'hang' });

    expect(text()).toContain('Loading…');
    expect(root().querySelector('.past-list')).toBeNull();
  });

  it('shows the empty state in one sentence when there is no past conversation', async () => {
    await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: [] } } });

    expect(text()).toContain('Conversations you clear or close are kept here.');
    expect(rows().length).toBe(0);
  });

  it('lists the conversations in the order the server gives, newest first, with name, date, count and kind', async () => {
    await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });

    expect(rows().map((r) => r.querySelector('.past-name')?.textContent?.trim())).toEqual(['Dragon plan', 'Untitled conversation', 'Old notes']);
    expect(row('Dragon plan').textContent).toContain('1 message');
    expect(row('Untitled conversation').textContent).toContain('3 messages');
    expect(row('Untitled conversation').textContent).toContain('Combat');
    expect(row('Dragon plan').textContent).not.toContain('Combat');
    expect(row('Old notes').querySelector('time')?.getAttribute('datetime')).toBe('2026-12-01T09:00:00Z');
  });

  it('gives a combat conversation Read and Delete, and no Reopen', async () => {
    await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });

    expect(buttonIn(row('Untitled conversation'), 'Read')).not.toBeNull();
    expect(buttonIn(row('Untitled conversation'), 'Delete')).not.toBeNull();
    expect(buttonIn(row('Untitled conversation'), 'Reopen')).toBeNull();
    expect(buttonIn(row('Dragon plan'), 'Reopen')).not.toBeNull();
  });

  it('shows a failed load inside the list, keeps the dialog, and loads again with Try again', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': [
        { status: 500, body: { error: 'disk full' } },
        { status: 200, body: { chats: PAST } },
      ],
    });

    expect(text()).toContain('The list could not be loaded: disk full');
    expect(root().querySelector('[role="dialog"]')).not.toBeNull();
    expect(root().querySelector('[role="alertdialog"]')).toBeNull();
    buttonIn(root(), 'Try again')!.click();
    await settle();

    expect(rows().length).toBe(3);
    expect(text()).not.toContain('could not be loaded');
  });

  it('reads a conversation in the same dialog, read only, and goes back to the list on the entry it came from', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'GET /api/cockpit/sessions/t1/chats/past/p3': {
        status: 200,
        body: chat('p3', 'Old notes', [message('m1', 'dm', 'Where is **the** map?'), message('m2', 'agent', 'In the vault.')]),
      },
    });

    buttonIn(row('Old notes'), 'Read')!.click();
    await settle();

    expect(root().querySelector('textarea')).toBeNull();
    expect(root().querySelector('input')).toBeNull();
    expect(root().querySelectorAll('.message').length).toBe(2);
    expect(root().querySelector('.message-body strong')?.textContent).toBe('the');
    expect(button('Reopen')).toBeNull();
    expect(root().querySelector('.past-list')).toBeNull();

    buttonIn(root(), 'Back to the list')!.click();
    await settle();

    expect(rows().length).toBe(3);
    expect(document.activeElement).toBe(buttonIn(row('Old notes'), 'Read'));
  });

  it('asks the delete question in place, and Cancel keeps the conversation', async () => {
    const calls = await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });

    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();

    expect(row('Dragon plan').querySelector('[role="alertdialog"]')?.textContent).toContain(
      'Delete for good? It cannot be recovered. The table and the log stay as they are.',
    );
    expect(document.activeElement).toBe(buttonIn(row('Dragon plan'), 'Cancel'));
    buttonIn(row('Dragon plan'), 'Cancel')!.click();
    await settle();

    expect(row('Dragon plan').querySelector('[role="alertdialog"]')).toBeNull();
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('Escape cancels the question first and closes the dialog only on the next press', async () => {
    await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });
    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();

    await escape();
    expect(row('Dragon plan').querySelector('[role="alertdialog"]')).toBeNull();
    expect(closed).toEqual([]);

    await escape();
    expect(closed).toEqual(['dismiss']);
  });

  it('deletes for good after the question, and focus goes to the next entry', async () => {
    const calls = await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'DELETE /api/cockpit/sessions/t1/chats/past/p1': { status: 200, body: { ok: true } },
    });

    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();
    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();

    expect(calls.map((c) => [c.method, c.url])).toContainEqual(['DELETE', '/api/cockpit/sessions/t1/chats/past/p1']);
    expect(rows().map((r) => r.querySelector('.past-name')?.textContent?.trim())).toEqual(['Untitled conversation', 'Old notes']);
    expect(document.activeElement).toBe(buttonIn(rows()[0]!, 'Read'));
  });

  it('after deleting the last entry, focus goes to the previous one', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'DELETE /api/cockpit/sessions/t1/chats/past/p3': { status: 200, body: { ok: true } },
    });

    buttonIn(row('Old notes'), 'Delete')!.click();
    await settle();
    buttonIn(row('Old notes'), 'Delete')!.click();
    await settle();

    expect(rows().length).toBe(2);
    expect(document.activeElement).toBe(buttonIn(row('Untitled conversation'), 'Read'));
  });

  it('after deleting the only entry, focus goes to the close button', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: [PAST[0]!] } },
      'DELETE /api/cockpit/sessions/t1/chats/past/p1': { status: 200, body: { ok: true } },
    });

    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();
    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();

    expect(rows().length).toBe(0);
    expect(document.activeElement).toBe(root().querySelector('.past-close'));
  });

  it('keeps the list and shows the reason when a delete fails', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'DELETE /api/cockpit/sessions/t1/chats/past/p1': { status: 409, body: { error: 'Conversation is open' } },
    });

    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();
    buttonIn(row('Dragon plan'), 'Delete')!.click();
    await settle();

    expect(rows().length).toBe(3);
    expect(text()).toContain('The conversation could not be deleted: Conversation is open');
  });

  it('reopens a conversation: it is selected, the dialog closes with the focus on the message field', async () => {
    const calls = await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'POST /api/cockpit/sessions/t1/chats/past/p1/reopen': { status: 200, body: { tabs: ['a', 'p1'], chat: chat('p1', 'Dragon plan') } },
    });

    buttonIn(row('Dragon plan'), 'Reopen')!.click();
    await settle();

    expect(calls.map((c) => c.method)).toContain('POST');
    expect(closed).toEqual(['reopened']);
    expect(tabs.selectedId()).toBe('p1');
    expect(cockpit.session()?.chats?.map((c) => c.id)).toEqual(['a', 'p1']);
  });

  it('shows the reason inside the dialog when a reopen fails, and the list stays', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'POST /api/cockpit/sessions/t1/chats/past/p1/reopen': { status: 500, body: { error: 'store is locked' } },
    });

    buttonIn(row('Dragon plan'), 'Reopen')!.click();
    await settle();

    expect(closed).toEqual([]);
    expect(rows().length).toBe(3);
    expect(text()).toContain('The conversation could not be reopened: store is locked');
  });

  it('reads a conversation of the list and shows its own name as the title', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'GET /api/cockpit/sessions/t1/chats/past/p2': { status: 200, body: chat('p2', '', [message('m1', 'agent', 'Round one.')]) },
    });

    buttonIn(row('Untitled conversation'), 'Read')!.click();
    await settle();

    expect(text()).toContain('Round one.');
    expect(root().querySelector('.past-read')).not.toBeNull();
  });

  it('closes the dialog and applies nothing when the table changed while the list was loading', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await gate;
        return new Response(JSON.stringify({ chats: PAST }), { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    fixture = TestBed.createComponent(PastChats);
    fixture.componentInstance.close.subscribe((result: string) => closed.push(result));
    fixture.detectChanges();
    cockpit.session.set(session([chat('x')], 't2'));
    release();
    await settle();

    expect(closed).toEqual(['dismiss']);
    expect(rows().length).toBe(0);
  });

  it('moves the focus to Back to the list after Read, so it does not fall to the page', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'GET /api/cockpit/sessions/t1/chats/past/p3': { status: 200, body: chat('p3', 'Old notes', [message('m1', 'dm', 'Hi')]) },
    });

    buttonIn(row('Old notes'), 'Read')!.click();
    await settle();

    expect(document.activeElement).toBe(buttonIn(root(), 'Back to the list'));
  });

  it('after a failed Read, the focus goes back to that entry Read button', async () => {
    await create({
      'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
      'GET /api/cockpit/sessions/t1/chats/past/p3': { status: 500, body: { error: 'gone' } },
    });

    buttonIn(row('Old notes'), 'Read')!.click();
    await settle();

    expect(text()).toContain('The conversation could not be read: gone');
    expect(document.activeElement).toBe(buttonIn(row('Old notes'), 'Read'));
  });

  describe('keeps Tab inside the dialog', () => {
    const press = (shift = false) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: shift, bubbles: true, cancelable: true });
      document.dispatchEvent(event);
      return event;
    };

    it('wraps Tab from the last focusable element of the list to the first, and Shift+Tab back', async () => {
      await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });
      const first = root().querySelector<HTMLElement>('.past-close')!;
      const last = buttonIn(rows()[rows().length - 1]!, 'Delete')!;

      last.focus();
      expect(press(false).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(first);

      expect(press(true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(last);
    });

    it('wraps Tab and Shift+Tab in the reading view too', async () => {
      await create({
        'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } },
        'GET /api/cockpit/sessions/t1/chats/past/p3': { status: 200, body: chat('p3', 'Old notes', [message('m1', 'dm', 'Hi')]) },
      });
      buttonIn(row('Old notes'), 'Read')!.click();
      await settle();
      const first = root().querySelector<HTMLElement>('.past-close')!;
      const back = buttonIn(root(), 'Back to the list')!;

      back.focus();
      press(false);
      expect(document.activeElement).toBe(first);
      press(true);
      expect(document.activeElement).toBe(back);
    });

    it('brings the focus into the dialog when it is outside', async () => {
      await create({ 'GET /api/cockpit/sessions/t1/chats/past': { status: 200, body: { chats: PAST } } });
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      outside.focus();

      press(false);
      expect(document.activeElement).toBe(root().querySelector('.past-close'));
      outside.remove();
    });
  });
});
