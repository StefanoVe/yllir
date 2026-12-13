import { describe, expect, it } from 'vitest';
import { ADD_KINDS, addModeFor } from './add-kinds';
import { MODULE_KINDS } from './module-kinds';

describe('ADD_KINDS', () => {
  it('lists every kind except note exactly once', () => {
    const expected = ['enemy', 'npc', 'location', 'music', 'pc', 'item', 'lore', 'plot', 'map', 'battlemap', 'image'];
    const kinds = ADD_KINDS.map((entry) => entry.kind);
    for (const kind of expected) {
      expect(kinds.filter((k) => k === kind)).toHaveLength(1);
    }
    expect(kinds).not.toContain('note');
    expect(kinds).toHaveLength(expected.length);
  });

  it('shows exactly enemy, npc, location and music in the toolbar, in this order', () => {
    expect(ADD_KINDS.filter((entry) => entry.visible).map((entry) => entry.kind)).toEqual([
      'enemy',
      'npc',
      'location',
      'music',
    ]);
  });

  it('gives every entry an icon from MODULE_KINDS', () => {
    for (const entry of ADD_KINDS) {
      expect(MODULE_KINDS[entry.kind].icon).toBeDefined();
    }
  });

  it('maps each kind to its picker mode', () => {
    const enemy = ADD_KINDS.find((entry) => entry.kind === 'enemy')!;
    const music = ADD_KINDS.find((entry) => entry.kind === 'music')!;
    const map = ADD_KINDS.find((entry) => entry.kind === 'map')!;
    expect(addModeFor(enemy)).toEqual({ source: 'doc', kind: 'enemy' });
    expect(addModeFor(music)).toEqual({ source: 'music' });
    expect(addModeFor(map)).toEqual({ source: 'archive', kind: 'map' });
  });
});
