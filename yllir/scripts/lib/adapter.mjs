import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYamlLite } from './yaml-lite.mjs';

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function pluginRootFromHere() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
}

export function listAdapters(pluginRoot) {
  return manifests(pluginRoot).flatMap(({ folderId, filename }) => {
    try {
      const parsed = parseYamlLite(fs.readFileSync(filename, 'utf8'));
      return parsed.errors.length === 0 && isMapping(parsed.data) && typeof parsed.data.id === 'string' ? [parsed.data.id] : [];
    } catch { return []; }
  }).sort();
}

export function loadAdapter(pluginRoot, id) {
  const candidates = manifests(pluginRoot);
  let match = null;
  let folderFallback = null;
  for (const candidate of candidates) {
    let text;
    try { text = fs.readFileSync(candidate.filename, 'utf8'); }
    catch { continue; }
    const parsed = parseYamlLite(text);
    if (candidate.folderId === id && (parsed.errors.length || !isMapping(parsed.data) || typeof parsed.data.id !== 'string' || !SLUG_RE.test(parsed.data.id))) {
      folderFallback = { candidate, text };
    }
    if (parsed.errors.length === 0 && isMapping(parsed.data) && parsed.data.id === id) { match = { candidate, text }; break; }
  }
  if (match === null && folderFallback !== null) match = folderFallback;
  if (match === null) {
    return result(null, [{ code: 'unknown-adapter', path: 'id', message: `adapter ${id} is not installed` }]);
  }
  const { filename, folderId } = match.candidate;
  const base = path.relative(pluginRoot, filename);
  const text = match.text;
  const parsed = parseYamlLite(text);
  if (parsed.errors.length) {
    return result(null, parsed.errors.map((e) => ({ code: 'bad-yaml', path: base, message: `line ${e.line}: ${e.message}` })));
  }
  const folder = path.dirname(filename);
  const errors = validate(parsed.data, folderId, folder);
  if (isMapping(parsed.data) && checksFileProblem(parsed.data.checks, folder) === null && parsed.data.checks !== undefined) {
    parsed.data.checksPath = path.join(folder, parsed.data.checks);
  }
  if (isMapping(parsed.data) && isMapping(parsed.data.difficulty)) {
    const { difficulty } = parsed.data;
    if (moduleFileProblem(difficulty.ops, folder) === null && difficulty.ops !== undefined) {
      parsed.data.difficultyOpsPath = path.join(folder, difficulty.ops);
    }
    difficulty.budget_per_character = keyedRows(difficulty.budget_per_character, (row) => [String(row[0]), { low: row[1], moderate: row[2], high: row[3] }]);
    difficulty.cr_xp = keyedRows(difficulty.cr_xp, (row) => [row[0], row[1]]);
  }
  return result(parsed.data, errors);
}

// Rows that passed validation become an object keyed by their first cell; invalid rows are skipped (already reported).
function keyedRows(rows, toEntry) {
  if (!Array.isArray(rows)) return rows;
  const out = {};
  for (const row of rows) {
    if (!Array.isArray(row) || row.length === 0) continue;
    const [key, value] = toEntry(row);
    if (!Object.hasOwn(out, key)) out[key] = value;
  }
  return out;
}

