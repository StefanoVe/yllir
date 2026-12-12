import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Combat, CockpitSessionView } from '@shared/cockpit-types';
import { CockpitService } from '../cockpit.service';
import { CombatDock } from './combat-dock';
import { CombatOverlayService, type CombatDisplay } from './combat-overlay.service';

const COMBAT: Combat = {
  title: 'Combat: Ogre',
  round: 3,
  activeId: 'c-ogre',
  notes: '',
  notices: [],
  participants: [
    { id: 'c-mira', name: 'Mira', kind: 'pc', initiative: 14, conditions: [] },
    { id: 'c-ogre', name: 'Ogre', kind: 'enemy', initiative: 9, hp: 20, maxHp: 30, conditions: [] },
  ],
} as Combat;

describe('CombatDock', () => {
  let session: ReturnType<typeof signal<CockpitSessionView | null>>;
  let overlay: CombatOverlayService;

  function withFight(state: CombatDisplay): void {
    overlay.state.set(state);
  }

  function fight(combat: Combat | null): CockpitSessionView {
    return { id: 's1', state: { combat } } as unknown as CockpitSessionView;
  }

  function render() {
    const fixture = TestBed.createComponent(CombatDock);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    session = signal<CockpitSessionView | null>(null);
    TestBed.configureTestingModule({
      providers: [{ provide: CockpitService, useValue: { session } }],
    });
    overlay = TestBed.inject(CombatOverlayService);
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('is not rendered when the overlay is open or closed, even with a fight', () => {
    session.set(fight(COMBAT));
    for (const state of ['open', 'closed'] as CombatDisplay[]) {
      withFight(state);
      const fixture = render();
      expect(fixture.nativeElement.querySelector('button.dock')).toBeNull();
      fixture.destroy();
    }
  });

  it('is not rendered when minimized but no fight is running', () => {
    session.set(fight(null));
    withFight('minimized');
    const fixture = render();
    expect(fixture.nativeElement.querySelector('button.dock')).toBeNull();
  });

  it('is rendered when minimized with a fight, showing the round and the creature on turn', () => {
    session.set(fight(COMBAT));
    withFight('minimized');
    const fixture = render();
    const button: HTMLButtonElement | null = fixture.nativeElement.querySelector('button.dock');
    expect(button).not.toBeNull();
    expect(button!.textContent).toContain('3');
    expect(button!.textContent).toContain('Ogre');
  });

  it('shows only "Not started yet" when the fight has not started: no round number, no name, no separator', () => {
    session.set(fight({ ...COMBAT, round: 0, activeId: null }));
    withFight('minimized');
    const fixture = render();
    const label = fixture.nativeElement.querySelector('button.dock')?.textContent?.trim();
    expect(label).toContain('Not started yet');
    expect(label).not.toContain('Round 0');
    expect(label).not.toContain('·');
    expect(label).toBe('Not started yet');
  });

  it('restores the overlay when clicked', () => {
    session.set(fight(COMBAT));
    withFight('minimized');
    const fixture = render();
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button.dock');
    button.click();
    fixture.detectChanges();
    expect(overlay.state()).toBe('open');
    expect(fixture.nativeElement.querySelector('button.dock')).toBeNull();
  });
});
