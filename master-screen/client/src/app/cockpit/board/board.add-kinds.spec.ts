import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardModuleView, CockpitSessionView } from '@shared/cockpit-types';
import type { DocSummary } from '@shared/types';
import { CockpitService } from '../cockpit.service';
import { I18n } from '../../i18n';
import { DocumentsService } from '../support/documents.service';
import { BoardViewService } from '../board-view.service';
import { ToastService } from '../../core/toast.service';
import { Board } from './board';
import { MusicApiService } from '../../music/music-api.service';
import { MusicBoardAdd } from '../../music/board-add';
import { MusicPlayerService } from '../../music/music-player.service';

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
      position: { location: '', moment: '', summary: '' },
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

const DOCS = [
  { title: 'Ember Worm', path: 'Creature/Ember Worm.md', kind: 'enemy' },
  { title: 'Ash Wolf', path: 'Creature/Ash Wolf.md', kind: 'enemy' },
  { title: 'Mira', path: 'Personaggi/Mira.md', kind: 'npc' },
] as unknown as DocSummary[];

describe('Board add dialog by kind', () => {
  let session$: ReturnType<typeof signal<CockpitSessionView | null>>;
  let action: ReturnType<typeof vi.fn>;
  let boardView: {
    focusLater: ReturnType<typeof vi.fn>;
    setCenter: ReturnType<typeof vi.fn>;
    takePendingFocus: ReturnType<typeof vi.fn>;
    center: ReturnType<typeof signal>;
    pendingFocus: ReturnType<typeof signal>;
  };
  let toast: { show: ReturnType<typeof vi.fn> };

  function render() {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return fixture;
  }

  function t(key: Parameters<I18n['t']>[0]): string {
    return TestBed.inject(I18n).t(key);
  }

  function resultTitles(root: HTMLElement): string[] {
    return [...root.querySelectorAll('.add-results li[role=option] .add-title')].map((el) => el.textContent?.trim() ?? '');
  }

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    session$ = signal<CockpitSessionView | null>(session());
    action = vi.fn(async () => undefined);
    // The canvas child reads the whole view service, so the stub covers what it uses.
    boardView = {
      focusLater: vi.fn(),
      setCenter: vi.fn(),
      takePendingFocus: vi.fn(() => null),
      center: signal({ x: 0, y: 0 }),
      pendingFocus: signal<string | null>(null),
    };
    toast = { show: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: {
            session: session$,
            lastGroup: signal(null),
            connected: signal(true),
            action,
            layout: async () => undefined,
            undo: async () => undefined,
            upload: async () => '',
          },
        },
        { provide: BoardViewService, useValue: boardView },
        { provide: ToastService, useValue: toast },
      ],
    });
    TestBed.inject(DocumentsService).docs.set(DOCS);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('a kind shows only the documents of that kind', () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'doc', kind: 'enemy' }, { x: 1, y: 2 });
    fixture.detectChanges();
    expect(resultTitles(fixture.nativeElement)).toEqual(['Ember Worm', 'Ash Wolf']);
  });

  it('the query filters inside the kind', () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'doc', kind: 'enemy' }, { x: 1, y: 2 });
    board.setAddQuery({ target: { value: 'ash' } } as unknown as Event);
    fixture.detectChanges();
    expect(resultTitles(fixture.nativeElement)).toEqual(['Ash Wolf']);
  });

  it('a kind with no documents shows the empty-kind message and no options', () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'doc', kind: 'item' }, { x: 1, y: 2 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('li[role=option]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain(t('boardManual.noneOfKind'));
  });

  it('the dialog is labelled by the kind, and by "add a sheet" in the generic mode', () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'doc', kind: 'enemy' }, { x: 1, y: 2 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.add-doc').getAttribute('aria-label')).toBe(t('boardManual.addCreature'));

    board.startAddDoc({ x: 0, y: 0 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.add-doc').getAttribute('aria-label')).toBe(t('liveAgent.addSheet'));
  });

  it('choosing a document of the kind sends one module.show at the point and confirms', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'doc', kind: 'npc' }, { x: 10, y: 20 });
    await board.chooseDoc(DOCS[2]);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'module.show',
        module: expect.objectContaining({
          kind: 'plot',
          ref: { type: 'doc', path: 'Personaggi/Mira.md' },
          x: 10,
          y: 20,
        }),
      }),
    );
    expect(toast.show).toHaveBeenCalledWith(t('boardManual.added'));
  });

  describe('a document already on the board', () => {
    function withMiraOnBoard() {
      const s = session();
      const card = {
        id: 'c1',
        kind: 'plot',
        ref: { type: 'doc', path: 'Personaggi/Mira.md' },
        content: {},
        pinned: false,
        x: 0,
        y: 0,
      } as unknown as BoardModuleView;
      s.state.board.modules = [card];
      session$.set(s);
    }

    it('choosing it in the kind mode sends nothing, focuses the card and says it is already there', async () => {
      withMiraOnBoard();
      const fixture = render();
      const board = fixture.componentInstance;
      board.startAdd({ source: 'doc', kind: 'npc' }, { x: 10, y: 20 });
      await board.chooseDoc(DOCS[2]);
      expect(action).not.toHaveBeenCalled();
      expect(boardView.focusLater).toHaveBeenCalledWith('c1');
      expect(toast.show).toHaveBeenCalledWith(t('boardManual.already'));
    });

    it('choosing it in the generic mode behaves the same way', async () => {
      withMiraOnBoard();
      const fixture = render();
      const board = fixture.componentInstance;
      board.startAddDoc({ x: 10, y: 20 });
      await board.chooseDoc(DOCS[2]);
      expect(action).not.toHaveBeenCalled();
      expect(boardView.focusLater).toHaveBeenCalledWith('c1');
      expect(toast.show).toHaveBeenCalledWith(t('boardManual.already'));
    });
  });
});