function manifests(pluginRoot) {
  const systems = path.join(pluginRoot, 'modules', 'systems');
  let entries;
  try { entries = fs.readdirSync(systems, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return entries.filter((entry) => entry.isDirectory()).map((entry) => ({
    folderId: entry.name,
    filename: path.join(systems, entry.name, 'adapter.yaml'),
  })).filter(({ filename }) => fs.existsSync(filename));
}

// Size of one battle-grid square: { square, unit }. Defaults to 1 with no unit when the adapter declares none.
export function battleGrid(adapter) {
  const grid = adapter && isMapping(adapter.battle_grid) ? adapter.battle_grid : null;
  if (grid === null || !Number.isInteger(grid.square) || grid.square < 1 || !['ft', 'm'].includes(grid.unit)) {
    return { square: 1, unit: null };
  }
  return { square: grid.square, unit: grid.unit };
}

function result(adapter, errors) { return { ok: errors.length === 0, adapter, errors }; }
function isMapping(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
// Returns null when the optional checks key is absent or valid, otherwise the problem.
function checksFileProblem(name, folder) {
  if (name === undefined) return null;
  if (typeof name !== 'string' || !name.endsWith('.mjs') || name.length <= '.mjs'.length || /[/\\]/.test(name) || name.includes('..')) {
    return { code: 'bad-value', message: 'checks must be a file name ending in .mjs, without folders' };
  }
  try {
    if (fs.statSync(path.join(folder, name)).isFile()) return null;
  } catch { /* reported below */ }
  return { code: 'missing-file', message: `checks file ${name} is not in the adapter folder` };
}

// Returns null when a module file name (difficulty.ops) is absent or valid, otherwise the problem.
function moduleFileProblem(name, folder) {
  if (name === undefined) return null;
  if (typeof name !== 'string' || !name.endsWith('.mjs') || name.length <= '.mjs'.length || /[/\\]/.test(name) || name.includes('..')) {
    return { code: 'bad-value', message: 'ops must be a file name ending in .mjs, without folders' };
  }
  try {
    if (fs.statSync(path.join(folder, name)).isFile()) return null;
  } catch { /* reported below */ }
  return { code: 'missing-file', message: `ops file ${name} is not in the adapter folder` };
}

const BUDGET_KEYS = ['low', 'moderate', 'high'];

// difficulty.budget_per_character: rows [level 1-20, low, moderate, high]; difficulty.cr_xp: rows [cr text, xp].
function validateDifficulty(difficulty, folder, error) {
  if (!isMapping(difficulty)) { error('bad-type', 'difficulty', 'difficulty must be a mapping'); return; }
  for (const key of Object.keys(difficulty)) {
    if (!['method', 'bands', 'ops', 'budget_per_character', 'cr_xp', 'level_offsets'].includes(key)) error('unknown-key', `difficulty.${key}`, `"${key}" is not a setting of difficulty`);
  }
  const opsProblem = moduleFileProblem(difficulty.ops, folder);
  if (opsProblem) error(opsProblem.code, 'difficulty.ops', opsProblem.message);
  if (difficulty.budget_per_character !== undefined) {
    const at = 'difficulty.budget_per_character';
    if (!Array.isArray(difficulty.budget_per_character)) {
      error('bad-type', at, `${at} must be a list of [level, low, moderate, high]`);
    } else {
      const levels = new Set();
      difficulty.budget_per_character.forEach((row, index) => {
        const where = `${at}[${index}]`;
        if (!Array.isArray(row) || row.length !== 4) { error('bad-value', where, `${where} must be [level, low, moderate, high]`); return; }
        const [level, ...values] = row;
        if (!Number.isInteger(level) || level < 1 || level > 20) error('bad-value', where, `${where} level must be a whole number from 1 to 20`);
        else if (levels.has(level)) error('bad-value', where, `level ${level} is listed twice`);
        levels.add(level);
        values.forEach((value, offset) => {
          if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) error('bad-value', where, `${where} ${BUDGET_KEYS[offset]} must be a number of zero or more`);
        });
      });
    }
  }
  if (difficulty.cr_xp !== undefined) {
    const at = 'difficulty.cr_xp';
    if (!Array.isArray(difficulty.cr_xp)) {
      error('bad-type', at, `${at} must be a list of [challenge rating, xp]`);
    } else {
      const ratings = new Set();
      difficulty.cr_xp.forEach((row, index) => {
        const where = `${at}[${index}]`;
        if (!Array.isArray(row) || row.length !== 2) { error('bad-value', where, `${where} must be [challenge rating, xp]`); return; }
        const [rating, xp] = row;
        if (typeof rating !== 'string' || rating.trim() === '') error('bad-value', where, `${where} challenge rating must be nonempty text`);
        else if (ratings.has(rating)) error('bad-value', where, `challenge rating ${rating} is listed twice`);
        if (typeof rating === 'string') ratings.add(rating);
        if (typeof xp !== 'number' || !Number.isFinite(xp) || xp <= 0) error('bad-value', where, `${where} xp must be a positive number`);
      });
    }
  }
  // difficulty.level_offsets (method level-offset): band -> whole number of levels added to the party level, rising with the band.
  const offsetsAt = 'difficulty.level_offsets';
  if (difficulty.method === 'level-offset' && difficulty.level_offsets === undefined) error('bad-value', offsetsAt, 'level-offset needs level_offsets');
  if (difficulty.level_offsets !== undefined) {
    if (!isMapping(difficulty.level_offsets)) {
      error('bad-type', offsetsAt, `${offsetsAt} must be a mapping of band to a whole number`);
    } else {
      const bands = Array.isArray(difficulty.bands) ? difficulty.bands : null;
      let previous = null;
      for (const [band, offset] of Object.entries(difficulty.level_offsets)) {
        if (!Number.isInteger(offset) || offset < 0) error('bad-value', offsetsAt, `${offsetsAt}.${band} must be a whole number of zero or more`);
        if (bands !== null && !bands.includes(band)) error('bad-value', `${offsetsAt}.${band}`, `${band} is not a band of difficulty`);
        if (Number.isInteger(offset) && previous !== null && offset <= previous) error('bad-value', offsetsAt, `${offsetsAt} must rise with the band: ${band} is not above the band before it`);
        if (Number.isInteger(offset)) previous = offset;
      }
    }
  }
}

// economy.reference_item: a mapping of language to nonempty text, with it and en required.
// economy.reference_value: optional positive number, the value of the reference item in the smallest coin.
function validateEconomy(economy, error) {
  if (!isMapping(economy)) { error('bad-type', 'economy', 'economy must be a mapping'); return; }
  for (const key of Object.keys(economy)) {
    if (key !== 'reference_item' && key !== 'reference_value') error('unknown-key', `economy.${key}`, `"${key}" is not a setting of economy`);
  }
  const value = economy.reference_value;
  if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)) {
    error('bad-value', 'economy.reference_value', 'economy.reference_value must be a positive number');
  }
  if (economy.reference_item === undefined) return;
  const item = economy.reference_item;
  if (!isMapping(item)) { error('bad-type', 'economy.reference_item', 'economy.reference_item must be a mapping'); return; }
  for (const language of ['it', 'en']) {
    if (item[language] === undefined) error('bad-value', `economy.reference_item.${language}`, `economy.reference_item.${language} is required`);
  }
  for (const [language, text] of Object.entries(item)) {
    if (typeof text !== 'string' || !text.trim()) error('bad-value', `economy.reference_item.${language}`, `economy.reference_item.${language} must be nonempty text`);
  }
}

