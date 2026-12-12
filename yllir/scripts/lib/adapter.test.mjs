import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { battleGrid, listAdapters, loadAdapter, pluginRootFromHere } from './adapter.mjs';

const root = pluginRootFromHere();
const manifest = path.join(root, 'modules/systems/dnd-2024/adapter.yaml');
const source = fs.readFileSync(manifest, 'utf8');

function withRoot(fn) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-adapter-'));
  try { return fn(temp); } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
function write(temp, id, content) {
  const dir = path.join(temp, 'modules/systems', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'adapter.yaml'), content);
}
function replace(text, before, after) {
  assert.ok(text.includes(before), `fixture should contain ${before}`);
  return text.replace(before, after);
}

test('discovers installed adapters in sorted order and loads the D&D manifest', () => {
  assert.deepEqual(listAdapters(root), ['dnd-2024', 'fabula-ultima']);
  const loaded = loadAdapter(root, 'dnd-2024');
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.adapter.id, 'dnd-2024');
  assert.equal(loaded.adapter.name, 'D&D 2024');
  assert.deepEqual(loaded.adapter.headings, {
    statistics: { it: 'Statistiche', en: 'Statistics' },
    description: { it: 'Descrizione', en: 'Description' },
    effects: { it: 'Effetti', en: 'Effects' },
    brief: { it: 'In breve', en: 'In brief' },
  });
  assert.equal(loaded.adapter.creature_sheet.required.length, 9);
  assert.deepEqual(battleGrid(loaded.adapter), { square: 5, unit: 'ft' });
});

test('missing systems folder returns an empty list; unknown adapter returns an issue', () => {
  withRoot((temp) => {
    assert.deepEqual(listAdapters(temp), []);
    const loaded = loadAdapter(temp, 'missing');
    assert.equal(loaded.ok, false);
    assert.equal(loaded.errors[0].code, 'unknown-adapter');
  });
});

test('malformed yaml reports bad-yaml', () => {
  withRoot((temp) => {
    write(temp, 'bad', 'id: [\n');
    assert.equal(loadAdapter(temp, 'bad').errors[0].code, 'bad-yaml');
  });
});

test('validates manifest identity, required values, and unknown top-level keys', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', `${source}unexpected: value\n`);
    let errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.code === 'unknown-key' && e.path === 'unexpected'));
    fs.rmSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true, force: true });
    write(temp, 'different-folder', source);
    assert.deepEqual(listAdapters(temp), ['dnd-2024']);
    errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.code === 'id-mismatch'));
    assert.equal(loadAdapter(temp, 'different-folder').errors[0].code, 'unknown-adapter');
    fs.rmSync(path.join(temp, 'modules/systems/different-folder'), { recursive: true, force: true });
    write(temp, 'dnd-2024', replace(source, 'id: dnd-2024', 'id: Bad_ID'));
    errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.path === 'id' && e.code === 'bad-value'));
    write(temp, 'dnd-2024', replace(source, 'name: "D&D 2024"', 'name: ""'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'name'));
    write(temp, 'dnd-2024', replace(source, 'version: 1', 'version: 1.5'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'version'));
    write(temp, 'dnd-2024', replace(source, 'encounters: turn-based', 'encounters: maybe'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'encounters'));
    write(temp, 'dnd-2024', replace(source, 'method: milestone', 'method: ""'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'progression.method'));
  });
});

test('validates required creature fields, unique ids and do_not', () => {
  withRoot((temp) => {
    let broken = replace(source, 'label_en: AC', 'label_en: ""');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'creature_sheet.required[0].label_en'));
    broken = replace(source, 'id: hp\n      label_it: PF', 'id: ac\n      label_it: PF');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'duplicate-field-id'));
    broken = replace(source, 'do_not:\n  - roll dice for the master\n  - choose targets\n  - decide the outcome of attacks, saves or checks\n  - add resistances, immunities or reductions the sheet does not declare\n  - rewrite a player character sheet', 'do_not: []');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'do_not'));
  });
});

