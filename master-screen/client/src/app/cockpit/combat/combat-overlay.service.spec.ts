import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { CombatOverlayService } from './combat-overlay.service';
import { OverlayService } from '../support/overlay.service';
import type { FightCard } from './combat-model';

const CARD: FightCard = { cardId: 'c-ogre', name: 'Ogre', path: 'Enemies/Ogre.md', kind: 'enemy' };

function setup() {
  TestBed.configureTestingModule({});
  return { service: TestBed.inject(CombatOverlayService), overlay: TestBed.inject(OverlayService) };
}

describe('CombatOverlayService', () => {
  it('starts closed, and a first sync with an active fight (reload) stays closed', () => {
    const { service } = setup();
    expect(service.state()).toBe('closed');
    service.sync('s1', true);
    expect(service.state()).toBe('closed');
    expect(service.open()).toBe(false);
  });

  it('restore() opens the overlay and puts it on top of the stack', () => {
    const { service, overlay } = setup();
    service.restore();
    expect(service.state()).toBe('open');
    expect(service.open()).toBe(true);
    expect(overlay.top()).toBe('combat');
  });

  it('minimize() from open moves to minimized and takes the overlay off the stack', () => {
    const { service, overlay } = setup();
    service.restore();
    service.minimize();
    expect(service.state()).toBe('minimized');
    expect(service.open()).toBe(false);
    expect(overlay.top()).not.toBe('combat');
  });

  it('close() from open moves to closed and takes the overlay off the stack', () => {
    const { service, overlay } = setup();
    service.restore();
    service.close();
    expect(service.state()).toBe('closed');
    expect(service.open()).toBe(false);
    expect(overlay.top()).not.toBe('combat');
  });

  it('restore() from minimized opens the overlay again', () => {
    const { service } = setup();
    service.restore();
    service.minimize();
    service.restore();
    expect(service.state()).toBe('open');
    expect(service.open()).toBe(true);
  });

  it('openFor(card) opens the overlay and records the clicked card', () => {
    const { service } = setup();
    service.openFor(CARD);
    expect(service.open()).toBe(true);
    expect(service.clicked()).toEqual(CARD);
  });

  it('a fight that starts in the same session opens the overlay when it is closed', () => {
    const { service } = setup();
    service.sync('s1', false);
    service.sync('s1', true);
    expect(service.state()).toBe('open');
    expect(service.open()).toBe(true);
  });

  it('a fight that starts while minimized stays minimized', () => {
    const { service } = setup();
    service.sync('s1', false);
    service.restore();
    service.minimize();
    service.sync('s1', true);
    expect(service.state()).toBe('minimized');
    expect(service.open()).toBe(false);
  });

  it('a fight that ends closes the overlay from minimized', () => {
    const { service } = setup();
    service.sync('s1', false);
    service.sync('s1', true);
    service.minimize();
    service.sync('s1', false);
    expect(service.state()).toBe('closed');
  });

  it('a fight that ends closes the overlay from open', () => {
    const { service } = setup();
    service.sync('s1', false);
    service.sync('s1', true);
    expect(service.open()).toBe(true);
    service.sync('s1', false);
    expect(service.state()).toBe('closed');
    expect(service.open()).toBe(false);
  });

  it('switching session while open closes the overlay', () => {
    const { service, overlay } = setup();
    service.sync('s1', false);
    service.restore();
    service.sync('s2', false);
    expect(service.state()).toBe('closed');
    expect(overlay.top()).not.toBe('combat');
  });
});