function validate(adapter, folderId, folder) {
  const errors = [];
  const error = (code, field, message) => errors.push({ code, path: field, message });
  if (!isMapping(adapter)) return [{ code: 'bad-type', path: '', message: 'adapter manifest must be a mapping' }];
  const allowed = ['id', 'name', 'version', 'headings', 'encounters', 'turn_order', 'battle_grid', 'progression', 'difficulty', 'economy', 'resources', 'conditions', 'condition_durations', 'condition_labels', 'duration_labels', 'action_table', 'action_groups', 'creature_sheet', 'checks', 'encounter_ops', 'item_sheet', 'tracking', 'do_not', 'atlas_style', 'attributes', 'condition_effects', 'pools', 'scene_check', 'miniature_scale'];
  for (const key of Object.keys(adapter)) if (!allowed.includes(key)) error('unknown-key', key, `"${key}" is not a setting of an adapter manifest`);
  if (typeof adapter.id !== 'string' || !SLUG_RE.test(adapter.id)) error('bad-value', 'id', 'id must be a lowercase slug');
  if (adapter.id !== folderId) error('id-mismatch', 'id', `id must match the adapter folder ${folderId}`);
  if (typeof adapter.name !== 'string' || !adapter.name.trim()) error('bad-value', 'name', 'name must be nonempty text');
  if (!Number.isInteger(adapter.version)) error('bad-value', 'version', 'version must be a whole number');
  const headingKeys = ['statistics', 'description', 'effects', 'brief'];
  if (!isMapping(adapter.headings)) {
    error('bad-type', 'headings', 'headings must be a mapping');
  } else {
    for (const key of Object.keys(adapter.headings)) {
      if (!headingKeys.includes(key)) error('unknown-key', `headings.${key}`, `"${key}" is not a supported heading`);
    }
    for (const key of headingKeys) {
      if (key === 'brief' && adapter.headings[key] === undefined) continue;
      const field = adapter.headings[key];
      if (!isMapping(field)) {
        error('bad-type', `headings.${key}`, `headings.${key} must be a mapping`);
        continue;
      }
      for (const language of ['it', 'en']) {
        if (typeof field[language] !== 'string' || !field[language].trim()) error('bad-value', `headings.${key}.${language}`, `headings.${key}.${language} must be nonempty text`);
      }
      for (const language of Object.keys(field)) {
        if (!['it', 'en'].includes(language)) error('unknown-key', `headings.${key}.${language}`, `"${language}" is not a supported heading language`);
      }
    }
  }
  if (!['turn-based', 'none'].includes(adapter.encounters)) error('bad-value', 'encounters', 'encounters must be turn-based or none');
  if (adapter.turn_order !== undefined && !['initiative', 'alternating-sides'].includes(adapter.turn_order)) error('bad-value', 'turn_order', 'turn_order must be initiative or alternating-sides');
  if (adapter.battle_grid !== undefined) {
    if (!isMapping(adapter.battle_grid)) {
      error('bad-value', 'battle_grid', 'battle_grid must be a mapping with square and unit');
    } else {
      for (const key of Object.keys(adapter.battle_grid)) {
        if (!['square', 'unit'].includes(key)) error('unknown-key', `battle_grid.${key}`, `"${key}" is not a setting of battle_grid`);
      }
      if (!Number.isInteger(adapter.battle_grid.square) || adapter.battle_grid.square < 1) error('bad-value', 'battle_grid.square', 'battle_grid.square must be a positive whole number');
      if (!['ft', 'm'].includes(adapter.battle_grid.unit)) error('bad-value', 'battle_grid.unit', 'battle_grid.unit must be ft or m');
    }
  }
  if (!isMapping(adapter.progression) || typeof adapter.progression.method !== 'string' || !adapter.progression.method.trim()) error('bad-value', 'progression.method', 'progression.method must be nonempty text');
  if (!isMapping(adapter.creature_sheet) || !Array.isArray(adapter.creature_sheet.required)) {
    error('bad-type', 'creature_sheet.required', 'creature_sheet.required must be a list');
  } else {
    const ids = new Set();
    adapter.creature_sheet.required.forEach((field, index) => {
      const at = `creature_sheet.required[${index}]`;
      if (!isMapping(field)) { error('bad-type', at, `${at} must be a mapping`); return; }
      for (const key of ['id', 'label_it', 'label_en']) if (typeof field[key] !== 'string' || !field[key].trim()) error('bad-value', `${at}.${key}`, `${at}.${key} must be nonempty text`);
      if (typeof field.id === 'string') {
        if (ids.has(field.id)) error('duplicate-field-id', `${at}.id`, `field id ${field.id} is duplicated`);
        ids.add(field.id);
      }
    });
  }
  const checksProblem = checksFileProblem(adapter.checks, folder);
  if (checksProblem) error(checksProblem.code, 'checks', checksProblem.message);
  if (adapter.difficulty !== undefined) validateDifficulty(adapter.difficulty, folder, error);
  if (adapter.economy !== undefined) validateEconomy(adapter.economy, error);
  // Optional labels for the combat tracker: every label names a condition or duration of
  // this adapter and gives its Italian and English text.
  const validLabel = (field, label) => {
    if (!isMapping(label)) { error('bad-type', field, `${field} must be a mapping with it and en`); return; }
    for (const language of ['it', 'en']) {
      if (typeof label[language] !== 'string' || !label[language].trim()) error('bad-value', `${field}.${language}`, `${field}.${language} must be nonempty text`);
    }
    for (const language of Object.keys(label)) {
      if (!['it', 'en'].includes(language)) error('unknown-key', `${field}.${language}`, `"${language}" is not a supported label language`);
    }
  };
  if (adapter.condition_labels !== undefined) {
    if (!isMapping(adapter.condition_labels)) {
      error('bad-type', 'condition_labels', 'condition_labels must be a mapping');
    } else {
      const conditions = Array.isArray(adapter.conditions) ? adapter.conditions : [];
      for (const [id, label] of Object.entries(adapter.condition_labels)) {
        if (!conditions.includes(id)) error('bad-value', `condition_labels.${id}`, `${id} is not a condition of this adapter`);
        validLabel(`condition_labels.${id}`, label);
      }
    }
  }
  if (adapter.duration_labels !== undefined) {
    if (!isMapping(adapter.duration_labels)) {
      error('bad-type', 'duration_labels', 'duration_labels must be a mapping');
    } else {
      const durations = Array.isArray(adapter.condition_durations) ? adapter.condition_durations : [];
      for (const [id, label] of Object.entries(adapter.duration_labels)) {
        if (!durations.includes(id)) error('bad-value', `duration_labels.${id}`, `${id} is not a condition duration of this adapter`);
        validLabel(`duration_labels.${id}`, label);
      }
    }
  }
  // Headings of the tables whose rows are actions (attacks and abilities): a nonempty list of text.
  const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim() !== '');
  if (adapter.action_table !== undefined) {
    if (!Array.isArray(adapter.action_table)) {
      error('bad-type', 'action_table', 'action_table must be a list');
    } else if (adapter.action_table.length === 0 || !isTextList(adapter.action_table)) {
      error('bad-value', 'action_table', 'action_table must be a nonempty list of nonempty text');
    }
  }
  if (adapter.action_groups !== undefined) {
    if (!Array.isArray(adapter.action_groups)) {
      error('bad-type', 'action_groups', 'action_groups must be a list');
    } else {
      const groupIds = new Set();
      adapter.action_groups.forEach((group, index) => {
        const at = `action_groups[${index}]`;
        if (!isMapping(group)) { error('bad-type', at, `${at} must be a mapping`); return; }
        for (const key of Object.keys(group)) {
          if (!['id', 'timing', 'label', 'headings', 'markers'].includes(key)) error('unknown-key', `${at}.${key}`, `"${key}" is not a setting of an action group`);
        }
        if (typeof group.id !== 'string' || !group.id.trim()) {
          error('bad-value', `${at}.id`, `${at}.id must be nonempty text`);
        } else if (groupIds.has(group.id)) {
          error('bad-value', `${at}.id`, `action group ${group.id} is duplicated`);
        }
        if (typeof group.id === 'string') groupIds.add(group.id);
        if (!['own_turn', 'any_turn', 'others_turns'].includes(group.timing)) error('bad-value', `${at}.timing`, `${at}.timing must be own_turn, any_turn or others_turns`);
        validLabel(`${at}.label`, group.label);
        const headings = group.headings;
        if (!Array.isArray(headings) || headings.length === 0 || headings.some((heading) => typeof heading !== 'string' || !heading.trim())) {
          error('bad-value', `${at}.headings`, `${at}.headings must be a nonempty list of nonempty text`);
        }
        // Optional words that put a row of an action table in this group (see statSummary).
        if (group.markers !== undefined && !isTextList(group.markers)) {
          error('bad-value', `${at}.markers`, `${at}.markers must be a list of nonempty text`);
        }
      });
    }
  }
  // Optional attributes (the stats of the rules, with their dice and floor), the attributes each condition lowers, and the resource pools of the sides.
  if (adapter.attributes !== undefined) {
    if (!isMapping(adapter.attributes)) {
      error('bad-type', 'attributes', 'attributes must be a mapping');
    } else {
      for (const key of Object.keys(adapter.attributes)) {
        if (!['ids', 'dice', 'floor'].includes(key)) error('unknown-key', `attributes.${key}`, `"${key}" is not a setting of attributes`);
      }
      const { ids, dice, floor } = adapter.attributes;
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && SLUG_RE.test(id)) || new Set(ids).size !== ids.length) {
        error('bad-value', 'attributes.ids', 'attributes.ids must be a nonempty list of distinct lowercase slugs');
      }
      const diceValid = Array.isArray(dice) && dice.length > 0 && dice.every((die) => Number.isInteger(die) && die >= 2) && dice.every((die, index) => index === 0 || die > dice[index - 1]);
      if (!diceValid) error('bad-value', 'attributes.dice', 'attributes.dice must be a nonempty list of whole numbers of 2 or more, strictly increasing');
      if (!Number.isInteger(floor) || !Array.isArray(dice) || !dice.includes(floor)) error('bad-value', 'attributes.floor', 'attributes.floor must be one of attributes.dice');
    }
  }
  if (adapter.condition_effects !== undefined) {
    const at = 'condition_effects';
    if (!isMapping(adapter.condition_effects)) {
      error('bad-type', at, 'condition_effects must be a mapping');
    } else {
      const attributeIds = isMapping(adapter.attributes) && Array.isArray(adapter.attributes.ids) ? adapter.attributes.ids : null;
      const conditions = Array.isArray(adapter.conditions) ? adapter.conditions : [];
      if (attributeIds === null) error('bad-value', at, 'condition_effects needs attributes');
      for (const [condition, list] of Object.entries(adapter.condition_effects)) {
        const where = `condition_effects.${condition}`;
        if (!conditions.includes(condition)) error('bad-value', where, `${condition} is not a condition of this adapter`);
        if (attributeIds === null) continue;
        const listValid = Array.isArray(list) && list.length > 0 && list.every((id) => attributeIds.includes(id)) && new Set(list).size === list.length;
        if (!listValid) error('bad-value', where, `${where} must be a nonempty list of distinct attribute ids`);
      }
    }
  }
  if (adapter.pools !== undefined) {
    if (!Array.isArray(adapter.pools)) {
      error('bad-type', 'pools', 'pools must be a list');
    } else {
      const resourceIds = Array.isArray(adapter.resources) ? adapter.resources.filter(isMapping).map((resource) => resource.id) : [];
      const sides = ['pc', 'ally', 'enemy'];
      const poolIds = new Set();
      adapter.pools.forEach((pool, index) => {
        const at = `pools[${index}]`;
        if (!isMapping(pool)) { error('bad-type', at, `${at} must be a mapping`); return; }
        for (const key of Object.keys(pool)) {
          if (!['id', 'owner', 'label'].includes(key)) error('unknown-key', `${at}.${key}`, `"${key}" is not a setting of a pool`);
        }
        const idValid = typeof pool.id === 'string' && SLUG_RE.test(pool.id) && !poolIds.has(pool.id) && !resourceIds.includes(pool.id);
        if (!idValid) error('bad-value', `${at}.id`, `${at}.id must be a lowercase slug, unique among pools and not a resource id`);
        if (typeof pool.id === 'string') poolIds.add(pool.id);
        const owner = pool.owner;
        if (!Array.isArray(owner) || owner.length === 0 || !owner.every((side) => sides.includes(side)) || new Set(owner).size !== owner.length) {
          error('bad-value', `${at}.owner`, `${at}.owner must be a nonempty list of distinct sides: pc, ally, enemy`);
        }
        validLabel(`${at}.label`, pool.label);
      });
    }
  }
  if (!Array.isArray(adapter.do_not) || adapter.do_not.length === 0) error('bad-value', 'do_not', 'do_not must be a nonempty list');
  // Optional style of the atlas for this system (a style id; whether it is installed is checked by the atlas, not here).
  if (adapter.atlas_style !== undefined && (typeof adapter.atlas_style !== 'string' || !SLUG_RE.test(adapter.atlas_style))) {
    error('bad-value', 'atlas_style', 'atlas_style must be a style id of lowercase letters, digits and hyphens');
  }
  // Optional format of a check heading in a scene (format: it and en text, both required) and up to three examples of it.
  if (adapter.scene_check !== undefined) {
    const at = 'scene_check';
    if (!isMapping(adapter.scene_check)) {
      error('bad-type', at, 'scene_check must be a mapping with format and examples');
    } else {
      for (const key of Object.keys(adapter.scene_check)) {
        if (!['format', 'examples'].includes(key)) error('unknown-key', `${at}.${key}`, `"${key}" is not a setting of scene_check`);
      }
      const { format, examples } = adapter.scene_check;
      if (format === undefined) {
        error('bad-value', `${at}.format`, `${at}.format is required`);
      } else if (!isMapping(format)) {
        error('bad-type', `${at}.format`, `${at}.format must be a mapping with it and en`);
      } else {
        for (const language of ['it', 'en']) {
          if (typeof format[language] !== 'string' || !format[language].trim()) error('bad-value', `${at}.format.${language}`, `${at}.format.${language} must be nonempty text`);
        }
        for (const language of Object.keys(format)) {
          if (!['it', 'en'].includes(language)) error('unknown-key', `${at}.format.${language}`, `"${language}" is not a supported format language`);
        }
      }
      if (examples !== undefined) {
        if (!Array.isArray(examples)) {
          error('bad-type', `${at}.examples`, `${at}.examples must be a list of 1 to 3 texts`);
        } else {
          if (examples.length < 1 || examples.length > 3) error('bad-value', `${at}.examples`, `${at}.examples must list 1 to 3 examples`);
          examples.forEach((example, index) => {
            if (typeof example !== 'string' || !example.trim()) error('bad-value', `${at}.examples[${index}]`, `${at}.examples[${index}] must be nonempty text`);
          });
        }
      }
    }
  }
  // Optional miniature scale: the statistics row that holds the size, the height and base of each size, and the fallback.
  if (adapter.miniature_scale !== undefined) validateMiniatureScale(adapter.miniature_scale, error);
  return errors;
}

