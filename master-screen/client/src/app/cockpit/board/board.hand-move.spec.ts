import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { I18n } from '../../i18n';
import { Board } from './board';

const STAMP = '2026-11-12T10:00:00Z';

function session(): CockpitSessionView {
  return {
    id: 's1',
    title: 'Session one',
    createdAt: STAMP,
    updatedAt: STAMP,
    revision: 1,
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    state: {
      position: { location: 'Place', moment: 'Moment', summary: 'Summary' },
      party: [],
      board: { modules: [], frames: [], links: [], highlightId: null },
      ledger: [],
      combat: null,
    },
    messages: [],
    turns: [],
    history: [],
  } as unknown as CockpitSessionView;
}

describe('Board undo label for hand moves', () => {
  let lastGroup: ReturnType<typeof signal<{ actions: { label: string }[] } | null>>;

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    lastGroup = signal<{ actions: { label: string }[] } | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: {
            session: signal<CockpitSessionView | null>(session()),
            lastGroup,
            connected: signal(true),
            action: async () => undefined,
            layout: async () => undefined,
            undo: async () => undefined,
            upload: async () => '',
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function board() {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('shows the hand-move label in English', () => {
    TestBed.inject(I18n).setLanguage('en');
    lastGroup.set({ actions: [{ label: 'Spostamento a mano' }] });
    expect(board().undoLabel()).toBe('Moved by hand');
  });

  it('shows the hand-move label in Italian', () => {
    TestBed.inject(I18n).setLanguage('it');
    lastGroup.set({ actions: [{ label: 'Spostamento a mano' }] });
    expect(board().undoLabel()).toBe('Spostamento a mano');
  });

  it('returns other labels unchanged', () => {
    TestBed.inject(I18n).setLanguage('en');
    lastGroup.set({ actions: [{ label: 'Add sheet' }] });
    expect(board().undoLabel()).toBe('Add sheet');
  });

  it('returns the no-action text when there is no group', () => {
    TestBed.inject(I18n).setLanguage('en');
    lastGroup.set(null);
    expect(board().undoLabel()).toBe(TestBed.inject(I18n).t('liveAgent.noAction'));
  });
});
