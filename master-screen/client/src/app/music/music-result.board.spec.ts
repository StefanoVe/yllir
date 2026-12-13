import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicTrack } from '@shared/types';
import { I18n } from '../i18n';
import { MusicBoardAdd } from './board-add';
import { MusicResult } from './music-result';
import { youtubeTrack } from './testing';

describe('MusicResult add to board', () => {
  let fixture: ComponentFixture<MusicResult>;
  let canAdd: ReturnType<typeof signal<boolean>>;
  let add: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    canAdd = signal(true);
    add = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: MusicBoardAdd, useValue: { canAdd: () => canAdd(), add } },
      ],
    });
  });

  afterEach(() => TestBed.resetTestingModule());

  function render(track: MusicTrack, variant: 'row' | 'card' = 'row'): void {
    fixture = TestBed.createComponent(MusicResult);
    fixture.componentRef.setInput('track', track);
    fixture.componentRef.setInput('variant', variant);
    fixture.detectChanges();
  }

  function addButton(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('.add-board');
  }

  for (const variant of ['row', 'card'] as const) {
    it(`shows the add button in the ${variant} variant with the i18n label`, () => {
      render(youtubeTrack('abc', { title: 'Vento' }), variant);
      const button = addButton();
      expect(button).not.toBeNull();
      expect(button?.getAttribute('aria-label')).toBe(TestBed.inject(I18n).t('boardManual.addTrack'));
    });

    it(`hides the add button in the ${variant} variant when music is off or there is no session`, () => {
      canAdd.set(false);
      render(youtubeTrack('abc'), variant);
      expect(addButton()).toBeNull();
    });

    it(`clicking the add button in the ${variant} variant adds the track and does not play it`, () => {
      const track = youtubeTrack('abc', { title: 'Vento' });
      render(track, variant);
      const activate = vi.spyOn(fixture.componentInstance.activate, 'emit');
      addButton()?.click();
      expect(add).toHaveBeenCalledWith(track);
      expect(activate).not.toHaveBeenCalled();
    });
  }
});