describe('Board add dialog: toolbar kinds, music and archive', () => {
  let session$: ReturnType<typeof signal<CockpitSessionView | null>>;
  let action: ReturnType<typeof vi.fn>;
  let request: ReturnType<typeof vi.fn>;
  let tracks: ReturnType<typeof vi.fn>;
  let musicAdd: ReturnType<typeof vi.fn>;
  let boardView: {
    focusLater: ReturnType<typeof vi.fn>;
    setCenter: ReturnType<typeof vi.fn>;
    takePendingFocus: ReturnType<typeof vi.fn>;
    center: ReturnType<typeof signal>;
    pendingFocus: ReturnType<typeof signal>;
  };
  let toast: { show: ReturnType<typeof vi.fn> };

  function render() {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return fixture;
  }

  function t(key: Parameters<I18n['t']>[0]): string {
    return TestBed.inject(I18n).t(key);
  }

  function resultTitles(root: HTMLElement): string[] {
    return [...root.querySelectorAll('.add-results li[role=option] .add-title')].map((el) => el.textContent?.trim() ?? '');
  }

  function searchInput(root: HTMLElement): HTMLInputElement {
    return root.querySelector('.add-search input') as HTMLInputElement;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    session$ = signal<CockpitSessionView | null>(session());
    action = vi.fn(async () => undefined);
    request = vi.fn(async () => ({
      images: [{ path: 'img/harbor.png', title: 'Harbor', kind: 'map', area: 'Coast', audience: 'master' }],
    }));
    tracks = vi.fn(async () => ({
      enabled: true,
      tracks: [{ id: 't1', title: 'Storm', mood: 'tense', docTitle: 'Harbor' }],
    }));
    musicAdd = vi.fn(async () => undefined);
    boardView = {
      focusLater: vi.fn(),
      setCenter: vi.fn(),
      takePendingFocus: vi.fn(() => null),
      center: signal({ x: 0, y: 0 }),
      pendingFocus: signal<string | null>(null),
    };
    toast = { show: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: {
            session: session$,
            lastGroup: signal(null),
            connected: signal(true),
            action,
            request,
            layout: async () => undefined,
            undo: async () => undefined,
            upload: async () => '',
          },
        },
        { provide: MusicApiService, useValue: { tracks } },
        // The real player polls the music state on creation; these tests only search and add.
        { provide: MusicPlayerService, useValue: { current: signal(null), toggle: vi.fn(), playTrack: vi.fn() } },
        { provide: MusicBoardAdd, useValue: { add: musicAdd } },
        { provide: BoardViewService, useValue: boardView },
        { provide: ToastService, useValue: toast },
      ],
    });
    TestBed.inject(DocumentsService).docs.set(DOCS);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('a toolbar kind opens the document dialog of that kind at the point', () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAddKind({ kind: 'enemy', x: 1, y: 2 });
    fixture.detectChanges();
    expect(board.addMode()).toEqual({ source: 'doc', kind: 'enemy' });
    expect(resultTitles(fixture.nativeElement)).toEqual(['Ember Worm', 'Ash Wolf']);
  });

  it('music: searches at once with the empty query, again after typing (debounced), and choosing a track adds it and closes', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'music' }, { x: 5, y: 6 });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(tracks).toHaveBeenCalledWith('');

    board.setAddQuery({ target: { value: 'sto' } } as unknown as Event);
    await vi.advanceTimersByTimeAsync(250);
    fixture.detectChanges();
    expect(tracks).toHaveBeenCalledWith('sto');
    expect(resultTitles(fixture.nativeElement)).toEqual(['Storm']);

    await board.chooseResult(0);
    expect(musicAdd).toHaveBeenCalledWith({ id: 't1', title: 'Storm' });
    expect(board.addAt()).toBeNull();
  });

  it('archive: searches the images of the kind and choosing one sends one module.show at the point', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'archive', kind: 'map' }, { x: 7, y: 8 });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(request).toHaveBeenCalledWith('/api/cockpit/images?q=&kind=map');
    expect(resultTitles(fixture.nativeElement)).toEqual(['Harbor']);

    await board.chooseResult(0);
    expect(action).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'module.show',
        module: expect.objectContaining({
          kind: 'map',
          ref: { type: 'asset', path: 'img/harbor.png' },
          x: 7,
          y: 8,
        }),
      }),
    );
    expect(toast.show).toHaveBeenCalledWith(t('boardManual.added'));
  });

  it('archive duplicate: choosing an image already on the board sends nothing, focuses its card and says so', async () => {
    const s = session();
    s.state.board.modules = [
      {
        id: 'c9',
        kind: 'map',
        ref: { type: 'asset', path: 'img/harbor.png' },
        content: {},
        pinned: false,
        x: 0,
        y: 0,
      } as unknown as BoardModuleView,
    ];
    session$.set(s);
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'archive', kind: 'map' }, { x: 7, y: 8 });
    await vi.advanceTimersByTimeAsync(0);
    await board.chooseResult(0);
    expect(action).not.toHaveBeenCalled();
    expect(boardView.focusLater).toHaveBeenCalledWith('c9');
    expect(toast.show).toHaveBeenCalledWith(t('boardManual.already'));
  });

  it('image mode: the first row uploads from the computer; a picked file is uploaded at the dialog point', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    const upload = vi.spyOn(board, 'uploadImage').mockResolvedValue(undefined);
    board.startAdd({ source: 'archive', kind: 'image' }, { x: 3, y: 4 });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    const titles = resultTitles(fixture.nativeElement);
    expect(titles[0]).toBe(t('boardManual.uploadImage'));

    const input = fixture.nativeElement.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.accept).toBe('image/*');
    const clickSpy = vi.spyOn(input, 'click').mockImplementation(() => {});
    await board.chooseResult(0);
    expect(clickSpy).toHaveBeenCalled();

    const file = new File(['png'], 'map.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(upload).toHaveBeenCalledWith({ file, x: 3, y: 4 });
  });

  it('Enter chooses the highlighted row in music mode', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'music' }, { x: 5, y: 6 });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    searchInput(fixture.nativeElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(musicAdd).toHaveBeenCalledWith({ id: 't1', title: 'Storm' });
  });

  it('Enter chooses the highlighted row in archive mode', async () => {
    const fixture = render();
    const board = fixture.componentInstance;
    board.startAdd({ source: 'archive', kind: 'map' }, { x: 7, y: 8 });
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    searchInput(fixture.nativeElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.advanceTimersByTimeAsync(0);
    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'module.show', module: expect.objectContaining({ kind: 'map' }) }),
    );
  });
});
