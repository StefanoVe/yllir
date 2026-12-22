import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CockpitService } from '../cockpit.service';
import { ChatSource, type ChatThreadView } from './chat-source';
import { Composer } from './composer';

/** A source whose conversation the test switches by hand, as the table's tab strip does. */
class SwitchableSource extends ChatSource {
  override readonly session = signal<ChatThreadView | null>({ id: 'a', messages: [], turns: [] });
  override readonly chatError = signal('');
  override readonly replacement = signal<{ from: string; to: string } | null>(null);
  async send(): Promise<unknown> {
    return undefined;
  }
  async cancel(): Promise<void> {}
  async clear(): Promise<'done' | 'busy'> {
    return 'done';
  }
  show(id: string | null) {
    this.session.set(id === null ? null : { id, messages: [], turns: [] });
  }
}

describe('Composer unsent text', () => {
  let fixture: ComponentFixture<Composer>;
  let source: SwitchableSource;
  let sent: string[];

  /** Lets the field take the value the composer set, and the frame in which it sizes the field, as the browser does. */
  async function settle() {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    fixture.detectChanges();
  }

  function field(): HTMLTextAreaElement {
    return (fixture.nativeElement as HTMLElement).querySelector<HTMLTextAreaElement>('textarea[name="draft"]')!;
  }

  function type(text: string) {
    field().value = text;
    field().dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function switchTo(id: string | null) {
    source.show(id);
    await settle();
  }

  beforeEach(() => {
    sent = [];
    source = new SwitchableSource();
    TestBed.configureTestingModule({
      providers: [
        { provide: ChatSource, useValue: source },
        { provide: CockpitService, useValue: { session: signal(null), setModel: async () => undefined } },
      ],
    });
    fixture = TestBed.createComponent(Composer);
    fixture.componentInstance.send.subscribe((text: string) => sent.push(text));
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('keeps the unsent text of each conversation and shows the one that is selected', async () => {
    await settle();
    type('one');
    await switchTo('b');
    expect(field().value).toBe('');
    type('two');
    await switchTo('a');
    expect(field().value).toBe('one');
    await switchTo('b');
    expect(field().value).toBe('two');
  });

  it('follows the height of the text shown: a conversation with text is taller than an empty one', async () => {
    await settle();
    Object.defineProperty(field(), 'scrollHeight', { configurable: true, get: () => 120 });
    type('a long message');
    await switchTo('b');
    expect(field().style.height).toBe('');
    await switchTo('a');
    expect(field().style.height).toBe('120px');
  });

  it('empties only the conversation the message was sent from, and keeps the text written in another one', async () => {
    await settle();
    type('hello');
    fixture.nativeElement.querySelector('button.send').click();
    await settle();
    expect(sent).toEqual(['hello']);
    await switchTo('b');
    type('bee');
    await switchTo('a');
    expect(field().value).toBe('');
    await switchTo('b');
    expect(field().value).toBe('bee');
  });

  it('puts a failed message back into the conversation it was sent from, not into the one shown now', async () => {
    await settle();
    type('hello');
    fixture.nativeElement.querySelector('button.send').click();
    await settle();
    await switchTo('b');
    fixture.componentInstance.restore('a', 'hello');
    await settle();
    expect(field().value).toBe('');
    await switchTo('a');
    expect(field().value).toBe('hello');
  });

  it('restores a failed message into the conversation shown, before what is already written there', async () => {
    await settle();
    type('hello');
    fixture.nativeElement.querySelector('button.send').click();
    await settle();
    type('next');
    fixture.componentInstance.restore('a', 'hello');
    await settle();
    expect(field().value).toBe('hello\nnext');
  });

  it('keeps the text of a combat chat that has no thread yet, and keeps it when the thread appears', async () => {
    await switchTo(null);
    type('before the thread');
    await switchTo('thread-1');
    expect(field().value).toBe('before the thread');
    await switchTo(null);
    expect(field().value).toBe('');
  });

  describe('clear while writing', () => {
    it('moves the unsent text into the empty conversation that replaces the cleared one, when the event came first', async () => {
      await switchTo('a');
      type('draft');
      source.replacement.set({ from: 'a', to: 'n' });
      await switchTo('n');
      expect(field().value).toBe('draft');
      await switchTo('a');
      expect(field().value).toBe('');
    });

    it('moves the unsent text when the answer of the clear came first, and the switch comes after', async () => {
      await switchTo('a');
      type('draft');
      await switchTo('n');
      expect(field().value).toBe('');
      source.replacement.set({ from: 'a', to: 'n' });
      await settle();
      expect(field().value).toBe('draft');
    });

    it('moves the text while another conversation is shown, without showing it there', async () => {
      await switchTo('a');
      type('draft');
      await switchTo('b');
      source.replacement.set({ from: 'a', to: 'n' });
      await settle();
      expect(field().value).toBe('');
      await switchTo('n');
      expect(field().value).toBe('draft');
    });

    it('does not move the text over text the replacement already has', async () => {
      await switchTo('n');
      type('mine');
      await switchTo('a');
      type('old');
      await switchTo('b');
      source.replacement.set({ from: 'a', to: 'n' });
      await switchTo('n');
      expect(field().value).toBe('mine');
    });

    it('handles each replacement once: a later switch does not write the old text again', async () => {
      await switchTo('a');
      type('draft');
      source.replacement.set({ from: 'a', to: 'n' });
      await switchTo('n');
      type('edited');
      await switchTo('b');
      await switchTo('n');
      expect(field().value).toBe('edited');
    });

    it('moves the combat text into the new thread when the clear binds a new thread', async () => {
      await switchTo('t1');
      type('draft');
      await switchTo(null);
      source.replacement.set({ from: 't1', to: 't2' });
      await switchTo('t2');
      expect(field().value).toBe('draft');
    });

    it('keeps the text of a switch that has no replacement where it was written', async () => {
      await switchTo('a');
      type('draft');
      await switchTo('b');
      await switchTo('a');
      expect(field().value).toBe('draft');
    });
  });
});
