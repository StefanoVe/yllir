import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatMessage, ChatView, CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { ChatSource } from './chat-source';
import { ChatTabs } from './chat-tabs';
import { ChatTabsService } from './chat-tabs.service';

function chat(id: string, title = `Chat ${id}`, messages: ChatMessage[] = [], turns: ChatView['turns'] = []): ChatView {
  return { id, title, createdAt: '2026-12-01T10:00:00Z', turns, messages };
}

function agent(id: string, status: ChatMessage['status'] = 'complete'): ChatMessage {
  return { id, role: 'agent', text: 'Answer', at: '2026-12-01T10:05:00Z', turnId: `t-${id}`, status };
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

/** Answers the table's requests in order, one reply per request; the last reply repeats. */
function replies(...answers: { status: number; body: unknown }[]) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body as string | undefined });
      const answer = answers[Math.min(calls.length - 1, answers.length - 1)]!;
      return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } }));
    }),
  );
  return calls;
}

describe('ChatTabs', () => {
  let fixture: ComponentFixture<ChatTabs>;
  let cockpit: CockpitService;
  let scrolled: unknown[][];
  // The fake is an own property of HTMLElement.prototype, restored by its descriptor: whatever another spec left there comes back as it was.
  const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');

  beforeEach(() => {
    scrolled = [];
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: function (this: HTMLElement, options?: unknown) {
        scrolled.push([this, options]);
      },
    });
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useExisting: ChatTabsService }] });
    cockpit = TestBed.inject(CockpitService);
    cockpit.session.set(session([chat('a', 'Chat a', [], []), chat('b', 'Chat b'), chat('c', 'Chat c')]));
    fixture = TestBed.createComponent(ChatTabs);
    fixture.detectChanges();
  });

  afterEach(() => {
    if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
    else delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    vi.unstubAllGlobals();
    localStorage.clear();
    TestBed.resetTestingModule();
  });

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const tablist = (): HTMLElement => root().querySelector<HTMLElement>('[role="tablist"]')!;
  const tabs = (): HTMLElement[] => Array.from(root().querySelectorAll<HTMLElement>('[role="tab"]'));
  const tabNamed = (name: string) => tabs().find((t) => t.textContent?.includes(name))!;
  const closeButton = (name: string) => root().querySelector<HTMLButtonElement>(`button[aria-label="Close ${name}"]`)!;
  const button = (label: string) => Array.from(root().querySelectorAll<HTMLButtonElement>('button')).find((b) => b.getAttribute('aria-label') === label)!;
  const dialog = (): HTMLElement | null => root().querySelector<HTMLElement>('[role="alertdialog"]');
  const dialogButton = (label: string) => Array.from(root().querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')).find((b) => b.textContent?.trim() === label)!;
  const key = (el: HTMLElement, name: string) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    fixture.detectChanges();
  };
  /** Lets the answers of the fake server be read and applied, then renders. */
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
    }
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('shows the conversations as tabs of one tablist, the selected one marked, and a single tab stop', () => {
    expect(tablist().getAttribute('aria-label')).toBe('Assistant conversations');
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Chat a', 'Chat b', 'Chat c']);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs().map((t) => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
  });

  it('shows the strip with one tab too, with the actions', () => {
    cockpit.session.set(session([chat('a', 'Only')]));
    fixture.detectChanges();
    expect(tabs().length).toBe(1);
    expect(button('New conversation')).toBeTruthy();
    expect(root().querySelector('button.clear-chat')).not.toBeNull();
  });

  it('moves the selection with Right, Left, Home and End', () => {
    key(tabNamed('Chat a'), 'ArrowRight');
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
    key(tabNamed('Chat b'), 'End');
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
    key(tabNamed('Chat c'), 'Home');
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    key(tabNamed('Chat a'), 'ArrowLeft');
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
  });

  it('gives the focus to the selected tab when the selection moves', () => {
    key(tabNamed('Chat a'), 'ArrowRight');
    expect(document.activeElement).toBe(tabNamed('Chat b'));
  });

  it('closes the focused tab with Delete and focuses the one that takes its place', async () => {
    const calls = replies({ status: 200, body: { tabs: ['a', 'c'] } });
    key(tabNamed('Chat a'), 'ArrowRight');
    expect(tabNamed('Chat b').getAttribute('aria-selected')).toBe('true');

    key(tabNamed('Chat b'), 'Delete');
    await settle();

    expect(calls[0]).toMatchObject({ url: '/api/cockpit/sessions/t1/chats/b/close', method: 'POST' });
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Chat a', 'Chat c']);
    expect(tabNamed('Chat c').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(tabNamed('Chat c'));
  });

  it('gives each close button a label with the name and keeps it out of the tab order', () => {
    const close = closeButton('Chat b');
    expect(close.tabIndex).toBe(-1);
    expect(close.closest('[role="tab"]')).toBeNull();
    expect(tabNamed('Chat b').contains(close)).toBe(false);
  });

  it('closes a tab with its close button', async () => {
    const calls = replies({ status: 200, body: { tabs: ['a', 'c'] } });

    closeButton('Chat b').click();
    await settle();

    expect(calls.map((c) => c.url)).toEqual(['/api/cockpit/sessions/t1/chats/b/close']);
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Chat a', 'Chat c']);
  });

  it('asks in place when the tab is still answering, with Cancel focused', async () => {
    replies({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } });

    closeButton('Chat b').click();
    await settle();

    expect(dialog()).not.toBeNull();
    expect(dialog()!.textContent).toContain('still answering in this conversation');
    expect(document.activeElement).toBe(dialogButton('Cancel'));
  });

  it('Cancel and Escape change nothing and return the focus to the tab', async () => {
    replies({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } });
    closeButton('Chat b').click();
    await settle();

    key(dialog()!, 'Escape');
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(tabNamed('Chat b'));
    expect(tabs().length).toBe(3);
  });

  it('Stop and close closes the tab with stop: true', async () => {
    const calls = replies({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } }, { status: 200, body: { tabs: ['a', 'c'] } });
    closeButton('Chat b').click();
    await settle();

    dialogButton('Stop and close').click();
    await settle();

    expect(calls.map((c) => JSON.parse(c.body ?? '{}'))).toEqual([{ stop: false }, { stop: true }]);
    expect(dialog()).toBeNull();
    expect(tabs().length).toBe(2);
  });

  it('closes the question when the list changes under it', async () => {
    replies({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } });
    closeButton('Chat b').click();
    await settle();
    expect(dialog()).not.toBeNull();

    cockpit.session.set(session([chat('a', 'Chat a'), chat('b', 'Chat b'), chat('c', 'Chat c'), chat('d', 'Chat d')]));
    await settle();

    expect(dialog()).toBeNull();
  });

  it('opens a conversation, selects it, scrolls it into view and asks for the message field', async () => {
    const calls = replies({ status: 201, body: chat('n', '') });
    let focus = 0;
    fixture.componentInstance.focusMessage.subscribe(() => focus++);

    button('New conversation').click();
    await settle();

    expect(calls.map((c) => [c.method, c.url])).toEqual([['POST', '/api/cockpit/sessions/t1/chats']]);
    expect(tabs().map((t) => t.textContent?.trim())).toEqual(['Chat a', 'Chat b', 'Chat c', 'New conversation']);
    expect(tabNamed('New conversation').getAttribute('aria-selected')).toBe('true');
    expect(scrolled.some(([el, options]) => (el as HTMLElement).contains(tabNamed('New conversation')) && JSON.stringify(options) === JSON.stringify({ block: 'nearest', inline: 'nearest' }))).toBe(true);
    expect(focus).toBe(1);
  });

  it('asks for the message field after a clear', async () => {
    replies({ status: 200, body: { tabs: ['n', 'b', 'c'], chat: chat('n', '') } });
    cockpit.session.set(session([chat('a', 'Chat a', [agent('m1')]), chat('b'), chat('c')]));
    fixture.detectChanges();
    let focus = 0;
    fixture.componentInstance.focusMessage.subscribe(() => focus++);

    button('Clear conversation').click();
    await settle();

    expect(focus).toBe(1);
  });

  it('keeps Clear and New outside the scrolling tab list', () => {
    expect(tablist().contains(button('New conversation'))).toBe(false);
    expect(tablist().contains(root().querySelector('button.clear-chat'))).toBe(false);
  });

  it('gives a conversation without a title the name "New conversation"', () => {
    cockpit.session.set(session([chat('a', ''), chat('b')]));
    fixture.detectChanges();
    expect(tabs()[0]!.textContent?.trim()).toBe('New conversation');
  });

  it('marks a hidden tab that is working with an icon and screen-reader text', () => {
    cockpit.session.set(session([chat('a'), chat('b', 'Chat b', [], [{ id: 't-r', messageId: 'm', status: 'running' }] as ChatView['turns'])]));
    fixture.detectChanges();

    expect(tabNamed('Chat b').textContent).toContain('Answering');
    expect(tabNamed('Chat b').querySelector('ui-icon')).not.toBeNull();
    expect(tabNamed('Chat a').textContent).not.toContain('Answering');
  });

  it('announces a new answer in a hidden tab politely, outside the tablist', () => {
    const live = root().querySelector<HTMLElement>('[aria-live="polite"]')!;
    expect(live).not.toBeNull();
    expect(tablist().contains(live)).toBe(false);
    expect(live.textContent?.trim()).toBe('');

    cockpit.session.set(session([chat('a'), chat('b', 'Chat b', [agent('m-b1')])]));
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();

    expect(live.textContent?.trim()).toBe('New answer in Chat b');
  });

  it('keeps the focus where it was when a close failed', async () => {
    replies({ status: 500, body: { error: 'disk full' } });
    tabNamed('Chat c').focus();

    closeButton('Chat b').click();
    await settle();

    expect(document.activeElement).toBe(tabNamed('Chat c'));
  });

  it('keeps the focus off the selected tab when Stop and close failed', async () => {
    replies({ status: 409, body: { error: 'An answer is running.', code: 'chat-busy' } }, { status: 500, body: { error: 'disk full' } });
    closeButton('Chat b').click();
    await settle();

    dialogButton('Stop and close').click();
    await settle();

    expect(dialog()).toBeNull();
    expect(document.activeElement).not.toBe(tabNamed('Chat a'));
  });


  it('opens the past conversations from the strip, and Escape closes them with the focus back on that button', async () => {
    replies({ status: 200, body: { chats: [] } });
    button('Past conversations').click();
    await settle();

    expect(root().querySelector('[role="dialog"][aria-modal="true"]')).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(root().querySelector('[role="dialog"][aria-modal="true"]')).toBeNull();
    expect(document.activeElement).toBe(button('Past conversations'));
  });

  it('scrolls the whole selected tab item into view, not only its name button', () => {
    const tabItem = (name: string) => tabNamed(name).parentElement as HTMLElement;
    scrolled = [];
    key(tabNamed('Chat a'), 'ArrowRight');
    fixture.detectChanges();
    const [target, options] = scrolled.at(-1) as [HTMLElement, unknown];
    expect(target).toBe(tabItem('Chat b'));
    expect(target.classList.contains('tab-item')).toBe(true);
    expect(target.classList.contains('selected')).toBe(true);
    expect(JSON.stringify(options)).toBe(JSON.stringify({ block: 'nearest', inline: 'nearest' }));
  });

  it('scrolls the selected tab item again when its name changes', () => {
    scrolled = [];
    cockpit.session.set(session([chat('a', 'A much longer name that takes more room'), chat('b'), chat('c')]));
    fixture.detectChanges();
    const target = scrolled.at(-1)?.[0] as HTMLElement | undefined;
    expect(target?.classList.contains('tab-item')).toBe(true);
    expect(target?.textContent).toContain('A much longer name');
  });

  it('does not scroll again when nothing about the selected tab changed', () => {
    scrolled = [];
    cockpit.session.set(session([chat('a', 'Chat a'), chat('b'), chat('c')]));
    fixture.detectChanges();
    expect(scrolled.length).toBe(0);
  });
});
