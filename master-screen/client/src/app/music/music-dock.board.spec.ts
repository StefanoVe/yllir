import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MusicPlayback } from '@shared/types';
import { I18n } from '../i18n';
import { MusicBoardAdd } from './board-add';
import { MusicDock } from './music-dock';
import { INITIAL_PLAYBACK } from './music-player.service';
import { FakeMusicServer, settle, youtubeTrack } from './testing';

const PLAYING: MusicPlayback = { ...INITIAL_PLAYBACK, phase: 'playing', trackId: 'fog', position: 30, duration: 200, volume: 60 };

describe('MusicDock add to board', () => {
  let server: FakeMusicServer;
  let fixture: ComponentFixture<MusicDock>;
  let canAdd: ReturnType<typeof signal<boolean>>;
  let add: ReturnType<typeof vi.fn>;
  const fog = youtubeTrack('fog', { title: 'Fog on the water', docTitle: 'Port' });

  beforeEach(() => {
    server = new FakeMusicServer();
    server.tracks = [fog, youtubeTrack('bell', { title: 'Far bell', mood: 'sorrow' })];
    server.install();
    canAdd = signal(true);
    add = vi.fn(async () => undefined);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        ...server.providers(),
        { provide: MusicBoardAdd, useValue: { canAdd: () => canAdd(), add } },
      ],
    });
  });

  afterEach(() => {
    server.unstub();
    TestBed.resetTestingModule();
  });

  async function render(playback?: MusicPlayback): Promise<void> {
    if (playback) server.playback = playback;
    fixture = TestBed.createComponent(MusicDock);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  }

  function addButton(): HTMLButtonElement | null {
    return (fixture.nativeElement as HTMLElement).querySelector('.dock .add-board');
  }

  it('offers to add the playing track to the board', async () => {
    await render(PLAYING);
    const button = addButton();
    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-label')).toBe(TestBed.inject(I18n).t('boardManual.addTrack'));
    button?.click();
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ id: 'fog', title: 'Fog on the water' }));
  });

  it('shows no add button when nothing plays', async () => {
    await render();
    expect(addButton()).toBeNull();
  });

  it('shows no add button when the board cannot take a card', async () => {
    canAdd.set(false);
    await render(PLAYING);
    expect(addButton()).toBeNull();
  });
});
