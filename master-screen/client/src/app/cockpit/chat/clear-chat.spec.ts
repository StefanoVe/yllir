import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChatMessage } from '@shared/cockpit-types';
import { ClearChat } from './clear-chat';
import { ChatSource, type ChatThreadView } from './chat-source';
import { I18n } from '../../i18n';

const MESSAGE: ChatMessage = { id: 'm1', role: 'dm', text: 'Hello', at: '2026-12-01T10:00:00Z', turnId: 't1', status: 'complete' } as ChatMessage;

/** A conversation that answers the clear with "done" (it becomes empty) or "busy", as the server would. */
class FakeSource extends ChatSource {
  override readonly session = signal<ChatThreadView | null>({ id: 'a', messages: [MESSAGE], turns: [] });
  override readonly chatError = signal('');
  readonly clears: boolean[] = [];
  /** The answer of the next clear; the default clears the conversation. */
  next: 'done' | 'busy' | 'failed' = 'done';
  /** While set, the clear waits for it to resolve. */
  hold: Promise<void> | null = null;

  async send(): Promise<unknown> {
    return undefined;
  }
  async cancel(): Promise<void> {}
  async clear(stop: boolean): Promise<'done' | 'busy'> {
    this.clears.push(stop);
    const asked = this.session()?.id;
    if (this.hold) await this.hold;
    if (this.next === 'busy') return 'busy';
    if (this.next === 'failed') {
      this.chatError.set('The conversation could not be cleared: disk full');
      return 'done';
    }
    // Like the real source: the cleared conversation is replaced, unless the page moved to another one meanwhile.
    if (this.session()?.id === asked) this.session.set({ id: 'b', messages: [], turns: [] });
    return 'done';
  }
}

