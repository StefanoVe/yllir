import { describe, expect, it } from 'vitest';
import type { BoardModuleView, Combatant } from '@shared/cockpit-types';
import type { ActionCard, CardAction } from '@shared/types';
import {
  buildCombatStart,
  byInitiative,
  cardGroups,
  cellAt,
  conditionSummary,
  fightCards,
  groupActions,
  hpPercent,
  initials,
  noticeText,
  parseInitiative,
  percentAt,
  statsKey,
  stepCell,
  turnChoices,
} from './combat-model';
import type { Combat } from '@shared/cockpit-types';
import { DICTIONARIES, lookup, type TranslationKey, type TranslationParams } from '../../i18n';

describe('turnChoices', () => {
  const fight = (actors?: string[]): Combat => ({
    title: 'Combat',
    round: 0,
    activeId: null,
    notes: '',
    notices: [],
    participants: [
      { id: 'a', name: 'Anna', kind: 'pc', initiative: 9, conditions: [] },
      { id: 'b', name: 'Brann', kind: 'enemy', initiative: 18, conditions: [] },
      { id: 'c', name: 'Cora', kind: 'ally', initiative: 12, conditions: [] },
    ],
    ...(actors === undefined ? {} : { actors }),
  });

  /** The same fight before anyone has rolled initiative. */
  const unrolled = (combat: Combat): Combat => ({
    ...combat,
    participants: combat.participants.map((p) => ({ ...p, initiative: null })),
  });

  it('offers no choice under the initiative order, whatever the actors say', () => {
    expect(turnChoices('initiative', fight(['a', 'c']))).toEqual([]);
  });

  it('offers the actors of the alternating-sides model when nobody has an initiative, in participant order', () => {
    // With no initiative to sort by, ties keep their order: Anna before Cora, whatever the actors list says.
    expect(turnChoices('alternating-sides', unrolled(fight(['c', 'a']))).map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('offers no choice once one participant has an initiative, because initiative already orders the fight', () => {
    const combat = unrolled(fight(['a', 'c']));
    combat.participants = combat.participants.map((p, i) => ({ ...p, initiative: i === 0 ? 7 : null }));
    expect(turnChoices('alternating-sides', combat)).toEqual([]);
  });

  it('offers nothing when there are no actors, or an empty list', () => {
    expect(turnChoices('alternating-sides', unrolled(fight()))).toEqual([]);
    expect(turnChoices('alternating-sides', unrolled(fight([])))).toEqual([]);
  });

  it('ignores actor ids that are not participants', () => {
    expect(turnChoices('alternating-sides', unrolled(fight(['ghost', 'b', 'zed']))).map((p) => p.id)).toEqual(['b']);
  });

  it('offers nothing without a combat', () => {
    expect(turnChoices('alternating-sides', null)).toEqual([]);
  });
});

describe('combat model', () => {
  it('reads an empty initiative as not rolled and accepts a decimal comma', () => {
    expect(parseInitiative('')).toBeNull();
    expect(parseInitiative('  ')).toBeNull();
    expect(parseInitiative('14')).toBe(14);
    expect(parseInitiative('-1')).toBe(-1);
    expect(parseInitiative('12,7')).toBe(12);
    expect(parseInitiative('abc')).toBeNull();
  });

  it('builds the combat.start payload: players as pc, then the ticked creatures on their side', () => {
    const action = buildCombatStart(
      'Combat: Kaelen',
      [
        { name: 'Mira', path: 'Players/Mira.md', initiative: '14' },
        { name: 'Tor', path: '', initiative: '' },
      ],
      [
        { cardId: 'k', name: 'Kaelen', path: 'NPCs/Kaelen.md', checked: true, side: 'enemy', initiative: '12' },
        { cardId: 'o', name: 'Ogre', path: 'Enemies/Ogre.md', checked: false, side: 'enemy', initiative: '9' },
        { cardId: 'b', name: 'Brann', path: 'NPCs/Brann.md', checked: true, side: 'ally', initiative: '' },
      ],
    );
    expect(action).toEqual({
      type: 'combat.start',
      title: 'Combat: Kaelen',
      participants: [
        { name: 'Mira', kind: 'pc', initiative: 14, conditions: [], source: { path: 'Players/Mira.md' } },
        { name: 'Tor', kind: 'pc', initiative: null, conditions: [] },
        { name: 'Kaelen', kind: 'enemy', initiative: 12, conditions: [], source: { path: 'NPCs/Kaelen.md' } },
        { name: 'Brann', kind: 'ally', initiative: null, conditions: [], source: { path: 'NPCs/Brann.md' } },
      ],
    });
  });

  it('orders by initiative, highest first, not rolled last, ties keep their order', () => {
    const order = byInitiative([
      { name: 'a', initiative: null },
      { name: 'b', initiative: 10 },
      { name: 'c', initiative: 18 },
      { name: 'd', initiative: null },
      { name: 'e', initiative: 10 },
    ]).map((item) => item.name);
    expect(order).toEqual(['c', 'b', 'e', 'a', 'd']);
  });

  it('takes the first letters of the first two words as initials', () => {
    expect(initials('Kaelen')).toBe('KA');
    expect(initials('lord  vex the old')).toBe('LV');
    expect(initials('')).toBe('?');
  });

  it('maps points to cells with a grid and to fractions without one', () => {
    expect(cellAt(0.25, 0.25, { cols: 10, rows: 8 })).toEqual({ x: 2, y: 2 });
    expect(cellAt(1, 1, { cols: 10, rows: 8 })).toEqual({ x: 9, y: 7 });
    expect(cellAt(0.5123, 1.4, null)).toEqual({ x: 0.512, y: 1 });
  });

  it('centres a chip in its cell, or places it at the fraction without a grid', () => {
    expect(percentAt({ x: 0, y: 0 }, { cols: 4, rows: 4 })).toEqual({ left: 12.5, top: 12.5 });
    expect(percentAt({ x: 0.25, y: 0.5 }, null)).toEqual({ left: 25, top: 50 });
  });

  it('moves one cell with the arrow keys and stays inside the grid; does nothing without a grid', () => {
    const grid = { cols: 3, rows: 3 };
    expect(stepCell({ x: 1, y: 1 }, 'ArrowRight', grid)).toEqual({ x: 2, y: 1 });
    expect(stepCell({ x: 2, y: 0 }, 'ArrowRight', grid)).toEqual({ x: 2, y: 0 });
    expect(stepCell({ x: 0, y: 0 }, 'ArrowUp', grid)).toEqual({ x: 0, y: 0 });
    expect(stepCell({ x: 0, y: 0 }, 'a', grid)).toBeNull();
    expect(stepCell({ x: 0, y: 0 }, 'ArrowDown', null)).toBeNull();
  });

  it('gives the hit point percentage only when the maximum is known', () => {
    expect(hpPercent(15, 30)).toBe(50);
    expect(hpPercent(40, 30)).toBe(100);
    expect(hpPercent(undefined, 30)).toBeNull();
    expect(hpPercent(10, undefined)).toBeNull();
  });

  it('lists only character and creature cards that have a sheet', () => {
    const modules = [
      { id: '1', kind: 'npc', ref: { type: 'doc', path: 'NPCs/A.md' }, content: { title: 'A' } },
      { id: '2', kind: 'enemy', ref: { type: 'doc', path: 'Enemies/B.md' }, content: { title: 'B' } },
      { id: '3', kind: 'item', ref: { type: 'doc', path: 'Items/C.md' }, content: { title: 'C' } },
      { id: '4', kind: 'enemy', ref: { type: 'note', text: 'x' }, content: { title: 'D' } },
    ] as unknown as BoardModuleView[];
    expect(fightCards(modules)).toEqual([
      { cardId: '1', name: 'A', path: 'NPCs/A.md', kind: 'npc' },
      { cardId: '2', name: 'B', path: 'Enemies/B.md', kind: 'enemy' },
    ]);
  });
});

describe('notices and conditions', () => {
  const t = (key: TranslationKey, params?: TranslationParams) => lookup(DICTIONARIES, 'en', key, params);
  const rules = {
    conditions: [{ id: 'prone', label: 'Prone' }, { id: 'stunned', label: 'Stunned' }],
    durations: [{ id: 'until_removed', label: 'Until removed' }, { id: 'rounds', label: 'Rounds' }],
    turnOrder: 'initiative' as const,
  };
  const at = '2026-11-13T10:00:00Z';

  it('writes each kind of notice as a sentence, with the condition label', () => {
    expect(noticeText({ at, kind: 'condition-ended', id: 'c-ogre', name: 'Ogre', condition: 'prone' }, rules, t)).toBe('Ogre: Prone ends');
    expect(noticeText({ at, kind: 'defeated', id: 'c-ogre', name: 'Ogre' }, rules, t)).toBe('Ogre is defeated');
    expect(noticeText({ at, kind: 'unconscious', id: 'c-mira', name: 'Mira' }, rules, t)).toBe('Mira is unconscious');
    expect(noticeText({ at, kind: 'turn', id: 'c-ogre', name: 'Ogre' }, rules, t)).toBe("It is Ogre's turn");
    expect(noticeText({ at, kind: 'turn', id: 'c-ogre', name: 'Ogre', round: 3, newRound: true }, rules, t)).toBe("Round 3: Ogre's turn");
  });

  it('falls back to the condition id when the rules do not name it', () => {
    expect(noticeText({ at, kind: 'condition-ended', id: 'c-ogre', name: 'Ogre', condition: 'Blessed' }, null, t)).toBe('Ogre: Blessed ends');
  });

  it('summarises a condition with its duration and rounds', () => {
    expect(conditionSummary('prone', { duration: 'until_removed' }, rules, t)).toBe('Prone · Until removed');
    expect(conditionSummary('stunned', { duration: 'rounds', rounds: 2 }, rules, t)).toBe('Stunned · Rounds · 2 round');
    expect(conditionSummary('prone', undefined, null, t)).toBe('prone');
  });

  it('groups actions by group label in first-appearance order', () => {
    const groups = groupActions([
      { name: 'a', groupLabel: 'Attacks' },
      { name: 'b', groupLabel: 'Reactions' },
      { name: 'c', groupLabel: 'Attacks' },
    ]);
    expect(groups.map((g) => g.label)).toEqual(['Attacks', 'Reactions']);
    expect(groups[0]!.actions.map((a) => a.name)).toEqual(['a', 'c']);
  });
});

describe('cardGroups', () => {
  const act = (name: string, cost: CardAction['cost'], timing: CardAction['timing']): CardAction => ({
    name,
    cost,
    timing,
    kind: 'attack',
    effect: name,
  });
  const card: ActionCard = {
    sheet: 'Enemies/Ogre.md',
    sheetHash: 'h',
    at: '2026-11-13T10:00:00Z',
    actions: [
      act('Legend', 'legendary', 'others_turns'),
      act('Parry', 'reaction', 'others_turns'),
      act('Greatclub', 'action', 'own_turn'),
      act('Shove', 'action', 'own_turn'),
      act('Rush', 'movement', 'own_turn'),
      act('Breath', 'free', 'any_turn'),
      act('Bonus claw', 'bonus', 'own_turn'),
      act('Hidden', 'action', 'others_turns'),
    ],
  };

  it('groups the own-turn actions by cost in the fixed order and drops empty groups', () => {
    const groups = cardGroups(card, ['own_turn']);
    expect(groups.map((g) => g.cost)).toEqual(['action', 'bonus', 'movement']);
    expect(groups[0]!.actions.map((a) => a.name)).toEqual(['Greatclub', 'Shove']);
  });

  it('keeps only the actions with one of the given timings', () => {
    const groups = cardGroups(card, ['any_turn', 'others_turns']);
    expect(groups.map((g) => g.cost)).toEqual(['action', 'free', 'reaction', 'legendary']);
    expect(groups.flatMap((g) => g.actions.map((a) => a.name))).toEqual(['Hidden', 'Breath', 'Parry', 'Legend']);
  });

  it('returns no groups when no action matches', () => {
    expect(cardGroups({ ...card, actions: [] }, ['own_turn'])).toEqual([]);
  });
});

describe('statsKey with pending', () => {
  const goblin = { kind: 'enemy' as const, hp: 7, maxHp: 7, tempHp: undefined };

  it('differs when the card is pending, so the stats are asked again when it arrives', () => {
    expect(statsKey(goblin, true)).not.toBe(statsKey(goblin, false));
    expect(statsKey(goblin)).toBe(statsKey(goblin, false));
    expect(statsKey(goblin, true)).toBe('7/7/|p');
  });

  it('stays null for player characters, pending or not', () => {
    expect(statsKey({ kind: 'pc', hp: 7, maxHp: 7 }, true)).toBeNull();
    expect(statsKey({ kind: 'pc', hp: 7, maxHp: 7 }, false)).toBeNull();
  });
});
