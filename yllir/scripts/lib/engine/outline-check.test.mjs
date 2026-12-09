import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { outlineCheck, OUTLINE_FILE } from './outline-check.mjs';

const script = fileURLToPath(new URL('../../engine.mjs', import.meta.url));

const CAMPAIGN_YAML = `schema: 1

campaign:
  name: "Prova"
  slug: prova
  seed: seme.md

structure:
  - id: trama
    folder: Trama
    type: plot
  - id: cronaca
    folder: Cronaca
    type: chronicle
  - id: mondo
    folder: Mondo
    type: places
  - id: personaggi
    folder: Personaggi
    type: subjects
  - id: oggetti
    folder: Oggetti
    type: objects
  - id: storia
    folder: Storia
    type: free
  - id: appunti
    folder: Appunti
    type: notes
`;

/** A document: frontmatter lines, then a body. */
const page = (frontmatter, body) => ['---', ...frontmatter, '---', body, ''].join('\n');

/** Existing subjects of the world: a place and a character, both referable from the outline. */
const WORLD = {
  'Mondo/lago.md': page(['id: lago-grigio', 'kind: place', 'provenance: master'], '# Lago Grigio\n\nAcqua ferma.\n'),
  'Personaggi/lino.md': page(['id: lino-valdes', 'kind: character', 'provenance: master', 'status: alive'], '# Lino Valdes\n\nUn pescatore.\n'),
};

const VALID = [
  '# Contorno',
  '',
  '## Full',
  '',
  'Borgo Cenere | borgo-cenere | place | [lago-grigio] | rival-of:teodo-marr | Villaggio di minatori. | -',
  'Teodo Marr | teodo-marr | character | [borgo-cenere] | member-of:borgo-cenere, ally-of:lino-valdes | Mastro che governa il borgo. | -',
  '',
  '## Sketches',
  '',
  'Incendio della torre | incendio-torre | event | [borgo-cenere] | none | La torre brucia. | 312',
  'Oria Schizzo | oria-schizzo | character | [borgo-cenere] | none | Una giovane tessitrice. | -',
  '',
  '## Seed',
  '',
  'Il seme della campagna è qui, non è un contorno.',
  '',
].join('\n');

/** Creates a temporary campaign; `outline` is the file text, or null for no file, `extra` adds documents. */
function makeCampaign(t, outline, extra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-outline-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = { 'campaign.yaml': CAMPAIGN_YAML, ...WORLD, ...extra };
  if (outline !== null) files[OUTLINE_FILE] = outline;
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

/** The outline with one line replaced: `from` is the exact text of the line to change. */
const replaceLine = (from, to) => {
  assert.ok(VALID.includes(from), `fixture line not found: ${from}`);
  return VALID.replace(from, to);
};

/** Runs the check on an outline and asserts that one error matches `pattern`. */
function expectError(t, outline, pattern) {
  const result = outlineCheck(makeCampaign(t, outline));
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((error) => pattern.test(error)),
    `no error matching ${pattern}; got: ${JSON.stringify(result.errors)}`,
  );
  return result;
}

test('a valid outline passes and lists the full and sketch ids in order', (t) => {
  const result = outlineCheck(makeCampaign(t, VALID));
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.full, ['borgo-cenere', 'teodo-marr']);
  assert.deepEqual(result.sketches, ['incendio-torre', 'oria-schizzo']);
  assert.deepEqual(result.warnings, []);
});

test('a missing outline file is an error', (t) => {
  const result = outlineCheck(makeCampaign(t, null));
  assert.deepEqual(result, { ok: false, full: [], sketches: [], errors: [`${OUTLINE_FILE} not found`], warnings: [] });
});

test('a missing ## Full heading is an error', (t) => {
  const outline = ['## Sketches', '', 'Lago | lago-grigio | place | [] | none | Un lago. | -', ''].join('\n');
  expectError(t, outline, /no "## Full" heading/);
});

test('a missing ## Sketches heading is an error', (t) => {
  const outline = ['## Full', '', 'Lago | lago-grigio | place | [] | none | Un lago. | -', ''].join('\n');
  expectError(t, outline, /no "## Sketches" heading/);
});

test('an outline line before the first heading is an error', (t) => {
  const outline = ['Lago | lago-grigio | place | [] | none | Un lago. | -', '## Full', '- none', '## Sketches', '- none', ''].join('\n');
  expectError(t, outline, /line 1: outline line before/);
});

test('a line without exactly 7 fields is an error', (t) => {
  expectError(t, replaceLine('Oria Schizzo | oria-schizzo | character | [borgo-cenere] | none | Una giovane tessitrice. | -',
    'Oria Schizzo | oria-schizzo | character | [borgo-cenere] | none | Una giovane tessitrice.'), /line 11: 6 fields, expected 7/);
});

test('an empty title is an error', (t) => {
  expectError(t, replaceLine('Oria Schizzo | oria-schizzo', ' | oria-schizzo'), /oria-schizzo\): empty title/);
});

test('an empty id is an error', (t) => {
  expectError(t, replaceLine('Oria Schizzo | oria-schizzo', 'Oria Schizzo |  '), /line 11: empty id/);
});

test('an empty sentence is an error', (t) => {
  expectError(t, replaceLine('| Una giovane tessitrice. | -', '|  | -'), /oria-schizzo\): empty sentence/);
});

test('a kind outside the list is an error', (t) => {
  expectError(t, replaceLine('oria-schizzo | character |', 'oria-schizzo | sorcerer |'), /oria-schizzo\): kind "sorcerer" is not one of/);
});

