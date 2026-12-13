import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardModuleView, CockpitSessionView } from '@shared/cockpit-types';
import type { DocSummary } from '@shared/types';
import { CockpitService } from '../cockpit.service';
import { I18n } from '../../i18n';
import { Icon } from '../support/icon';
import { DocumentsService } from '../support/documents.service';
import { ViewerService } from '../support/viewer.service';
import { Board } from './board';

const STAMP = '2026-11-12T10:00:00Z';

function session(position: { location: string; moment: string; summary: string }): CockpitSessionView {
  return {
    id: 's1',
    title: 'Session one',
    createdAt: STAMP,
    updatedAt: STAMP,
    revision: 1,
    provider: 'claude',
    model: 'claude-sonnet-5-5',
    state: {
      position: { ...position },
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

describe('Board manual actions', () => {
  let session$: ReturnType<typeof signal<CockpitSessionView | null>>;
  let action: ReturnType<typeof vi.fn>;

  function render() {
    const fixture = TestBed.createComponent(Board);
    fixture.detectChanges();
    return fixture;
  }

  function t(key: Parameters<I18n['t']>[0]): string {
    return TestBed.inject(I18n).t(key);
  }

  function editButton(root: HTMLElement): HTMLButtonElement | null {
    return root.querySelector<HTMLButtonElement>(`button[aria-label="${t('boardManual.editScene')}"]`);
  }

  function field(root: HTMLElement, key: 'boardManual.scenePlace' | 'boardManual.sceneMoment' | 'boardManual.sceneSummary') {
    return root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${t(key)}"]`);
  }

  /** Types like a user: sets the value and fires the input event. */
  function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
    el.value = value;
    el.dispatchEvent(new Event('input'));
  }

  function buttonNamed(root: HTMLElement, key: 'boardManual.save' | 'boardManual.cancel') {
    return [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === t(key)) ?? null;
  }

  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    session$ = signal<CockpitSessionView | null>(
      session({ location: 'Old place', moment: 'Old moment', summary: 'Old summary' }),
    );
    action = vi.fn(async () => undefined);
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
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  describe('add sheet', () => {
    it('sends kind "plot" for a sheet whose folder is not an English name', async () => {
      const fixture = render();
      const board = fixture.componentInstance;
      const doc = { title: 'Mira', path: 'Personaggi/Mira.md' } as DocSummary;
      board.startAddDoc({ x: 10, y: 20 });
      await board.chooseDoc(doc);
      expect(action).toHaveBeenCalledTimes(1);
      const sent = action.mock.calls[0][0];
      expect(sent.type).toBe('module.show');
      expect(sent.module.kind).toBe('plot');
      expect(sent.module.ref).toEqual({ type: 'doc', path: 'Personaggi/Mira.md' });
      expect(sent.module.x).toBe(10);
      expect(sent.module.y).toBe(20);
    });

    it('shows the kind icon of each result, and the file icon when the kind is missing', () => {
      TestBed.inject(DocumentsService).docs.set([
        { title: 'Ember Worm', path: 'Creature/Ember Worm.md', kind: 'enemy' } as DocSummary,
        { title: 'Old note', path: 'Notes/Old note.md' } as DocSummary,
      ]);
      const fixture = render();
      const board = fixture.componentInstance;
      board.startAddDoc({ x: 0, y: 0 });
      fixture.detectChanges();
      const icons = fixture.debugElement
        .queryAll(By.css('.add-results ui-icon'))
        .map((el) => el.componentInstance as Icon);
      expect(icons.map((icon) => icon.name)).toEqual(['enemy', 'file']);
    });
  });

  describe('scene edit', () => {
    it('an empty scene still shows the edit button and the hint', () => {
      session$.set(session({ location: '', moment: '', summary: '' }));
      const fixture = render();
      expect(editButton(fixture.nativeElement)).not.toBeNull();
      expect(fixture.nativeElement.textContent).toContain(t('boardManual.sceneEmpty'));
    });

    it('an empty scene: edit opens the form and Save sends one position.set with the typed place', async () => {
      session$.set(session({ location: '', moment: '', summary: '' }));
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      type(field(fixture.nativeElement, 'boardManual.scenePlace')!, 'Harbour');
      buttonNamed(fixture.nativeElement, 'boardManual.save')!.click();
      await fixture.whenStable();
      expect(action).toHaveBeenCalledTimes(1);
      expect(action.mock.calls[0][0]).toEqual({
        type: 'position.set',
        patch: { location: 'Harbour', moment: '', summary: '' },
      });
    });

    it('opens inline fields prefilled with the current values', () => {
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      expect(field(fixture.nativeElement, 'boardManual.scenePlace')!.value).toBe('Old place');
      expect(field(fixture.nativeElement, 'boardManual.sceneMoment')!.value).toBe('Old moment');
      expect(field(fixture.nativeElement, 'boardManual.sceneSummary')!.value).toBe('Old summary');
    });

    it('Save sends one position.set action with the edited values and closes', async () => {
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      type(field(fixture.nativeElement, 'boardManual.scenePlace')!, 'Harbour');
      type(field(fixture.nativeElement, 'boardManual.sceneMoment')!, 'Dawn');
      type(field(fixture.nativeElement, 'boardManual.sceneSummary')!, 'The ship leaves');
      buttonNamed(fixture.nativeElement, 'boardManual.save')!.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(action).toHaveBeenCalledTimes(1);
      expect(action).toHaveBeenCalledWith({
        type: 'position.set',
        patch: { location: 'Harbour', moment: 'Dawn', summary: 'The ship leaves' },
      });
      expect(field(fixture.nativeElement, 'boardManual.scenePlace')).toBeNull();
    });

    it('Enter in the Place field saves', async () => {
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      type(field(fixture.nativeElement, 'boardManual.scenePlace')!, 'Harbour');
      field(fixture.nativeElement, 'boardManual.scenePlace')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      );
      await fixture.whenStable();
      expect(action).toHaveBeenCalledTimes(1);
      expect(action.mock.calls[0][0].patch.location).toBe('Harbour');
    });

    it('Cancel closes without sending', async () => {
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      type(field(fixture.nativeElement, 'boardManual.sceneMoment')!, 'Changed');
      buttonNamed(fixture.nativeElement, 'boardManual.cancel')!.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(action).not.toHaveBeenCalled();
      expect(field(fixture.nativeElement, 'boardManual.scenePlace')).toBeNull();
    });

    it('Escape closes without sending', async () => {
      const fixture = render();
      editButton(fixture.nativeElement)!.click();
      fixture.detectChanges();
      field(fixture.nativeElement, 'boardManual.scenePlace')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
      await fixture.whenStable();
      fixture.detectChanges();
      expect(action).not.toHaveBeenCalled();
      expect(field(fixture.nativeElement, 'boardManual.scenePlace')).toBeNull();
    });
  });

  describe('fullscreen of a card image', () => {
    function imageModule(master: boolean | undefined): BoardModuleView {
      return {
        id: 'm1',
        kind: 'image',
        ref: { type: 'image', path: 'mira.png' },
        content: { image: 'assets/mira.png', master },
      } as unknown as BoardModuleView;
    }

    it('passes master: true for a master-only card', () => {
      const fixture = render();
      const viewer = TestBed.inject(ViewerService);
      const spy = vi.spyOn(viewer, 'openImage').mockImplementation(() => undefined);
      fixture.componentInstance.openFullscreen(imageModule(true));
      expect(spy).toHaveBeenCalledWith('assets/mira.png', null, { fullscreen: true, master: true });
    });

    it('passes master: false for a normal card', () => {
      const fixture = render();
      const viewer = TestBed.inject(ViewerService);
      const spy = vi.spyOn(viewer, 'openImage').mockImplementation(() => undefined);
      fixture.componentInstance.openFullscreen(imageModule(undefined));
      expect(spy).toHaveBeenCalledWith('assets/mira.png', null, { fullscreen: true, master: false });
    });
  });
});
