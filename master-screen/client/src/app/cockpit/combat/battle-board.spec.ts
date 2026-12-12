import { ComponentFixture, TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BattleView } from '@shared/types';
import type { Combatant } from '@shared/cockpit-types';
import { BattleBoard, gridLinesOf } from './battle-board';
import { BattleApi } from './battle-api';

const MIRA: Combatant = { id: 'c-mira', name: 'Mira', kind: 'pc', initiative: 14, conditions: [] };
const KAEL: Combatant = { id: 'c-kael', name: 'Kael', kind: 'pc', initiative: 9, conditions: [] };

/** A 4 by 4 map in a 100 by 100 box: each cell is 25 pixels. */
const MAP: BattleView = {
  map: { ref: 'maps/hall.png', cols: 4, rows: 4 },
  positions: { 'c-mira': { x: 0, y: 0 } },
  revision: 1,
};

describe('gridLinesOf', () => {
  it('draws the inner lines only, in cell units', () => {
    expect(gridLinesOf({ cols: 3, rows: 2 })).toEqual({
      viewBox: '0 0 3 2',
      d: 'M1 0V2 M2 0V2 M0 1H3',
    });
  });

  it('draws nothing for a single cell', () => {
    expect(gridLinesOf({ cols: 1, rows: 1 }).d).toBe('');
  });
});

describe('BattleBoard selection and moves', () => {
  let fixture: ComponentFixture<BattleBoard>;
  let place: ReturnType<typeof vi.fn>;
  let selected: string[];

  /** jsdom has no pointer capture; the board only calls it, so a no-op stands in. */
  const proto = Element.prototype as unknown as { setPointerCapture?: () => void };
  proto.setPointerCapture ??= () => {};

  function mount(battle: BattleView | null, combatants: Combatant[]): void {
    fixture = TestBed.createComponent(BattleBoard);
    fixture.componentRef.setInput('battle', battle);
    fixture.componentRef.setInput('combatants', combatants);
    fixture.detectChanges();
    // The map frame has no layout in jsdom: give it the 100 by 100 box the cells are measured on.
    const frame = fixture.nativeElement.querySelector('.map') as HTMLElement;
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    fixture.detectChanges();
    fixture.componentInstance.select.subscribe((id: string) => selected.push(id));
  }

  function pointer(el: Element, type: string, x: number, y: number): void {
    el.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
  }

  function key(el: Element, k: string): void {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  }

  function placedChip(): Element {
    return fixture.nativeElement.querySelector('cockpit-combatant-chip.placed') as Element;
  }

  function trayChip(): Element {
    return fixture.nativeElement.querySelector('cockpit-combatant-chip.tray-chip') as Element;
  }

  beforeEach(() => {
    selected = [];
    place = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(TestBed.inject(BattleApi), 'place').mockImplementation(place as never);
  });

  it('a press and release on the same spot selects the token and does not place it', () => {
    mount(MAP, [MIRA]);
    const chip = placedChip();
    pointer(chip, 'pointerdown', 10, 10);
    pointer(chip, 'pointerup', 10, 10);
    expect(selected).toEqual(['c-mira']);
    expect(place).not.toHaveBeenCalled();
  });

  it('a drag to another cell places the token and does not select it', () => {
    mount(MAP, [MIRA]);
    const chip = placedChip();
    pointer(chip, 'pointerdown', 10, 10);
    pointer(chip, 'pointermove', 80, 80);
    pointer(chip, 'pointerup', 80, 80);
    expect(place).toHaveBeenCalledWith('c-mira', { x: 3, y: 3 });
    expect(selected).toEqual([]);
  });

  it('a tap on a tray chip, outside the map, selects it', () => {
    mount(MAP, [MIRA, KAEL]);
    const chip = trayChip();
    pointer(chip, 'pointerdown', 500, 500);
    pointer(chip, 'pointerup', 500, 500);
    expect(selected).toEqual(['c-kael']);
    expect(place).not.toHaveBeenCalled();
  });

  it('Enter on a token selects it and does not move it', () => {
    mount(MAP, [MIRA]);
    key(placedChip(), 'Enter');
    expect(selected).toEqual(['c-mira']);
    expect(place).not.toHaveBeenCalled();
  });

  it('Enter on a tray chip selects it', () => {
    mount(MAP, [MIRA, KAEL]);
    key(trayChip(), 'Enter');
    expect(selected).toEqual(['c-kael']);
  });

  it('an arrow key still moves the token one cell', () => {
    mount(MAP, [MIRA]);
    key(placedChip(), 'ArrowRight');
    expect(place).toHaveBeenCalledWith('c-mira', { x: 1, y: 0 });
    expect(selected).toEqual([]);
  });
});