test('validates heading keys and nonempty Italian and English labels', () => {
  withRoot((temp) => {
    let broken = replace(source, '    it: Statistiche', '    it: ""');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'headings.statistics.it'));

    broken = replace(source, '    en: Description', '    en: ""');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'headings.description.en'));

    broken = replace(source, '  effects:\n    it: Effetti\n    en: Effects', '  unexpected:\n    it: Effetti\n    en: Effects');
    write(temp, 'dnd-2024', broken);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'headings.unexpected' && e.code === 'unknown-key'));

    broken = replace(source, '    en: Effects', '    fr: Effects');
    write(temp, 'dnd-2024', broken);
    const errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.path === 'headings.effects.en' && e.code === 'bad-value'));
    assert.ok(errors.some((e) => e.path === 'headings.effects.fr' && e.code === 'unknown-key'));
  });
});

test('turn_order other than initiative or alternating-sides is refused', () => {
  withRoot((temp) => {
    writeDnd(temp, replace(source, 'turn_order: initiative', 'turn_order: sideways'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'turn_order'));
  });
});

test('the D&D manifest loads with turn_order initiative', () => {
  const loaded = loadAdapter(root, 'dnd-2024');
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.adapter.turn_order, 'initiative');
});

test('the Fabula Ultima manifest loads with turn_order alternating-sides', () => {
  const loaded = loadAdapter(root, 'fabula-ultima');
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.adapter.turn_order, 'alternating-sides');
});

test('an adapter without turn_order loads without errors', () => {
  withRoot((temp) => {
    writeDnd(temp, source.replace(/^turn_order: .*\n/m, ''));
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

test('optional battle_grid is validated and battleGrid gives the square size', () => {
  withRoot((temp) => {
    const plain = replace(source, 'battle_grid:\n  square: 5\n  unit: ft\n', '');
    const block = 'battle_grid:\n  square: 5\n  unit: ft\n';
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', replace(plain, 'encounters: turn-based\n', `encounters: turn-based\n${block}`));
    let loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(battleGrid(loaded.adapter), { square: 5, unit: 'ft' });

    write(temp, 'dnd-2024', plain);
    loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(battleGrid(loaded.adapter), { square: 1, unit: null });
    assert.deepEqual(battleGrid(null), { square: 1, unit: null });

    const cases = [
      ['battle_grid:\n  square: 0\n  unit: ft\n', 'battle_grid.square'],
      ['battle_grid:\n  square: "5"\n  unit: ft\n', 'battle_grid.square'],
      ['battle_grid:\n  square: 5\n  unit: yd\n', 'battle_grid.unit'],
      ['battle_grid:\n  square: 5\n  unit: ft\n  extra: 1\n', 'battle_grid.extra'],
      ['battle_grid: 5\n', 'battle_grid'],
    ];
    for (const [block, at] of cases) {
      write(temp, 'dnd-2024', replace(plain, 'encounters: turn-based\n', `encounters: turn-based\n${block}`));
      const errors = loadAdapter(temp, 'dnd-2024').errors;
      assert.ok(errors.some((e) => e.path === at && e.code === (at.includes('.extra') ? 'unknown-key' : 'bad-value')), `${block} -> ${at}`);
    }
  });
});

test('optional checks key must name an existing .mjs file in the adapter folder', () => {
  withRoot((temp) => {
    const dir = path.join(temp, 'modules/systems/dnd-2024');
    const base = replace(source, 'checks: checks.mjs\n', '');
    write(temp, 'dnd-2024', base);
    assert.equal(loadAdapter(temp, 'dnd-2024').adapter.checksPath, undefined);

    write(temp, 'dnd-2024', `${base}checks: checks.mjs\n`);
    let loaded = loadAdapter(temp, 'dnd-2024');
    assert.ok(loaded.errors.some((e) => e.code === 'missing-file' && e.path === 'checks'));

    fs.writeFileSync(path.join(dir, 'checks.mjs'), 'export function checkCreature() { return []; }\n');
    fs.writeFileSync(path.join(dir, 'difficulty.mjs'), 'export {};\n');
    loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.adapter.checksPath, path.join(dir, 'checks.mjs'));

    for (const bad of ['../checks.mjs', 'sub/checks.mjs', 'checks.js']) {
      write(temp, 'dnd-2024', `${base}checks: ${bad}\n`);
      const errors = loadAdapter(temp, 'dnd-2024').errors;
      assert.ok(errors.some((e) => e.code === 'bad-value' && e.path === 'checks'), bad);
      assert.equal(loadAdapter(temp, 'dnd-2024').adapter.checksPath, undefined, bad);
    }
  });
});

test('the D&D manifest validates with its condition and duration labels and action groups', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', source);
    const loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.adapter.condition_labels.unconscious, { it: 'Privo di sensi', en: 'Unconscious' });
    assert.deepEqual(loaded.adapter.duration_labels.rounds, { it: 'per alcuni round', en: 'for some rounds' });
    assert.deepEqual(loaded.adapter.action_groups.map((group) => [group.id, group.timing]), [
      ['actions', 'own_turn'],
      ['bonus_actions', 'own_turn'],
      ['reactions', 'any_turn'],
      ['legendary_actions', 'others_turns'],
    ]);
    assert.deepEqual(loaded.adapter.action_groups[2].headings, ['reazioni', 'reactions']);
  });
});

