import { TestBed } from '@angular/core/testing';
import { signal, type WritableSignal } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectorPage, tileWidth, tilesFit, tokenLabel } from './projector-page';
import { gridLinesOf } from '../cockpit/combat/battle-board';
import { ProjectorService, type Projection, type ProjectedCombat, type ProjectedCombatant } from './projector.service';
import { StatusService } from '../core/status.service';

const FIGHT: ProjectedCombat = {
  round: 3,
  order: [
    { id: 'c-mira', name: 'Mira Vell', side: 'pc', initiative: 14, current: false, hp: 18, hpMax: 24, tempHp: 4 },
    { id: 'c-ogre', name: 'Ogre', side: 'enemy', initiative: 9, current: true, health: 'wounded', hp: 5, hpMax: 30 },
    { id: 'c-goblin', name: 'Goblin Scout', side: 'enemy', initiative: 7, current: false, health: 'down', defeated: true },
    { id: 'c-tor', name: 'Tor', side: 'ally', initiative: 5, current: false, hp: 9, hpMax: 12 },
  ],
  map: null,
  positions: {},
};

/** A row of n enemies, the one at `current` on turn. */
function enemies(n: number, current = 0): ProjectedCombatant[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `c-${i}`,
    name: `Creature ${i}`,
    side: 'enemy' as const,
    initiative: n - i,
    current: i === current,
    health: 'unhurt' as const,
  }));
}

/**
 * A stand-in for the browser's Image: decode() resolves at once, unless the test holds it, and then the test
 * releases or fails each held decode by its picture's address.
 */
class FakeImage {
  static holdDecode = false;
  static failDecode = false;
  static held: Array<{ src: string; resolve: () => void; reject: (error: Error) => void }> = [];
  src = '';
  complete = false;
  decode(): Promise<void> {
    if (FakeImage.failDecode) {
      this.complete = true;
      return Promise.reject(new Error('broken picture'));
    }
    if (!FakeImage.holdDecode) return Promise.resolve();
    return new Promise((resolve, reject) => FakeImage.held.push({ src: this.src, resolve, reject }));
  }
  addEventListener(): void {}
}

function releaseDecode(src: string): void {
  const index = FakeImage.held.findIndex((h) => h.src === src);
  if (index < 0) throw new Error(`no held decode for ${src}`);
  const [held] = FakeImage.held.splice(index, 1);
  held.resolve();
}

/** Lets pending promise callbacks of the preload run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The picture on screen: the layer that is shown (.on). */
function shownSrc(el: HTMLElement): string | null {
  return el.querySelector('.projection.on')?.getAttribute('src') ?? null;
}

/** The names of the real tiles (not the "+N" tile), in row order. */
function tileNames(el: HTMLElement): string[] {
  return [...el.querySelectorAll('.tile:not(.more) .name')].map((n) => n.textContent?.trim() ?? '');
}

function rowNamed(root: HTMLElement, name: string): HTMLElement {
  const tile = [...root.querySelectorAll<HTMLElement>('.tile:not(.more)')].find((li) => li.getAttribute('aria-label') === name);
  if (!tile) throw new Error(`no tile for ${name}`);
  return tile;
}

