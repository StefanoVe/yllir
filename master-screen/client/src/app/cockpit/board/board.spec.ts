import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionGroup, ActionSummary, ChatMessage, ChatView, Combat, CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { I18n } from '../../i18n';
import { Board } from './board';
import { CombatOverlayService } from '../combat/combat-overlay.service';

const COMBAT: Combat = {
  title: 'Combat: Ogre',
  round: 2,
  activeId: 'c-ogre',
  notes: '',
  notices: [],
  participants: [
    { id: 'c-mira', name: 'Mira', kind: 'pc', initiative: 14, conditions: [] },
    { id: 'c-ogre', name: 'Ogre', kind: 'enemy', initiative: 9, hp: 20, maxHp: 30, conditions: [] },
  ],
} as unknown as Combat;

const STAMP = '2026-11-12T10:00:00Z';

function session(combat: Combat | null): CockpitSessionView {
  return {
    id: 's1',
    title: 'Session one',
    createdAt: STAMP,
    updatedAt: STAMP,
    revision: 1,
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    state: {
      position: { location: '', moment: '', summary: '' },
      party: [],
      board: { modules: [], frames: [], links: [], highlightId: null },
      ledger: [],
      combat,
    },
    messages: [],
    turns: [],
    history: [],
  } as unknown as CockpitSessionView;
}

describe('Board combat pill', () => {
  let session$: ReturnType<typeof signal<CockpitSessionView | null>>;

  function render(): { fixture: ReturnType<typeof TestBed.createComponent<Board>> } {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return { fixture };
  }

  function pill(root: HTMLElement): HTMLButtonElement | null {
    const label = TestBed.inject(I18n).t('liveAgent.combat.title');
    return root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  }

  beforeEach(() => {
    // The canvas observes its size; jsdom has no ResizeObserver.
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    session$ = signal<CockpitSessionView | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: {
            session: session$,
            lastGroup: signal(null),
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
    TestBed.resetTestingModule();
  });

  it('shows the pill with a fight and opens the overlay when clicked', () => {
    session$.set(session(COMBAT));
    const { fixture } = render();
    const button = pill(fixture.nativeElement);
    expect(button).not.toBeNull();
    button!.click();
    fixture.detectChanges();
    expect(TestBed.inject(CombatOverlayService).state()).toBe('open');
  });

  it('never renders the cockpit-combat element, before or after the click', () => {
    session$.set(session(COMBAT));
    const { fixture } = render();
    expect(fixture.nativeElement.querySelector('cockpit-combat')).toBeNull();
    pill(fixture.nativeElement)!.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('cockpit-combat')).toBeNull();
  });

  it('shows no pill without a fight in the session', () => {
    session$.set(session(null));
    const { fixture } = render();
    expect(pill(fixture.nativeElement)).toBeNull();
  });
});

describe('Board undo label', () => {
  let session$: ReturnType<typeof signal<CockpitSessionView | null>>;
  let lastGroup$: ReturnType<typeof signal<ActionGroup | null>>;

  function chat(id: string, title: string, firstMasterText = ''): ChatView {
    return {
      id,
      title,
      createdAt: STAMP,
      messages: firstMasterText
        ? [{ id: `${id}-m`, role: 'dm', text: firstMasterText, at: STAMP, turnId: `${id}-t`, status: 'complete' } as ChatMessage]
        : [],
      turns: [],
    };
  }

  function withChats(chats: ChatView[] | undefined): CockpitSessionView {
    return { ...session(null), chats } as CockpitSessionView;
  }

  function group(actionLabel: string, chatId?: string): ActionGroup {
    return {
      id: 'g1',
      at: STAMP,
      origin: 'agent',
      chatId,
      actions: [{ label: actionLabel, type: 'hp.set' } as unknown as ActionSummary],
      undone: false,
    } as ActionGroup;
  }

  function label(): string {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return fixture.componentInstance.undoLabel();
  }

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    session$ = signal<CockpitSessionView | null>(null);
    lastGroup$ = signal<ActionGroup | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: {
            session: session$,
            lastGroup: lastGroup$,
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
    TestBed.resetTestingModule();
  });

  it('keeps today\'s text with one conversation, even when the group names it', () => {
    session$.set(withChats([chat('c1', 'Only one')]));
    lastGroup$.set(group('Set HP', 'c1'));
    expect(label()).toBe('Set HP');
  });

  it('names the group\'s conversation by its title when the table has several', () => {
    session$.set(withChats([chat('c1', 'Tavern'), chat('c2', 'Dungeon')]));
    lastGroup$.set(group('Set HP', 'c2'));
    expect(label()).toBe('Set HP (conversation “Dungeon”)');
  });

  it('names it by the first master message, cut like a title, when the chat has no title', () => {
    const long = 'x'.repeat(70);
    session$.set(withChats([chat('c1', 'Tavern'), chat('c2', '', `  ${long}  `)]));
    lastGroup$.set(group('Set HP', 'c2'));
    expect(label()).toBe(`Set HP (conversation “${'x'.repeat(60)}…”)`);
  });

  it('keeps today\'s text for a master\'s own change, for a closed conversation and for an old group', () => {
    session$.set(withChats([chat('c1', 'Tavern'), chat('c2', 'Dungeon')]));
    lastGroup$.set(group('Set HP'));
    expect(label()).toBe('Set HP');
    lastGroup$.set(group('Set HP', 'closed-chat'));
    expect(label()).toBe('Set HP');
    session$.set(withChats(undefined));
    lastGroup$.set(group('Set HP', 'c1'));
    expect(label()).toBe('Set HP');
  });
});