test('a condition label for a condition the adapter does not have is refused', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', `${source}`.replace('condition_labels:\n', 'condition_labels:\n  dazed:\n    it: Confuso\n    en: Dazed\n'));
    const errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.code === 'bad-value' && e.path === 'condition_labels.dazed'));
  });
});

test('a duration label for a duration the adapter does not have is refused', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', replace(source, 'duration_labels:\n', 'duration_labels:\n  forever:\n    it: sempre\n    en: forever\n'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'duration_labels.forever'));
  });
});

test('a bad action group timing is refused', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', replace(source, 'timing: own_turn\n    label:\n      it: Azioni\n', 'timing: sometimes\n    label:\n      it: Azioni\n'));
    const errors = loadAdapter(temp, 'dnd-2024').errors;
    assert.ok(errors.some((e) => e.code === 'bad-value' && e.path === 'action_groups[0].timing'));
  });
});

test('action groups need unique ids, a label in both languages and nonempty headings', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', replace(source, 'id: reactions\n    timing', 'id: actions\n    timing'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'action_groups[2].id'));

    write(temp, 'dnd-2024', replace(source, '      en: Reactions\n    headings: [reazioni, reactions]', '    headings: [reazioni, reactions]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'action_groups[2].label.en'));

    write(temp, 'dnd-2024', replace(source, 'headings: [reazioni, reactions]', 'headings: []'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'action_groups[2].headings'));
  });
});

test('the D&D manifest declares the action table and the markers of each action group', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', source);
    const loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.adapter.action_table, ['attacchi e capacità', 'attacks and abilities']);
    assert.deepEqual(loaded.adapter.action_groups.map((group) => group.markers), [
      ['azione', 'action'],
      ['azione bonus', 'bonus action'],
      ['reazione', 'reaction'],
      ['azione leggendaria', 'legendary action'],
    ]);
  });
});

test('action_table must be a nonempty list of nonempty text', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', replace(source, 'action_table: [attacchi e capacità, attacks and abilities]', 'action_table: []'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'action_table'));

    write(temp, 'dnd-2024', replace(source, 'action_table: [attacchi e capacità, attacks and abilities]', 'action_table: attacks'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-type' && e.path === 'action_table'));
  });
});

test('a non-string marker is refused', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', replace(source, 'markers: [reazione, reaction]', 'markers: [reazione, 3]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'action_groups[2].markers'));

    write(temp, 'dnd-2024', replace(source, 'markers: [reazione, reaction]', 'markers: reazione'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'action_groups[2].markers'));
  });
});