describe('ClearChat', () => {
  let fixture: ComponentFixture<ClearChat>;
  let source: FakeSource;
  let i18n: I18n;

  beforeEach(() => {
    source = new FakeSource();
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useValue: source }] });
    i18n = TestBed.inject(I18n);
    fixture = TestBed.createComponent(ClearChat);
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const button = (): HTMLButtonElement => root().querySelector<HTMLButtonElement>('button.clear-chat')!;
  const dialog = (): HTMLElement | null => root().querySelector<HTMLElement>('[role="alertdialog"]');
  const dialogButton = (label: string): HTMLButtonElement =>
    Array.from(root().querySelectorAll<HTMLButtonElement>('.clear-confirm button')).find((b) => b.textContent?.trim() === label)!;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };

  it('is labelled "Clear conversation" and is enabled when the conversation has messages', () => {
    expect(button().getAttribute('aria-label')).toBe(i18n.t('liveAgent.clear.label'));
    expect(button().getAttribute('aria-label')).toBe('Clear conversation');
    expect(button().disabled).toBe(false);
  });

  it('is disabled when there is no conversation or it has no messages', () => {
    source.session.set({ id: 'a', messages: [], turns: [] });
    fixture.detectChanges();
    expect(button().disabled).toBe(true);

    source.session.set(null);
    fixture.detectChanges();
    expect(button().disabled).toBe(true);
  });

  it('clears at once when no answer is running, and emits cleared', async () => {
    let emitted = 0;
    fixture.componentInstance.cleared.subscribe(() => emitted++);

    button().click();
    await settle();

    expect(source.clears).toEqual([false]);
    expect(dialog()).toBeNull();
    expect(emitted).toBe(1);
  });

  it('asks in place when the answer is still running, with Cancel focused', async () => {
    source.next = 'busy';
    button().click();
    await settle();

    const confirm = dialog()!;
    expect(confirm).not.toBeNull();
    expect(confirm.getAttribute('aria-labelledby')).toBeTruthy();
    expect(root().querySelector('#' + confirm.getAttribute('aria-labelledby'))?.textContent).toContain('still answering');
    expect(document.activeElement).toBe(dialogButton('Cancel'));
    expect(source.clears).toEqual([false]);
  });

  it('clears with stop when the master confirms "Stop and clear"', async () => {
    let emitted = 0;
    fixture.componentInstance.cleared.subscribe(() => emitted++);
    source.next = 'busy';
    button().click();
    await settle();

    source.next = 'done';
    dialogButton('Stop and clear').click();
    await settle();

    expect(source.clears).toEqual([false, true]);
    expect(dialog()).toBeNull();
    expect(emitted).toBe(1);
  });

  it('Cancel changes nothing and returns the focus to the button', async () => {
    source.next = 'busy';
    button().click();
    await settle();

    dialogButton('Cancel').click();
    await settle();

    expect(source.clears).toEqual([false]);
    expect(source.session()?.messages.length).toBe(1);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('Escape cancels the question and returns the focus to the button', async () => {
    source.next = 'busy';
    button().click();
    await settle();

    dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();

    expect(source.clears).toEqual([false]);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('disables its buttons while the request is in progress', async () => {
    source.next = 'busy';
    button().click();
    await settle();

    let release!: () => void;
    source.hold = new Promise<void>((resolve) => (release = resolve));
    dialogButton('Stop and clear').click();
    await settle();

    expect(button().disabled).toBe(true);
    expect(dialogButton('Stop and clear').disabled).toBe(true);
    expect(dialogButton('Cancel').disabled).toBe(true);

    release();
    await settle();
  });

  it('closes the question without clearing when the selected conversation changes meanwhile', async () => {
    source.next = 'busy';
    button().click();
    await settle();
    expect(dialog()).not.toBeNull();

    source.session.set({ id: 'b', messages: [MESSAGE], turns: [] });
    await settle();

    expect(dialog()).toBeNull();
    expect(source.clears).toEqual([false]);
    expect(document.activeElement).not.toBe(button());
  });

  it('confirm never clears a conversation other than the one asked about', async () => {
    source.next = 'busy';
    button().click();
    await settle();

    source.session.set({ id: 'b', messages: [MESSAGE], turns: [] });
    fixture.componentInstance.confirm();
    await settle();

    expect(source.clears).toEqual([false]);
    expect(source.session()?.id).toBe('b');
  });

  it('emits no cleared when the master moved to another conversation during the clear', async () => {
    let emitted = 0;
    fixture.componentInstance.cleared.subscribe(() => emitted++);
    let release!: () => void;
    source.hold = new Promise<void>((resolve) => (release = resolve));

    button().click();
    await settle();
    source.session.set({ id: 'z', messages: [MESSAGE], turns: [] });
    release();
    await settle();

    expect(source.session()?.id).toBe('z');
    expect(emitted).toBe(0);
  });

  it('gives each instance its own id for the confirmation text', async () => {
    source.next = 'busy';
    button().click();
    await settle();
    const second = TestBed.createComponent(ClearChat);
    second.detectChanges();
    second.nativeElement.querySelector('button.clear-chat').click();
    await second.whenStable();
    second.detectChanges();

    const ids = [fixture.nativeElement, second.nativeElement].map(
      (root: HTMLElement) => root.querySelector<HTMLElement>('[role="alertdialog"] p')?.id,
    );
    expect(ids.every((id) => !!id)).toBe(true);
    expect(new Set(ids).size).toBe(2);
    second.destroy();
  });

  it('does not open the question when the shown conversation changed while the clear was answered busy', async () => {
    source.next = 'busy';
    let release!: () => void;
    source.hold = new Promise<void>((resolve) => (release = resolve));

    button().click();
    await settle();
    source.session.set({ id: 'b', messages: [MESSAGE], turns: [] });
    release();
    await settle();

    expect(dialog()).toBeNull();
    expect(source.session()?.id).toBe('b');
  });

  it('keeps the messages, shows the reason and does not emit cleared when the clear fails', async () => {
    let emitted = 0;
    fixture.componentInstance.cleared.subscribe(() => emitted++);
    source.next = 'failed';

    button().click();
    await settle();

    expect(source.chatError()).toBe('The conversation could not be cleared: disk full');
    expect(source.session()?.messages.length).toBe(1);
    expect(emitted).toBe(0);
    expect(document.activeElement).toBe(button());
  });
});