describe('ProjectorPage', () => {
  let projection: WritableSignal<Projection>;
  let listen: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    projection = signal<Projection>({ kind: 'blank' });
    listen = vi.fn();
    FakeImage.holdDecode = false;
    FakeImage.failDecode = false;
    FakeImage.held = [];
    vi.stubGlobal('Image', FakeImage);
    TestBed.configureTestingModule({
      providers: [
        { provide: ProjectorService, useValue: { current: projection, listen } },
        { provide: StatusService, useValue: { campaign: signal({ name: 'Yllir' }) } },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts listening to the projector stream when it is created', () => {
    render();
    expect(listen).toHaveBeenCalledTimes(1);
  });

  /** Creates the page; a window width may be set before the first render (jsdom reports 1024). */
  function mount(vw?: number): { fixture: ReturnType<typeof TestBed.createComponent<ProjectorPage>>; el: HTMLElement } {
    const fixture = TestBed.createComponent(ProjectorPage);
    if (vw !== undefined) fixture.componentInstance.vw.set(vw);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  function render(): HTMLElement {
    return mount().el;
  }

  it('shows the rest screen when no fight runs', () => {
    projection.set({ kind: 'combat', combat: null });
    const el = render();
    expect(el.querySelector('.fight')).toBeNull();
    expect(el.querySelector('.rest')?.textContent?.trim()).toBe('Yllir');
  });

  it('shows the round label and the tiles starting from the creature on turn, wrapping', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    expect(el.querySelector('.round')?.textContent?.trim()).toBe('Round 3');
    expect(tileNames(el)).toEqual(['Ogre', 'Goblin Scout', 'Tor', 'Mira Vell']);
  });

  it('gives each tile its full name as its accessible name, and no initiative number or hit-point numbers', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    const tiles = [...el.querySelectorAll<HTMLElement>('.tile:not(.more)')];
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(['Ogre', 'Goblin Scout', 'Tor', 'Mira Vell']);
    expect(el.querySelector('.init')).toBeNull();
    const text = el.querySelector('.order')?.textContent ?? '';
    expect(text).not.toMatch(/\d+\s*\/\s*\d+/);
    expect(text).not.toContain('temp');
    expect(text).not.toMatch(/Wounded|Bloodied|Down|Unhurt/);
  });

  it('marks only the tile on turn as current, with aria-current', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    const current = el.querySelectorAll('.tile.current');
    expect(current.length).toBe(1);
    expect(current[0]?.getAttribute('aria-label')).toBe('Ogre');
    expect(current[0]?.getAttribute('aria-current')).toBe('true');
    expect(rowNamed(el, 'Tor').getAttribute('aria-current')).toBeNull();
  });

  it('gives a tile with artwork the artwork URL, and a tile without it the initials', () => {
    projection.set({
      kind: 'combat',
      combat: {
        ...FIGHT,
        order: [
          { id: 'c-ogre', name: 'Ogre', side: 'enemy', initiative: 9, current: true, health: 'unhurt', image: '/api/file?path=art/ogre.png' },
          { id: 'c-mira', name: 'Mira Vell', side: 'pc', initiative: 14, current: false, hp: 18, hpMax: 24 },
        ],
      },
    });
    const el = render();
    const ogre = rowNamed(el, 'Ogre');
    expect(ogre.querySelector<HTMLElement>('.art')?.style.backgroundImage).toContain('/api/file?path=art/ogre.png');
    expect(ogre.querySelector('.initials')).toBeNull();
    const mira = rowNamed(el, 'Mira Vell');
    expect(mira.querySelector<HTMLElement>('.art')?.style.backgroundImage).toBe('');
    expect(mira.querySelector('.initials')?.textContent?.trim()).toBe('MV');
  });

  it('shows the full name on the tile, the ellipsis being a CSS matter', () => {
    projection.set({
      kind: 'combat',
      combat: {
        ...FIGHT,
        order: [{ id: 'c-long', name: 'Goblin Scout Captain of the Northern Road', side: 'enemy', initiative: 9, current: true, health: 'unhurt' }],
      },
    });
    const el = render();
    expect(el.querySelector('.name')?.textContent?.trim()).toBe('Goblin Scout Captain of the Northern Road');
  });

  it('gives the health segments by health band for enemies, and by hit points for PCs and allies', () => {
    const page = TestBed.createComponent(ProjectorPage).componentInstance;
    const enemy = (health?: 'unhurt' | 'wounded' | 'bloodied' | 'down'): ProjectedCombatant => ({
      id: 'e',
      name: 'Enemy',
      side: 'enemy',
      initiative: 1,
      current: false,
      health,
    });
    expect(page.healthSegments(enemy('bloodied'))).toBe(4);
    expect(page.healthLow(enemy('bloodied'))).toBe(true);
    expect(page.healthSegments(enemy('unhurt'))).toBe(10);
    expect(page.healthSegments(enemy('wounded'))).toBe(7);
    expect(page.healthLow(enemy('wounded'))).toBe(false);
    expect(page.healthSegments(enemy('down'))).toBe(0);
    expect(page.healthSegments(enemy())).toBeNull();

    const pc = (hp: number, hpMax: number): ProjectedCombatant => ({ id: 'p', name: 'Mira', side: 'pc', initiative: 1, current: false, hp, hpMax });
    expect(page.healthSegments(pc(10, 20))).toBe(5);
    expect(page.healthLow(pc(10, 20))).toBe(false);
    expect(page.healthSegments(pc(6, 20))).toBe(3);
    expect(page.healthLow(pc(6, 20))).toBe(true);
    expect(page.healthSegments(pc(30, 20))).toBe(10);
    expect(page.healthSegments({ id: 'u', name: 'Unknown', side: 'pc', initiative: 1, current: false })).toBeNull();
  });

  it('renders the health bar as ten segments with the lit ones marked on, and the low state', () => {
    projection.set({
      kind: 'combat',
      combat: {
        round: 1,
        map: null,
        positions: {},
        order: [
          { id: 'a', name: 'Bloody Orc', side: 'enemy', initiative: 9, current: true, health: 'bloodied' },
          { id: 'b', name: 'Mira Vell', side: 'pc', initiative: 8, current: false, hp: 6, hpMax: 20 },
        ],
      },
    });
    const el = render();
    const orc = rowNamed(el, 'Bloody Orc').querySelector('.health');
    expect(orc?.querySelectorAll('.seg').length).toBe(10);
    expect(orc?.querySelectorAll('.seg.on').length).toBe(4);
    expect(orc?.classList.contains('low')).toBe(true);
    const mira = rowNamed(el, 'Mira Vell').querySelector('.health');
    expect(mira?.querySelectorAll('.seg.on').length).toBe(3);
    expect(mira?.classList.contains('low')).toBe(true);
  });

  it('marks the current tile in the name bar and the enemy with the diamond mark', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    const ogre = rowNamed(el, 'Ogre');
    expect(ogre.classList.contains('current')).toBe(true);
    expect(ogre.getAttribute('aria-current')).toBe('true');
    expect(ogre.querySelector('.mark')?.getAttribute('data-side')).toBe('enemy');
    expect(rowNamed(el, 'Mira Vell').querySelector('.mark')?.getAttribute('data-side')).toBe('pc');
  });

  it('shows the enemy health bar by health band, and PC and ally bars by hit points', () => {
    projection.set({
      kind: 'combat',
      combat: {
        round: 1,
        map: null,
        positions: {},
        order: [
          { id: 'a', name: 'Bloody Orc', side: 'enemy', initiative: 9, current: true, health: 'bloodied' },
          { id: 'b', name: 'Mira Vell', side: 'pc', initiative: 8, current: false, hp: 10, hpMax: 20 },
          { id: 'c', name: 'Tor', side: 'ally', initiative: 7, current: false, hp: 30, hpMax: 20 },
          { id: 'd', name: 'Unknown Thing', side: 'enemy', initiative: 6, current: false },
          { id: 'e', name: 'Wounded Imp', side: 'enemy', initiative: 5, current: false, health: 'wounded' },
        ],
      },
    });
    const el = render();
    const lit = (name: string): number | undefined => rowNamed(el, name).querySelector('.health')?.querySelectorAll('.seg.on').length;
    expect(lit('Bloody Orc')).toBe(4);
    expect(lit('Mira Vell')).toBe(5);
    // Hit points above the maximum are clamped to a full bar.
    expect(lit('Tor')).toBe(10);
    expect(rowNamed(el, 'Unknown Thing').querySelector('.health')).toBeNull();
    expect(lit('Wounded Imp')).toBe(7);
  });

  it('shows an empty enemy bar when the enemy is down, and dims and greys defeated tiles', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    expect(rowNamed(el, 'Goblin Scout').querySelector('.health')?.querySelectorAll('.seg').length).toBe(10);
    expect(rowNamed(el, 'Goblin Scout').querySelectorAll('.seg.on').length).toBe(0);
    const goblin = rowNamed(el, 'Goblin Scout');
    expect(goblin.classList.contains('defeated')).toBe(true);
    expect(rowNamed(el, 'Tor').classList.contains('defeated')).toBe(false);
  });

  it('shows the same tiles with and without a map', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const withoutMap = render();
    const namesWithoutMap = tileNames(withoutMap);
    expect(withoutMap.querySelector('.map-area')).toBeNull();

    projection.set({ kind: 'combat', combat: { ...FIGHT, map: { src: '/maps/tavern.png', cols: 10, rows: 8 }, positions: {} } });
    const withMap = mount().el;
    expect(withMap.querySelector('.map-area')).not.toBeNull();
    expect(tileNames(withMap)).toEqual(namesWithoutMap);
  });

  it('shows at most as many tiles as fit the row, with a "+N" tile for the rest', () => {
    const order = enemies(15, 0);
    projection.set({ kind: 'combat', combat: { ...FIGHT, order, map: null, positions: {} } });
    const { fixture, el } = mount(1920);
    const fit = tilesFit(1920);
    const shown = fit - 1;
    expect(tileNames(el).length).toBe(shown);
    expect(fixture.componentInstance.hiddenCount()).toBe(15 - shown);
    expect(el.querySelector('.tile.more')?.textContent).toContain(`+${15 - shown} more`);
  });

  it('lets all tiles show without a "+N" tile when they fit', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const el = render();
    expect(el.querySelector('.tile.more')).toBeNull();
  });

  it('sizes the tiles by the window width', () => {
    expect(tileWidth(1920)).toBeCloseTo(0.05 * 1920);
    expect(tileWidth(600)).toBe(64);
    expect(tileWidth(4000)).toBe(110);
    expect(tilesFit(1920)).toBeGreaterThanOrEqual(1);
  });

  it('says the fight has not started, not Round 0, when the round is 0', () => {
    projection.set({ kind: 'combat', combat: { ...FIGHT, round: 0 } });
    const el = render();
    const label = el.querySelector('.round')?.textContent?.trim();
    expect(label).toBe('Not started yet');
    expect(label).not.toContain('Round 0');
  });

  it('shows the tiles from the creature on turn in a window of the row, wrapping, with the rest counted', () => {
    const order = enemies(12, 10);
    projection.set({ kind: 'combat', combat: { ...FIGHT, order, map: { src: '/maps/a.png', cols: 10, rows: 10 }, positions: {} } });
    const { fixture, el } = mount();
    const page = fixture.componentInstance;
    const shown = tilesFit(page.vw()) - 1;
    const expected = Array.from({ length: shown }, (_, k) => `Creature ${(10 + k) % 12}`);
    expect(tileNames(el)).toEqual(expected);
    expect(page.visibleOrder().map((c) => c.id)).toEqual(expected.map((_, k) => `c-${(10 + k) % 12}`));
    expect(page.hiddenCount()).toBe(12 - shown);
  });

  it('shows all combatants of a short order, starting from the creature on turn, and nothing hidden', () => {
    const order = enemies(5, 3);
    projection.set({ kind: 'combat', combat: { ...FIGHT, order, map: { src: '/maps/a.png', cols: 10, rows: 10 }, positions: {} } });
    const { fixture, el } = mount();
    expect(tileNames(el)).toEqual(['Creature 3', 'Creature 4', 'Creature 0', 'Creature 1', 'Creature 2']);
    expect(fixture.componentInstance.hiddenCount()).toBe(0);
  });

  it('shows the whole order without a map, and hides nothing', () => {
    projection.set({ kind: 'combat', combat: FIGHT });
    const { fixture } = mount();
    const page = fixture.componentInstance;
    expect(page.visibleOrder().map((c) => c.id)).toEqual(['c-ogre', 'c-goblin', 'c-tor', 'c-mira']);
    expect(page.hiddenCount()).toBe(0);
  });

  it('aligns the map frame to the top only when the band below it fits the tiles', () => {
    projection.set({ kind: 'combat', combat: { ...FIGHT, map: { src: '/maps/wide.png', cols: 40, rows: 10 }, positions: {} } });
    const { fixture, el } = mount();
    const page = fixture.componentInstance;
    page.vw.set(1920);
    page.vh.set(1080);
    fixture.detectChanges();
    expect(page.ratio()).toBe(4);
    expect(page.alignTop()).toBe(true);
    expect(el.querySelector('.map-area')?.classList.contains('align-top')).toBe(true);

    projection.set({ kind: 'combat', combat: { ...FIGHT, map: { src: '/maps/16x9.png', cols: 16, rows: 9 }, positions: {} } });
    fixture.detectChanges();
    expect(page.ratio()).toBeCloseTo(16 / 9);
    expect(page.alignTop()).toBe(false);
    expect(el.querySelector('.map-area')?.classList.contains('align-top')).toBe(false);
  });

  it('draws the grid lines over the map when the map has cols and rows', () => {
    projection.set({
      kind: 'combat',
      combat: { ...FIGHT, map: { src: '/maps/tavern.png', cols: 30, rows: 16 }, positions: {} },
    });
    const el = render();
    const grids = el.querySelectorAll('svg.grid');
    expect(grids.length).toBe(1);
    const paths = grids[0].querySelectorAll('path');
    expect(paths.length).toBe(1);
    expect(paths[0].getAttribute('d')).toBe(gridLinesOf({ cols: 30, rows: 16 }).d);
  });

  it('draws no grid when the map has no cols and rows', () => {
    projection.set({
      kind: 'combat',
      combat: { ...FIGHT, map: { src: '/maps/tavern.png' }, positions: {} },
    });
    const el = render();
    expect(el.querySelector('.map-area')).not.toBeNull();
    expect(el.querySelector('svg.grid')).toBeNull();
  });

  it('draws no grid without a map', () => {
    projection.set({ kind: 'combat', combat: { ...FIGHT, map: null } });
    const el = render();
    expect(el.querySelector('svg.grid')).toBeNull();
  });

  it('places tokens on the grid cell centre and labels them with the initials', () => {
    projection.set({
      kind: 'combat',
      combat: {
        ...FIGHT,
        map: { src: '/maps/tavern.png', cols: 10, rows: 8 },
        positions: { 'c-ogre': { x: 0, y: 0 }, 'c-mira': { x: 9, y: 7 }, 'c-missing': { x: 1, y: 1 } },
      },
    });
    const el = render();
    expect(el.querySelector('.map-area')).not.toBeNull();
    const tokens = [...el.querySelectorAll<HTMLElement>('.token')];
    expect(tokens.length).toBe(2);
    const ogre = tokens.find((t) => t.getAttribute('aria-label') === 'Ogre');
    expect(ogre?.textContent?.trim()).toBe('O');
    expect(ogre?.style.left).toBe('5%');
    expect(ogre?.style.top).toBe('6.25%');
    expect(ogre?.classList.contains('current')).toBe(true);
    const mira = tokens.find((t) => t.getAttribute('aria-label') === 'Mira Vell');
    expect(mira?.textContent?.trim()).toBe('MV');
    expect(mira?.style.left).toBe('95%');
    expect(mira?.style.top).toBe('93.75%');
  });

  it('keeps the old image on screen until the new one has loaded, then switches', async () => {
    projection.set({ kind: 'image', src: '/a.png' });
    const fixture = TestBed.createComponent(ProjectorPage);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();
    fixture.detectChanges();
    expect(shownSrc(el)).toBe('/a.png');

    FakeImage.holdDecode = true;
    projection.set({ kind: 'image', src: '/b.png' });
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();
    fixture.detectChanges();
    expect(FakeImage.held.map((h) => h.src)).toEqual(['/b.png']);
    expect(shownSrc(el)).toBe('/a.png');

    releaseDecode('/b.png');
    await settle();
    fixture.detectChanges();
    expect(shownSrc(el)).toBe('/b.png');
    expect(el.querySelectorAll('.projection.on')).toHaveLength(1);
  });

  it('drops a load that a newer request has overtaken', async () => {
    const fixture = TestBed.createComponent(ProjectorPage);
    const el = fixture.nativeElement as HTMLElement;
    FakeImage.holdDecode = true;
    projection.set({ kind: 'image', src: '/b.png' });
    fixture.detectChanges();
    TestBed.flushEffects();
    projection.set({ kind: 'image', src: '/c.png' });
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();

    releaseDecode('/b.png');
    await settle();
    fixture.detectChanges();
    expect(shownSrc(el)).toBeNull();

    releaseDecode('/c.png');
    await settle();
    fixture.detectChanges();
    expect(shownSrc(el)).toBe('/c.png');
  });

  it('still switches when the new picture fails to decode, and never throws', async () => {
    FakeImage.failDecode = true;
    projection.set({ kind: 'image', src: '/broken.png' });
    const fixture = TestBed.createComponent(ProjectorPage);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();
    fixture.detectChanges();
    expect(shownSrc(el)).toBe('/broken.png');
  });

  it('clears the picture when the projection becomes something else', async () => {
    projection.set({ kind: 'image', src: '/a.png' });
    const fixture = TestBed.createComponent(ProjectorPage);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();
    fixture.detectChanges();

    projection.set({ kind: 'combat', combat: null });
    fixture.detectChanges();
    TestBed.flushEffects();
    await settle();
    fixture.detectChanges();
    expect(el.querySelector('.projection')).toBeNull();
    expect(el.querySelector('.rest')).not.toBeNull();
  });

  it('labels tokens with the first letters of the first two words', () => {
    expect(tokenLabel('Goblin Scout Captain')).toBe('GS');
    expect(tokenLabel('Ogre')).toBe('O');
    expect(tokenLabel('  ')).toBe('?');
  });
});