test('the D&D manifest loads the difficulty tables as maps and the reference food', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', source);
    const loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.equal(loaded.adapter.difficultyOpsPath, path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'));
    assert.deepEqual(loaded.adapter.difficulty.budget_per_character['3'], { low: 150, moderate: 225, high: 400 });
    assert.equal(Object.keys(loaded.adapter.difficulty.budget_per_character).length, 20);
    assert.equal(loaded.adapter.difficulty.cr_xp['1/8'], 25);
    assert.equal(loaded.adapter.difficulty.cr_xp['0'], 10);
    assert.equal(Object.keys(loaded.adapter.difficulty.cr_xp).length, 34);
    assert.deepEqual(loaded.adapter.economy, { reference_value: 50, reference_item: { it: 'Razione (un giorno)', en: 'Rations (one day)' } });
  });
});

test('difficulty.ops must be a .mjs file that exists in the adapter folder', () => {
  withRoot((temp) => {
    write(temp, 'dnd-2024', source);
    let loaded = loadAdapter(temp, 'dnd-2024');
    assert.ok(loaded.errors.some((e) => e.code === 'missing-file' && e.path === 'difficulty.ops'));
    assert.equal(loaded.adapter.difficultyOpsPath, undefined);

    write(temp, 'dnd-2024', replace(source, 'ops: difficulty.mjs', 'ops: ../difficulty.mjs'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'difficulty.ops'));
  });
});

test('difficulty tables reject bad levels, bad numbers and bad ratings', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    const cases = [
      ['- [21, 50, 75, 100]', '- [1, 50, 75, 100]', 'difficulty.budget_per_character[0]'],
      ['- [2, "100", 150, 200]', '- [2, 100, 150, 200]', 'difficulty.budget_per_character[1]'],
      ['- ["1/8", -25]', '- ["1/8", 25]', 'difficulty.cr_xp[1]'],
      ['- [1, 25]', '- ["1/8", 25]', 'difficulty.cr_xp[1]'],
    ];
    for (const [bad, good, at] of cases) {
      const text = replace(source, good, bad);
      write(temp, 'dnd-2024', text);
      const errors = loadAdapter(temp, 'dnd-2024').errors;
      assert.ok(errors.some((e) => e.code === 'bad-value' && e.path === at), `${bad} -> ${at}`);
    }
  });
});

test('economy reference_value must be a positive number and may stand without reference_item', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    for (const bad of ['0', '-3', '"abc"']) {
      write(temp, 'dnd-2024', replace(source, 'reference_value: 50', `reference_value: ${bad}`));
      assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'economy.reference_value'), bad);
    }

    write(temp, 'dnd-2024', replace(source, 'reference_value: 50', 'reference_value: 120'));
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);

    const withoutItem = source.replace(/  reference_item:\n    it: .*\n    en: .*\n/, '');
    assert.notEqual(withoutItem, source);
    write(temp, 'dnd-2024', withoutItem);
    const loaded = loadAdapter(temp, 'dnd-2024');
    assert.deepEqual(loaded.errors, []);
    assert.deepEqual(loaded.adapter.economy, { reference_value: 50 });
  });
});

test('economy accepts only reference_item with it and en text', () => {
  withRoot((temp) => {
    fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', replace(source, '    en: Rations (one day)', ''));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'economy.reference_item.en'));

    write(temp, 'dnd-2024', replace(source, 'economy:\n', 'economy:\n  prices: []\n'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'economy.prices'));
  });
});

