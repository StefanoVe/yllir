import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@shared/cockpit-types';
import { Chat, markdownRenders, renderMessageMarkdown } from './chat';
import { ChatSource, type ChatThreadView } from './chat-source';
import { I18n } from '../../i18n';

/** A conversation whose clear empties it at once. */
class EmptyingSource extends ChatSource {
  override readonly session = signal<ChatThreadView | null>({
    id: 'a',
    messages: [{ id: 'm1', role: 'dm', text: 'Hello', at: '2026-12-01T10:00:00Z', turnId: 't1', status: 'complete' } as ChatMessage],
    turns: [],
  });
  override readonly chatError = signal('');
  async send(): Promise<unknown> {
    return undefined;
  }
  async cancel(): Promise<void> {}
  async clear(): Promise<'done' | 'busy'> {
    this.session.set({ id: 'b', messages: [], turns: [] });
    return 'done';
  }
}

describe('Chat header', () => {
  let fixture: ComponentFixture<Chat>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: EmptyingSource }] });
    fixture = TestBed.createComponent(Chat);
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('has no Clear in its header: the tab strip holds it', () => {
    fixture.componentRef.setInput('collapsible', true);
    fixture.detectChanges();
    const head = (fixture.nativeElement as HTMLElement).querySelector('.chat-head')!;
    expect(head.querySelector('button.clear-chat')).toBeNull();
    expect(head.querySelector('.assistant-toggle')).not.toBeNull();
  });

  it('moves the focus to the message field when focusComposer is called', () => {
    fixture.componentInstance.focusComposer();
    expect(document.activeElement).toBe((fixture.nativeElement as HTMLElement).querySelector('textarea[name="draft"]'));
  });
});

describe('Chat folded mark', () => {
  let fixture: ComponentFixture<Chat>;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: EmptyingSource }] });
    fixture = TestBed.createComponent(Chat);
    fixture.componentRef.setInput('collapsible', true);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function mark(): HTMLElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.strip .unread-mark');
  }

  it('shows no mark on the folded strip without its own activity or the table attention', () => {
    fixture.componentRef.setInput('collapsed', true);
    fixture.detectChanges();
    expect(mark()).toBeNull();
  });

  it('shows the mark on the folded strip when another conversation of the table needs the master', () => {
    fixture.componentRef.setInput('collapsed', true);
    fixture.componentRef.setInput('attention', true);
    fixture.detectChanges();
    expect(mark()).not.toBeNull();
    expect(mark()!.getAttribute('aria-hidden')).toBeNull();
    expect(mark()!.textContent).toContain(TestBed.inject(I18n).t('liveBoard.attention'));
  });

  it('shows no mark while unfolded, whatever the table attention', () => {
    fixture.componentRef.setInput('collapsed', false);
    fixture.componentRef.setInput('attention', true);
    fixture.detectChanges();
    expect(mark()).toBeNull();
  });
});

describe('renderMessageMarkdown', () => {
  it('turns a blank line into a new paragraph and a single break into a line break', () => {
    const html = renderMessageMarkdown('First line\nsecond line\n\nNext paragraph');
    expect(html).toBe('<p>First line<br>second line</p><p>Next paragraph</p>');
  });

  it('keeps a list as its own block between paragraphs', () => {
    const html = renderMessageMarkdown('Before\n- one\n- two\nAfter');
    expect(html).toContain('<p>Before</p>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('<p>After</p>');
    expect(html).not.toContain('<p><ul>');
  });

  it('escapes the text before rendering', () => {
    expect(renderMessageMarkdown('<b>x</b>')).toBe('<p>&lt;b&gt;x&lt;/b&gt;</p>');
  });
});

/** A source whose conversation the test switches and grows by hand. */
class ConversationsSource extends ChatSource {
  readonly conversations = new Map<string, ChatThreadView>();
  override readonly session = signal<ChatThreadView | null>(null);
  override readonly chatError = signal('');
  sendResult = Promise.resolve<unknown>(undefined);
  send(): Promise<unknown> {
    return this.sendResult;
  }
  async cancel(): Promise<void> {}
  async clear(): Promise<'done' | 'busy'> {
    return 'done';
  }
  show(id: string) {
    this.session.set(this.conversations.get(id)!);
  }
  add(id: string, count: number, from = 0) {
    const messages = Array.from({ length: count }, (_, i) => {
      const n = from + i;
      return { id: `${id}-m${n}`, role: 'dm', text: `Message ${n}`, at: '2026-12-01T10:00:00Z', turnId: `${id}-t`, status: 'complete' } as ChatMessage;
    });
    const current = this.conversations.get(id)?.messages ?? [];
    this.conversations.set(id, { id, messages: [...current, ...messages], turns: [] });
  }
}

/** Gives the message list a scroll height and a scroll position that the test controls. */
function measurable(list: HTMLElement) {
  let top = 0;
  Object.defineProperty(list, 'scrollHeight', { configurable: true, get: () => 1000 });
  Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => 100 });
  Object.defineProperty(list, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => (top = v) });
}

function frame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