test('a duplicate id among the outline lines is an error', (t) => {
  expectError(t, replaceLine('Oria Schizzo | oria-schizzo', 'Oria Schizzo | teodo-marr'), /teodo-marr\): duplicate id, first used on line 6/);
});

test('a location that is not a flow list is an error', (t) => {
  expectError(t, replaceLine('| [borgo-cenere] | none | Una', '| borgo-cenere | none | Una'), /oria-schizzo\): location "borgo-cenere" is not a flow list/);
});

test('a location id that is neither an outlined place nor a world place is an error', (t) => {
  expectError(t, replaceLine('| [borgo-cenere] | none | Una', '| [villaggio-ignoto] | none | Una'), /location "villaggio-ignoto" is not a place/);
});

test('a location that names an outlined subject of another kind is an error', (t) => {
  expectError(t, replaceLine('| [borgo-cenere] | none | Una', '| [teodo-marr] | none | Una'), /location "teodo-marr" is not a place/);
});

test('a relation that is not type:to is an error', (t) => {
  expectError(t, replaceLine('member-of:borgo-cenere, ally-of:lino-valdes', 'member-of borgo-cenere'), /relation "member-of borgo-cenere" is not type:to/);
});

test('a relation type outside the list is an error', (t) => {
  expectError(t, replaceLine('member-of:borgo-cenere, ally-of:lino-valdes', 'friend-of:borgo-cenere'), /relation type "friend-of" is not one of/);
});

test('a relation to an id that is neither outlined nor in the world is an error', (t) => {
  expectError(t, replaceLine('member-of:borgo-cenere, ally-of:lino-valdes', 'member-of:borgo-cenere, ally-of:fantasma'), /relation target "fantasma" is neither/);
});

test('an empty relations field is an error', (t) => {
  expectError(t, replaceLine('| member-of:borgo-cenere, ally-of:lino-valdes |', '|  |'), /teodo-marr\): relations is empty/);
});

test('a when that is not a number on an event is an error', (t) => {
  expectError(t, replaceLine('| [borgo-cenere] | none | La torre brucia. | 312', '| [borgo-cenere] | none | La torre brucia. | tardi'), /incendio-torre\): when "tardi" must be a number for an event/);
});

test('a when other than - on a non-event is an error', (t) => {
  expectError(t, replaceLine('| Una giovane tessitrice. | -', '| Una giovane tessitrice. | 12'), /oria-schizzo\): when must be - for kind character, found "12"/);
});

test('a missing sketches section gives the warning, and ok stays true', (t) => {
  const outline = VALID.replace(
    /## Sketches[\s\S]*?## Seed/,
    '## Sketches\n\n- none\n\n## Seed',
  );
  const result = outlineCheck(makeCampaign(t, outline));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.sketches, []);
  assert.ok(result.warnings.includes('no sketches in the outline: every subject is a full document'));
});

test('a character without a location is a warning, and ok stays true', (t) => {
  const outline = replaceLine('| [borgo-cenere] | member-of', '| [] | member-of');
  const result = outlineCheck(makeCampaign(t, outline));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.ok(result.warnings.some((w) => /teodo-marr\): character without a location/.test(w)));
});

test('the engine command prints the JSON result and exits 0 for a valid outline', (t) => {
  const root = makeCampaign(t, VALID);
  const result = spawnSync(process.execPath, [script, 'outline-check', root], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const out = JSON.parse(result.stdout.slice(0, result.stdout.lastIndexOf('\nexit:')));
  assert.equal(out.ok, true);
  assert.deepEqual(out.full, ['borgo-cenere', 'teodo-marr']);
});

test('the engine command exits 1 for an invalid outline', (t) => {
  const root = makeCampaign(t, replaceLine('| [borgo-cenere] | none | Una', '| [villaggio-ignoto] | none | Una'));
  const result = spawnSync(process.execPath, [script, 'outline-check', root], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.ok(result.stdout.trimEnd().endsWith('exit: 1'));
  const out = JSON.parse(result.stdout.slice(0, result.stdout.lastIndexOf('\nexit:')));
  assert.equal(out.ok, false);
  assert.ok(out.errors.some((error) => /villaggio-ignoto/.test(error)));
});

test('an outline id that exists as a full document is an error, and ok is false', (t) => {
  const outline = replaceLine('Oria Schizzo | oria-schizzo | character | [borgo-cenere] | none | Una giovane tessitrice. | -',
    'Lino Valdes | lino-valdes | character | [borgo-cenere] | none | Il pescatore. | -');
  const result = outlineCheck(makeCampaign(t, outline));
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.includes('line 11 (lino-valdes): id "lino-valdes" already exists in the campaign as a full document; reference it, do not outline it'),
    JSON.stringify(result.errors),
  );
});

test('an outline id that exists as a sketch is a warning, and ok stays true', (t) => {
  const sketch = page(['id: oria-schizzo', 'kind: character', 'provenance: master', 'sketch: true'], '# Oria\n\nSchizzo.\n');
  const result = outlineCheck(makeCampaign(t, VALID, { 'Personaggi/oria.md': sketch }));
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  assert.deepEqual(result.errors, []);
  assert.ok(
    result.warnings.includes('line 11 (oria-schizzo): id "oria-schizzo" already exists in the campaign as a sketch; expanding it belongs to write-document, not to this outline'),
    JSON.stringify(result.warnings),
  );
});

test('an outline id that is new to the campaign gives neither an error nor a warning about existing ids', (t) => {
  const result = outlineCheck(makeCampaign(t, VALID));
  assert.equal(result.ok, true);
  assert.equal(result.errors.some((e) => /already exists/.test(e)), false);
  assert.equal(result.warnings.some((w) => /already exists/.test(w)), false);
});
