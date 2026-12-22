import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Turn } from '@shared/cockpit-types';
import { I18n } from '../../i18n';
import { ChatSource, type ChatThreadView } from './chat-source';
import { TurnStatus } from './turn-status';

/** A conversation whose turns the test sets. */
class TurnsSource extends ChatSource {
  override readonly session = signal<ChatThreadView | null>(null);
  override readonly chatError = signal('');
  async send(): Promise<unknown> {
    return undefined;
  }
  async cancel(): Promise<void> {}
  async clear(): Promise<'done' | 'busy'> {
    return 'done';
  }
}

function turn(id: string, status: string): Turn {
  return { id, status, startedAt: new Date().toISOString() } as unknown as Turn;
}

describe('TurnStatus waiting message', () => {
  let fixture: ComponentFixture<TurnStatus>;
  let source: TurnsSource;
  let i18n: I18n;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatSource, useClass: TurnsSource }] });
    source = TestBed.inject(ChatSource) as TurnsSource;
    i18n = TestBed.inject(I18n);
    fixture = TestBed.createComponent(TurnStatus);
  });

  afterEach(() => {
    fixture.destroy();
    TestBed.resetTestingModule();
  });

  function show(turns: Turn[]) {
    source.session.set({ id: 'a', messages: [], turns });
    fixture.detectChanges();
  }

  function label(): string {
    return (fixture.nativeElement as HTMLElement).querySelector('.turn-status .label')?.textContent?.trim() ?? '';
  }

  it('says Queued for a message that waits behind a running answer of its conversation', () => {
    show([turn('t1', 'queued')]);
    expect(label()).toBe(i18n.t('liveAgent.turn.statusQueued'));
    expect(label()).toBe('Queued');
  });

  it('shows the running answer first and counts the messages still waiting', () => {
    show([turn('t1', 'running'), turn('t2', 'queued')]);
    expect(label()).toBe(i18n.t('liveAgent.turn.statusRunning'));
    expect((fixture.nativeElement as HTMLElement).querySelector('.turn-status small')?.textContent).toContain(
      i18n.t('liveAgent.turn.queued', { n: 1 }),
    );
  });

  it('shows nothing when the conversation has no waiting or running answer', () => {
    show([turn('t1', 'done')]);
    expect((fixture.nativeElement as HTMLElement).querySelector('.turn-status')).toBeNull();
  });
});
