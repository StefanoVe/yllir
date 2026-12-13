import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardViewService } from '../cockpit/board-view.service';
import { CockpitService } from '../cockpit/cockpit.service';
import { StatusService } from '../core/status.service';
import { ToastService } from '../core/toast.service';
import { I18n } from '../i18n';
import { MusicBoardAdd } from './board-add';

describe('MusicBoardAdd', () => {
  let service: MusicBoardAdd;
  let action: ReturnType<typeof vi.fn>;
  let request: ReturnType<typeof vi.fn>;
  let toastShow: ReturnType<typeof vi.fn>;
  let focusLater: ReturnType<typeof vi.fn>;
  let session: ReturnType<typeof signal<unknown>>;
  let musicOn: ReturnType<typeof signal<boolean>>;
  let lastId: ReturnType<typeof signal<string | null>>;
  let i18n: I18n;

  function boardWith(modules: unknown[], id = 's1') {
    return { id, state: { board: { modules, frames: [], links: [] } } };
  }

  beforeEach(() => {
    action = vi.fn(async () => undefined);
    // GET of a session that is not attached returns its board; POST returns nothing.
    request = vi.fn(async (_path: string, init?: RequestInit) =>
      init?.method === 'POST' ? undefined : boardWith([], 's-last'),
    );
    toastShow = vi.fn();
    focusLater = vi.fn();
    session = signal<unknown>(boardWith([]));
    musicOn = signal(true);
    lastId = signal<string | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CockpitService,
          useValue: { session, action, request, lastSessionId: () => lastId() },
        },
        { provide: StatusService, useValue: { modules: () => ({ music: musicOn() }) } },
        { provide: BoardViewService, useValue: { center: signal({ x: 120, y: -40 }), focusLater } },
        { provide: ToastService, useValue: { show: toastShow } },
      ],
    });
    service = TestBed.inject(MusicBoardAdd);
    i18n = TestBed.inject(I18n);
  });

  afterEach(() => TestBed.resetTestingModule());

  it('can add only with music on and a session (attached or remembered)', () => {
    expect(service.canAdd()).toBe(true);
    musicOn.set(false);
    expect(service.canAdd()).toBe(false);
    musicOn.set(true);
    session.set(null);
    expect(service.canAdd()).toBe(false);
    lastId.set('s-last');
    expect(service.canAdd()).toBe(true);
  });

  it('sends module.show with the track ref at the board centre and toasts added', async () => {
    await service.add({ id: 'abc', title: 'Vento' });
    expect(action).toHaveBeenCalledTimes(1);
    const sent = action.mock.calls[0][0];
    expect(sent).toEqual({
      type: 'module.show',
      module: {
        kind: 'music',
        ref: { type: 'track', trackId: 'abc', title: 'Vento' },
        reason: i18n.t('boardManual.addToBoard'),
        x: 120,
        y: -40,
      },
    });
    expect(request).not.toHaveBeenCalled();
    expect(toastShow).toHaveBeenCalledWith(i18n.t('boardManual.added'));
    expect(focusLater).not.toHaveBeenCalled();
  });

  it('with no attached session fetches the remembered one and posts one module.show to it', async () => {
    session.set(null);
    lastId.set('s-last');
    await service.add({ id: 'abc', title: 'Vento' });
    expect(action).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledWith('/api/cockpit/sessions/s-last');
    expect(request).toHaveBeenCalledTimes(2);
    const [path, init] = request.mock.calls[1];
    expect(path).toBe('/api/cockpit/sessions/s-last/actions');
    expect(init).toEqual({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        actions: [
          {
            type: 'module.show',
            module: {
              kind: 'music',
              ref: { type: 'track', trackId: 'abc', title: 'Vento' },
              reason: i18n.t('boardManual.addToBoard'),
              x: 120,
              y: -40,
            },
          },
        ],
      }),
    });
    expect(toastShow).toHaveBeenCalledWith(i18n.t('boardManual.added'));
  });

  it('with no attached session and a session that is gone (fetch fails) toasts nothing', async () => {
    session.set(null);
    lastId.set('s-gone');
    request.mockImplementation(async () => {
      throw new Error('not found');
    });
    await service.add({ id: 'abc', title: 'Vento' });
    expect(action).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('a track already on the remembered board sends nothing, focuses its card and toasts already', async () => {
    session.set(null);
    lastId.set('s-last');
    request.mockImplementation(async (_path: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? undefined
        : boardWith([{ id: 'card-7', kind: 'music', ref: { type: 'track', trackId: 'abc' } }], 's-last'),
    );
    await service.add({ id: 'abc', title: 'Vento' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(focusLater).toHaveBeenCalledWith('card-7');
    expect(toastShow).toHaveBeenCalledWith(i18n.t('boardManual.already'));
  });

  it('a failed post gives no added toast', async () => {
    session.set(null);
    lastId.set('s-last');
    request.mockImplementation(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') throw new Error('refused');
      return boardWith([], 's-last');
    });
    await expect(service.add({ id: 'abc', title: 'Vento' })).rejects.toThrow('refused');
    expect(toastShow).not.toHaveBeenCalled();
  });

  it('a track already on the board sends nothing, focuses its card and toasts already', async () => {
    session.set(boardWith([
      { id: 'card-9', kind: 'music', ref: { type: 'track', trackId: 'abc' } },
    ]));
    await service.add({ id: 'abc', title: 'Vento' });
    expect(action).not.toHaveBeenCalled();
    expect(focusLater).toHaveBeenCalledWith('card-9');
    expect(toastShow).toHaveBeenCalledWith(i18n.t('boardManual.already'));
  });

  it('a card of another track or another kind does not count as a duplicate', async () => {
    session.set(boardWith([
      { id: 'c1', kind: 'music', ref: { type: 'track', trackId: 'other' } },
      { id: 'c2', kind: 'note', ref: { type: 'note', text: 'abc' } },
    ]));
    await service.add({ id: 'abc', title: 'Vento' });
    expect(action).toHaveBeenCalledTimes(1);
  });
});