test('atlas_style is optional, a style id when present, and the D&D manifest declares fantasy-color', () => {
  assert.equal(loadAdapter(root, 'dnd-2024').adapter.atlas_style, 'fantasy-color');
  withRoot((temp) => {
    write(temp, 'dnd-2024', source);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors.filter((e) => e.path === 'atlas_style'), []);
    write(temp, 'dnd-2024', replace(source, 'atlas_style: fantasy-color', 'atlas_style: Dark Fantasy'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'atlas_style'));
    write(temp, 'dnd-2024', replace(source, 'atlas_style: fantasy-color', 'atlas_style: [dark]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'atlas_style'));
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
    fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
    write(temp, 'dnd-2024', replace(source, 'atlas_style: fantasy-color\n', ''));
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

test('loads the Fabula Ultima manifest without errors', () => {
  const loaded = loadAdapter(root, 'fabula-ultima');
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.errors, []);
  assert.equal(loaded.adapter.id, 'fabula-ultima');
  assert.equal(loaded.adapter.name, 'Fabula Ultima');
  assert.deepEqual(loaded.adapter.creature_sheet.required.map((f) => f.id), ['level', 'rank', 'hp', 'mp', 'dex', 'ins', 'mig', 'wlp', 'def', 'mdef']);
  assert.ok(loaded.adapter.checksPath.endsWith('checks.mjs'));
  assert.equal(loaded.adapter.difficulty.method, 'level-offset');
  assert.ok(loaded.adapter.difficultyOpsPath.endsWith('difficulty.mjs'));
  assert.equal(loaded.adapter.encounter_ops, 'encounter.mjs');
  assert.deepEqual(loaded.adapter.pools.map((p) => p.id), ['fabula', 'ultima']);
  assert.deepEqual(loaded.adapter.condition_effects.enraged, ['dex', 'ins']);
});

const OPTIONAL_BLOCKS = `attributes:
  ids: [str, dex]
  dice: [6, 8, 10, 12]
  floor: 6
condition_effects:
  poisoned: [str]
  prone: [dex, str]
pools:
  - id: luck
    owner: [pc]
    label:
      it: Fortuna
      en: Luck
`;
const LEVEL_OFFSETS = '  level_offsets:\n    easy: 0\n    normal: 5\n    hard: 10\n';
const LEVEL_OFFSET_DIFFICULTY = `difficulty:\n  method: level-offset\n  bands: [easy, normal, hard]\n${LEVEL_OFFSETS}`;

// Writes the D&D manifest text into a temp folder next to the checks and difficulty files it names.
function writeDnd(temp, text) {
  fs.mkdirSync(path.join(temp, 'modules/systems/dnd-2024'), { recursive: true });
  fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/checks.mjs'), 'export {};\n');
  fs.writeFileSync(path.join(temp, 'modules/systems/dnd-2024/difficulty.mjs'), 'export {};\n');
  write(temp, 'dnd-2024', text);
}

test('optional attributes, condition_effects and pools load when valid', () => {
  withRoot((temp) => {
    writeDnd(temp, `${source}${OPTIONAL_BLOCKS}`);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

test('attributes must have distinct slugs, strictly increasing dice and a floor among the dice', () => {
  withRoot((temp) => {
    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, 'dice: [6, 8, 10, 12]', 'dice: [8, 6]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'attributes.dice'));

    writeDnd(temp, replace(replace(`${source}${OPTIONAL_BLOCKS}`, 'dice: [6, 8, 10, 12]', 'dice: [6, 8]'), 'floor: 6', 'floor: 4'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'attributes.floor'));

    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, 'floor: 6\n', 'floor: 6\n  max: 3\n'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'attributes.max'));
  });
});

test('condition_effects needs attributes, known conditions and known attribute ids', () => {
  withRoot((temp) => {
    writeDnd(temp, `${source}condition_effects:\n  poisoned: [str]\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'condition_effects'));

    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, 'poisoned: [str]', 'flying: [str]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'condition_effects.flying'));

    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, 'poisoned: [str]', 'poisoned: [wis]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'condition_effects.poisoned'));
  });
});

test('pools need a unique slug id that is not a resource, owners from the sides, and a label', () => {
  withRoot((temp) => {
    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, 'owner: [pc]', 'owner: [gm]'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'pools[0].owner'));

    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, '- id: luck', '- id: hp'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'pools[0].id'));

    writeDnd(temp, replace(`${source}${OPTIONAL_BLOCKS}`, '      en: Luck\n', ''));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path.startsWith('pools[0].label')));
  });
});

test('difficulty method level-offset needs level_offsets rising with the bands', () => {
  withRoot((temp) => {
    const text = `${source.slice(0, source.indexOf('\ndifficulty:\n') + 1)}${LEVEL_OFFSET_DIFFICULTY}${source.slice(source.indexOf('\neconomy:\n') + 1)}`;
    writeDnd(temp, text);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);

    writeDnd(temp, replace(text, LEVEL_OFFSETS, ''));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'difficulty.level_offsets'));

    writeDnd(temp, replace(text, 'normal: 5', 'normal: 12'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'difficulty.level_offsets'));

    writeDnd(temp, replace(text, '    hard: 10\n', '    hard: 10\n    brutal: 20\n'));
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.path === 'difficulty.level_offsets.brutal'));
  });
});

// The D&D manifest without its scene_check block, the base for the scene_check fixtures below.
const PLAIN_SOURCE = source.replace(/^scene_check:\n(?: .*\n)+/m, '');
const SCENE_FORMAT = '  format:\n    it: "Carisma CD 13"\n    en: "Ability DC 13"\n';

test('scene_check is optional and both installed adapters declare a valid one', () => {
  for (const id of ['dnd-2024', 'fabula-ultima']) {
    const loaded = loadAdapter(root, id);
    assert.deepEqual(loaded.errors, [], id);
    assert.ok(loaded.adapter.scene_check.format.it.trim(), id);
    assert.ok(loaded.adapter.scene_check.format.en.trim(), id);
  }
  assert.deepEqual(loadAdapter(root, 'fabula-ultima').adapter.scene_check.examples, ['DES + INT DL 10', 'VIG + VOL contrapposta']);
  withRoot((temp) => {
    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}`);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

test('scene_check keeps only format and examples, and its format needs it and en text', () => {
  withRoot((temp) => {
    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  extra: 1\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'scene_check.extra'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n  format:\n    it: "Carisma CD 13"\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.format.en'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n  format:\n    it: "Carisma CD 13"\n    en: ""\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.format.en'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}    fr: "x"\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'scene_check.format.fr'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n  examples:\n    - "Carisma CD 13"\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.format'));
  });
});

test('scene_check examples are one to three nonempty texts', () => {
  withRoot((temp) => {
    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  examples:\n    - "DES + INT DL 10"\n    - ""\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.examples[1]'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  examples:\n    - "a"\n    - "b"\n    - "c"\n    - "d"\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.examples'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  examples: []\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'scene_check.examples'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  examples: Carisma CD 13\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-type' && e.path === 'scene_check.examples'));

    writeDnd(temp, `${PLAIN_SOURCE}scene_check:\n${SCENE_FORMAT}  examples:\n    - "a"\n    - "b"\n    - "c"\n`);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

// Optional miniature scale of the D&D manifest (height and base of each creature size) and the fixtures that break it.
const NO_MINIATURE = source.replace(/^miniature_scale:\n(?: .*\n)+/m, '');
const MINIATURE = `miniature_scale:
  size:
    id: size
    label_it: Taglia
    label_en: Size
  sizes:
    - id: tiny
      label_it: Minuscola
      label_en: Tiny
      height_mm: 16
      base_mm: 25
    - id: small
      label_it: Piccola
      label_en: Small
      height_mm: 24
      base_mm: 25
    - id: medium
      label_it: Media
      label_en: Medium
      height_mm: 32
      base_mm: 25
    - id: large
      label_it: Grande
      label_en: Large
      height_mm: 56
      base_mm: 50
    - id: huge
      label_it: Enorme
      label_en: Huge
      height_mm: 80
      base_mm: 75
    - id: gargantuan
      label_it: Mastodontica
      label_en: Gargantuan
      height_mm: 110
      base_mm: 100
  fallback:
    height_mm: 32
    base_mm: 25
`;

test('optional miniature_scale is valid when absent, and the D&D manifest declares the full table', () => {
  withRoot((temp) => {
    writeDnd(temp, NO_MINIATURE);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
    assert.equal(loadAdapter(temp, 'dnd-2024').adapter.miniature_scale, undefined);
  });
  const loaded = loadAdapter(root, 'dnd-2024');
  assert.deepEqual(loaded.errors, []);
  assert.deepEqual(loaded.adapter.miniature_scale.size, { id: 'size', label_it: 'Taglia', label_en: 'Size' });
  assert.deepEqual(loaded.adapter.miniature_scale.sizes.map((s) => [s.id, s.height_mm, s.base_mm]), [
    ['tiny', 16, 25], ['small', 24, 25], ['medium', 32, 25], ['large', 56, 50], ['huge', 80, 75], ['gargantuan', 110, 100],
  ]);
  assert.deepEqual(loaded.adapter.miniature_scale.fallback, { height_mm: 32, base_mm: 25 });
});

test('a full miniature_scale block with its sizes passes', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${MINIATURE}`);
    assert.deepEqual(loadAdapter(temp, 'dnd-2024').errors, []);
  });
});

test('miniature_scale must be a mapping', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}miniature_scale: 5\n`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-type' && e.path === 'miniature_scale'));
  });
});

test('miniature_scale size must be a mapping with nonempty id, label_it and label_en', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '  size:\n    id: size\n    label_it: Taglia\n    label_en: Size\n', '  size: Taglia\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-type' && e.path === 'miniature_scale.size'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'id: size\n', 'id: ""\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.size.id'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'label_it: Taglia', 'label_it: ""')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.size.label_it'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'label_en: Size', 'label_en: " "')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.size.label_en'));
  });
});

test('miniature_scale sizes must be a nonempty list', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${MINIATURE.replace(/  sizes:\n(?: {4,}.*\n)+/, '  sizes: tiny\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-type' && e.path === 'miniature_scale.sizes'));

    writeDnd(temp, `${NO_MINIATURE}${MINIATURE.replace(/  sizes:\n(?: {4,}.*\n)+/, '  sizes: []\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes'));
  });
});

test('miniature_scale size entries need a nonempty id that is unique in the list', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '- id: tiny', '- id: ""')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[0].id'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '- id: small', '- id: tiny')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[1].id'));
  });
});

test('miniature_scale size entries need nonempty labels in both languages', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'label_it: Minuscola', 'label_it: ""')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[0].label_it'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'label_en: Tiny', 'label_en: ""')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[0].label_en'));
  });
});

test('miniature_scale size entries need positive height_mm and base_mm', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'height_mm: 16', 'height_mm: 0')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[0].height_mm'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'base_mm: 100', 'base_mm: "100"')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.sizes[5].base_mm'));
  });
});

test('miniature_scale fallback is required and needs positive height_mm and base_mm', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '  fallback:\n    height_mm: 32\n    base_mm: 25\n', '')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.fallback'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'fallback:\n    height_mm: 32', 'fallback:\n    height_mm: -1')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.fallback.height_mm'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'fallback:\n    height_mm: 32\n    base_mm: 25\n', 'fallback:\n    height_mm: 32\n    base_mm: 0\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'bad-value' && e.path === 'miniature_scale.fallback.base_mm'));
  });
});

test('miniature_scale refuses unknown keys at the block, size, entry and fallback levels', () => {
  withRoot((temp) => {
    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '  fallback:\n', '  extra: 1\n  fallback:\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'miniature_scale.extra'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '    label_en: Size\n', '    label_en: Size\n    extra: 1\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'miniature_scale.size.extra'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, '      label_en: Tiny\n', '      label_en: Tiny\n      extra: 1\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'miniature_scale.sizes[0].extra'));

    writeDnd(temp, `${NO_MINIATURE}${replace(MINIATURE, 'fallback:\n    height_mm: 32\n    base_mm: 25\n', 'fallback:\n    height_mm: 32\n    base_mm: 25\n    extra: 1\n')}`);
    assert.ok(loadAdapter(temp, 'dnd-2024').errors.some((e) => e.code === 'unknown-key' && e.path === 'miniature_scale.fallback.extra'));
  });
});