describe('Chat conversation switch', () => {
  let fixture: ComponentFixture<Chat>;
  let source: ConversationsSource;
  let list: HTMLElement;

  async function render() {
    fixture.detectChanges();
    await frame();
    fixture.detectChanges();
  }

  async function switchTo(id: string) {
    source.show(id);
    await render();
  }

  function scrollTo(top: number) {
    list.scrollTop = top;
    list.dispatchEvent(new Event('scroll'));
  }

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: ConversationsSource }] });
    fixture = TestBed.createComponent(Chat);
    source = TestBed.inject(ChatSource) as ConversationsSource;
    source.add('a', 30);
    source.add('b', 40);
    source.show('a');
    await render();
    list = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.messages')!;
    measurable(list);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows a switched conversation as a first display: no new messages count and no jump button', async () => {
    scrollTo(100);
    await switchTo('b');
    expect(fixture.componentInstance.newCount()).toBe(0);
    expect((fixture.nativeElement as HTMLElement).querySelector('.jump-bottom')).toBeNull();
  });

  it('starts a conversation at its end when it is shown for the first time', async () => {
    await switchTo('b');
    expect(list.scrollTop).toBe(1000);
  });

  it('counts a new message of the shown conversation while the master is scrolled up', async () => {
    scrollTo(100);
    source.add('a', 1, 30);
    source.show('a');
    await render();
    expect(fixture.componentInstance.newCount()).toBe(1);
    expect((fixture.nativeElement as HTMLElement).querySelector('.jump-bottom')).not.toBeNull();
  });

  it('restores the scroll position of a conversation the master had scrolled up in', async () => {
    scrollTo(300);
    await switchTo('b');
    scrollTo(500);
    await switchTo('a');
    expect(list.scrollTop).toBe(300);
    expect(fixture.componentInstance.newCount()).toBe(0);
  });

  it('starts at the end a conversation that got messages while it was hidden', async () => {
    scrollTo(300);
    await switchTo('b');
    source.add('a', 2, 30);
    await switchTo('a');
    expect(list.scrollTop).toBe(1000);
  });

  it('sends a failed message back to the composer of the conversation it was sent from', async () => {
    let fail!: (reason: Error) => void;
    source.sendResult = new Promise((_, reject) => (fail = reject));
    const root = fixture.nativeElement as HTMLElement;
    const field = root.querySelector<HTMLTextAreaElement>('textarea[name="draft"]')!;
    field.value = 'hello';
    field.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    root.querySelector<HTMLButtonElement>('button.send')!.click();
    await switchTo('b');
    fail(new Error('network down'));
    await source.sendResult.catch(() => undefined);
    await render();
    expect(field.value).toBe('');
    await switchTo('a');
    expect(field.value).toBe('hello');
  });
});

describe('Markdown of the messages, cached', () => {
  it('renders a text once: the same text again gives the same output without a new render', () => {
    const before = markdownRenders();
    const first = renderMessageMarkdown('Same **text** again');
    const second = renderMessageMarkdown('Same **text** again');
    expect(second).toBe(first);
    expect(markdownRenders() - before).toBe(1);
  });

  it('renders again when the text changes', () => {
    const before = markdownRenders();
    renderMessageMarkdown('Changing text one');
    renderMessageMarkdown('Changing text two');
    expect(markdownRenders() - before).toBe(2);
  });

  it('keeps the cache bounded: a text seen long ago is rendered again', () => {
    renderMessageMarkdown('Old text kept for a while');
    for (let i = 0; i < 2500; i++) renderMessageMarkdown(`Filler ${i}`);
    const before = markdownRenders();
    expect(renderMessageMarkdown('Old text kept for a while')).toBe('<p>Old text kept for a while</p>');
    expect(markdownRenders() - before).toBe(1);
  });

  it('renders nothing on a second pass over a long conversation of 500 messages', () => {
    const texts = Array.from({ length: 500 }, (_, i) => `Message ${i} with **bold** text`);
    for (const text of texts) renderMessageMarkdown(text);
    const before = markdownRenders();
    for (const text of texts) renderMessageMarkdown(text);
    expect(markdownRenders() - before).toBe(0);
  });

  it('evicts the oldest texts once the cached texts add up to more than 4,000,000 characters, and keeps the newest', () => {
    const big = (c: string) => c.repeat(1_100_000);
    const first = big('a');
    renderMessageMarkdown(first);
    for (const c of ['b', 'c', 'd']) renderMessageMarkdown(big(c));
    const before = markdownRenders();
    renderMessageMarkdown(big('d'));
    expect(markdownRenders() - before).toBe(0);
    renderMessageMarkdown(first);
    expect(markdownRenders() - before).toBe(1);
  });

  it('does not render the messages again when only the draft changes', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: EmptyingSource }] });
    const fixture = TestBed.createComponent(Chat);
    fixture.detectChanges();
    const before = markdownRenders();
    const field = fixture.nativeElement.querySelector('textarea[name="draft"]') as HTMLTextAreaElement;
    for (const text of ['a', 'ab', 'abc']) {
      field.value = text;
      field.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }
    expect(markdownRenders() - before).toBe(0);
    TestBed.resetTestingModule();
  });

  it('renders a message again when its text changes', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: EmptyingSource }] });
    const fixture = TestBed.createComponent(Chat);
    fixture.detectChanges();
    const source = TestBed.inject(ChatSource) as EmptyingSource;
    const before = markdownRenders();
    source.session.set({ id: 'a', turns: [], messages: [{ id: 'm1', role: 'dm', text: 'Edited text', at: '2026-12-01T10:00:00Z', turnId: 't1', status: 'complete' } as ChatMessage] });
    fixture.detectChanges();
    expect(markdownRenders() - before).toBe(1);
    expect(fixture.nativeElement.textContent).toContain('Edited text');
    TestBed.resetTestingModule();
  });
});