const MINIATURE_KEYS = ['size', 'sizes', 'fallback'];
const MINIATURE_SIZE_ROW_KEYS = ['id', 'label_it', 'label_en'];
const MINIATURE_ENTRY_KEYS = ['id', 'label_it', 'label_en', 'height_mm', 'base_mm'];
const MINIATURE_FALLBACK_KEYS = ['height_mm', 'base_mm'];

// Checks the optional miniature_scale block: each unknown key is refused, text is nonempty and measures are positive.
function validateMiniatureScale(scale, error) {
  const at = 'miniature_scale';
  const isText = (value) => typeof value === 'string' && value.trim() !== '';
  const isPositive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
  const refuseUnknown = (where, value, allowed) => {
    for (const key of Object.keys(value)) if (!allowed.includes(key)) error('unknown-key', `${where}.${key}`, `"${key}" is not a setting of ${where}`);
  };
  if (!isMapping(scale)) { error('bad-type', at, 'miniature_scale must be a mapping with size, sizes and fallback'); return; }
  refuseUnknown(at, scale, MINIATURE_KEYS);
  if (!isMapping(scale.size)) {
    error('bad-type', `${at}.size`, `${at}.size must be a mapping with id, label_it and label_en`);
  } else {
    refuseUnknown(`${at}.size`, scale.size, MINIATURE_SIZE_ROW_KEYS);
    for (const key of MINIATURE_SIZE_ROW_KEYS) if (!isText(scale.size[key])) error('bad-value', `${at}.size.${key}`, `${at}.size.${key} must be nonempty text`);
  }
  if (!Array.isArray(scale.sizes)) {
    error('bad-type', `${at}.sizes`, `${at}.sizes must be a list of sizes`);
  } else {
    if (scale.sizes.length === 0) error('bad-value', `${at}.sizes`, `${at}.sizes must list at least one size`);
    const ids = new Set();
    scale.sizes.forEach((entry, index) => {
      const where = `${at}.sizes[${index}]`;
      if (!isMapping(entry)) { error('bad-type', where, `${where} must be a mapping`); return; }
      refuseUnknown(where, entry, MINIATURE_ENTRY_KEYS);
      if (!isText(entry.id)) error('bad-value', `${where}.id`, `${where}.id must be nonempty text`);
      else if (ids.has(entry.id)) error('bad-value', `${where}.id`, `size id ${entry.id} is listed twice`);
      if (typeof entry.id === 'string') ids.add(entry.id);
      for (const key of ['label_it', 'label_en']) if (!isText(entry[key])) error('bad-value', `${where}.${key}`, `${where}.${key} must be nonempty text`);
      for (const key of ['height_mm', 'base_mm']) if (!isPositive(entry[key])) error('bad-value', `${where}.${key}`, `${where}.${key} must be a positive number`);
    });
  }
  if (scale.fallback === undefined) {
    error('bad-value', `${at}.fallback`, `${at}.fallback is required`);
  } else if (!isMapping(scale.fallback)) {
    error('bad-type', `${at}.fallback`, `${at}.fallback must be a mapping with height_mm and base_mm`);
  } else {
    refuseUnknown(`${at}.fallback`, scale.fallback, MINIATURE_FALLBACK_KEYS);
    for (const key of MINIATURE_FALLBACK_KEYS) if (!isPositive(scale.fallback[key])) error('bad-value', `${at}.fallback.${key}`, `${at}.fallback.${key} must be a positive number`);
  }
}
