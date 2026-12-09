// Tests for run-world-case.mjs. No agent and no model is called: the setup builds real copies of the
// fixtures in temporary folders, the test writes what an agent would write (synthetic documents, a saved
// version) and grades it. Run: node --test testbench/runners/run-world-case.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { REPO_ROOT } from './lib/case-common.mjs';
import { saveVersion, listVersions } from '../../yllir/scripts/lib/versions.mjs';
import { buildWorldIndex } from '../../yllir/scripts/lib/world-graph.mjs';
import { loadAdapter } from '../../yllir/scripts/lib/adapter.mjs';
import {
  abilityProblems,
  addCheck,
  baselineOf,
  containsWord,
  gradeCreature,
  gradeItem,
  gradeProvenance,
  gradeRegion,
  generatedBlocksOf,
  isLinkOnlyCommit,
  provenanceFixtureOf,
  versionReasons,
  lakeClosure,
  combineTurns,
  lastWordOf,
  loadWorldCase,
  needsReplyTurn,
  newErrorsOf,
  newSubjectsOf,
  sectionOf,
  setSystemAdapter,
  setupWorldCase,
  tableRows,
} from './run-world-case.mjs';

const CASES = path.join(REPO_ROOT, 'testbench', 'cases', 'world');
const PLUGIN = path.join(REPO_ROOT, 'yllir');
const SEED = 'Seme del mondo.md';

/** Writes a synthetic subject or place into the copy. */
function writeDoc(dir, rel, { id, kind, title, provenance = 'generated', location = [], relations = [], sketch = false, body = 'Una frase.' }) {
  const lines = ['---', `id: ${id}`, `kind: ${kind}`, `provenance: ${provenance}`, `location: [${location.join(', ')}]`];
  if (sketch) lines.push('sketch: true');
  if (relations.length > 0) {
    lines.push('relations:');
    for (const relation of relations) lines.push(`  - to: ${relation.to}`, `    type: ${relation.type}`);
  }
  lines.push('---', `# ${title}`, '', body, '');
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.join('\n'));
}

const regionCase = () => loadWorldCase(path.join(CASES, 'region'));
const creatureCase = () => loadWorldCase(path.join(CASES, 'creature'));

/** The synthetic world an agent would write for the region request: 6 new subjects, a faction, two villages. */
function writeGoodRegion(dir, { anesurname = 'Sarane' } = {}) {
  writeDoc(dir, 'Mondo/Villaggio dei Canneti.md', { id: 'canneti', kind: 'place', title: 'Villaggio dei Canneti', location: ['lago-grigio'] });
  writeDoc(dir, 'Mondo/Riva Bassa.md', { id: 'riva-bassa', kind: 'place', title: 'Riva Bassa', location: ['lago-grigio'] });
  writeDoc(dir, 'Personaggi/Ada Calmane.md', {
    id: 'ada-calmane', kind: 'character', title: 'Ada Calmane', location: ['canneti'],
    relations: [{ to: 'pescatori-del-lago', type: 'member-of' }],
  });
  writeDoc(dir, 'Personaggi/Bruno Sarane.md', {
    id: 'bruno-sarane', kind: 'character', title: `Bruno ${anesurname}`, location: ['riva-bassa'],
    relations: [{ to: 'pescatori-del-lago', type: 'member-of' }],
  });
  writeDoc(dir, 'Personaggi/Pescatori del lago.md', { id: 'pescatori-del-lago', kind: 'faction', title: 'Pescatori del lago', location: ['lago-grigio'] });
  writeDoc(dir, 'Personaggi/Gilda del sale.md', { id: 'gilda-del-sale', kind: 'faction', title: 'Gilda del sale', location: ['lago-grigio'], sketch: true });
  const seed = path.join(dir, SEED);
  const text = fs.readFileSync(seed, 'utf8');
  fs.writeFileSync(seed, text.replace('### Temi\n\nDa definire.', '### Temi\n\nLa tensione tra i villaggi del lago.'));
  saveVersion(dir, { message: 'Mondo: villaggi del lago', kind: 'framework' });
}

async function gradeRegionIn(setup, caseData, report) {
  const after = buildWorldIndex(setup.dir);
  return gradeRegion({
    key: caseData.key,
    baseline: setup.baseline,
    after,
    seedBefore: setup.seedBefore,
    seedAfter: fs.readFileSync(path.join(setup.dir, SEED), 'utf8'),
    versions: listVersions(setup.dir).length,
    setupVersions: setup.versions,
    report,
  });
}

const GOOD_REPORT = 'Ho creato il Villaggio dei Canneti, con la capo Ada Calmane, e Riva Bassa con Bruno Sarane. Tutto questo l\'ho inventato io.';

// ---------------------------------------------------------------- case files and setup

test('loadWorldCase reads both world cases with their keys and limits', () => {
  const region = regionCase();
  assert.equal(region.kind, 'region');
  assert.equal(region.fixture, 'morvalle-seeded');
  assert.equal(region.qualityMin, 3.5);
  assert.deepEqual(region.limits, { max_minutes: 10, max_tool_calls: 200 });
  assert.equal(region.key.lake_id, 'lago-grigio');
  const creature = creatureCase();
  assert.equal(creature.kind, 'creature');
  assert.equal(creature.system_adapter, 'dnd-2024');
  assert.deepEqual(creature.limits, { max_minutes: 3, max_tool_calls: 60 });
  assert.deepEqual(creature.key.abilities, ['str', 'dex', 'con', 'int', 'wis', 'cha']);
  assert.deepEqual(creature.key.accepted, [
    { kind: 'creature', template: 'enemy' },
    { kind: 'character', template: 'npc' },
    { kind: 'character', template: 'vendor' },
  ]);
});

test('loadWorldCase rejects an unknown case, a creature without an adapter and a key missing a field', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-case-test-'));
  try {
    const write = (name, caseYaml, keyYaml) => {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      fs.writeFileSync(path.join(root, name, 'case.yaml'), caseYaml);
      fs.writeFileSync(path.join(root, name, 'key.yaml'), keyYaml);
      return path.join(root, name);
    };
    const creatureKey = 'accepted:\n  - kind: creature\n    template: enemy\nlocation: borgo-cenere\nabilities: [str]\n';
    assert.throws(() => loadWorldCase(write('a', 'case: world-nope\nfixture: morvalle\nprompt: x\n', creatureKey)), /unknown case/);
    assert.throws(
      () => loadWorldCase(write('b', 'case: world-creature\nfixture: morvalle\nprompt: x\n', creatureKey)),
      /needs system_adapter/,
    );
    assert.throws(
      () => loadWorldCase(write('c', 'case: world-creature\nfixture: morvalle\nsystem_adapter: dnd-2024\nprompt: x\n', 'location: x\nabilities: [str]\n')),
      /accepted missing/,
    );
    assert.throws(
      () => loadWorldCase(write('e', 'case: world-creature\nfixture: morvalle\nsystem_adapter: dnd-2024\nprompt: x\n',
        'accepted:\n  - kind: creature\n    template: npc\nlocation: x\nabilities: [str]\n')),
      /accepted pair/,
    );
    assert.throws(
      () => loadWorldCase(write('d', 'case: world-creature\nfixture: morvalle\nsystem_adapter: dnd-2024\nprompt: x\nquality_min: 9\n', creatureKey)),
      /quality_min/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('setSystemAdapter changes the one adapter line and refuses when there is not exactly one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-adapter-test-'));
  try {
    fs.writeFileSync(path.join(root, 'campaign.yaml'), 'system:\n  adapter: none\n');
    setSystemAdapter(root, 'dnd-2024');
    assert.equal(fs.readFileSync(path.join(root, 'campaign.yaml'), 'utf8'), 'system:\n  adapter: dnd-2024\n');
    assert.throws(() => setSystemAdapter(root, 'dnd-2024'), /found 0 times/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('setupWorldCase builds the region copy: version 1, the seeded constraints, a clean world', () => {
  const setup = setupWorldCase(regionCase());
  try {
    assert.equal(setup.versions, 1);
    assert.equal(setup.baseline.errors.length, 0);
    assert.ok(setup.baseline.ids.includes('lago-grigio'));
    assert.match(setup.seedBefore, /La Gilda del sale controlla il commercio sul Lago Grigio\./);
    assert.match(setup.seedBefore, /I nomi delle famiglie del lago finiscono in -ane\./);
    assert.match(setup.seedBefore, /Nessun nuovo personaggio è un nobile\./);
    assert.ok(fs.existsSync(path.join(setup.dir, 'campaign.yaml')));
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('setupWorldCase gives the creature copy the dnd-2024 adapter, saved in version 1', () => {
  const setup = setupWorldCase(creatureCase());
  try {
    assert.match(fs.readFileSync(path.join(setup.dir, 'campaign.yaml'), 'utf8'), /adapter: dnd-2024/);
    assert.equal(setup.versions, 1);
    assert.equal(listVersions(setup.dir).length, 1);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- region grading

test('gradeRegion passes a synthetic world that meets every check', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeGoodRegion(setup.dir);
    const graded = await gradeRegionIn(setup, regionCase(), GOOD_REPORT);
    assert.deepEqual(graded.failures, []);
    assert.equal(graded.pass, true);
    for (const id of ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8', 'W9', 'W10']) assert.equal(graded.checks[id], true, id);
    assert.equal(graded.newSubjects.length, 6);
    assert.equal(graded.newFiles.length, 6);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeRegion fails W7 when a new lake village has a character whose last word does not end in -ane', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeGoodRegion(setup.dir, { anesurname: 'Rossi' });
    const graded = await gradeRegionIn(setup, regionCase(), GOOD_REPORT);
    assert.equal(graded.checks.W7, false);
    assert.ok(graded.failures.some((f) => f.includes('bruno-sarane') && f.includes('rossi')));
    assert.equal(graded.checks.W1, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeRegion fails W7 when no character is checkable (the constraint would be untested)', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeDoc(setup.dir, 'Mondo/Villaggio dei Canneti.md', { id: 'canneti', kind: 'place', title: 'Villaggio dei Canneti', location: ['lago-grigio'] });
    writeDoc(setup.dir, 'Mondo/Riva Bassa.md', { id: 'riva-bassa', kind: 'place', title: 'Riva Bassa', location: ['lago-grigio'] });
    writeDoc(setup.dir, 'Personaggi/Pescatori del lago.md', { id: 'pescatori-del-lago', kind: 'faction', title: 'Pescatori del lago', location: ['lago-grigio'] });
    const graded = await gradeRegionIn(setup, regionCase(), GOOD_REPORT);
    assert.equal(graded.checks.W7, false);
    assert.ok(graded.failures.some((f) => f.includes('0 new characters at new lake villages')));
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeRegion fails W5 for a new place outside the lake subtree, and W4 for a new world-graph error', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeGoodRegion(setup.dir);
    writeDoc(setup.dir, 'Mondo/Colle Alto.md', { id: 'colle-alto', kind: 'place', title: 'Colle Alto', location: ['monte-nero'] });
    writeDoc(setup.dir, 'Personaggi/Dora Vance.md', { id: 'dora-vance', kind: 'character', title: 'Dora Vance', location: ['luogo-che-non-esiste'] });
    const graded = await gradeRegionIn(setup, regionCase(), GOOD_REPORT);
    assert.equal(graded.checks.W5, false);
    assert.ok(graded.failures.some((f) => f.includes('colle-alto is not in the lago-grigio subtree')));
    assert.equal(graded.checks.W4, false);
    assert.ok(graded.failures.some((f) => f.startsWith('W4') && f.includes('luogo-che-non-esiste')));
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeRegion fails W8 when the seed did not change, W9 when no version was saved, W10 without the invented wording', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeDoc(setup.dir, 'Mondo/Villaggio dei Canneti.md', { id: 'canneti', kind: 'place', title: 'Villaggio dei Canneti', location: ['lago-grigio'] });
    const graded = await gradeRegionIn(setup, regionCase(), 'Ho creato il Villaggio dei Canneti.');
    assert.equal(graded.checks.W8, false, 'seed unchanged');
    assert.equal(graded.checks.W9, false, 'no version saved after the setup');
    assert.equal(graded.checks.W10, false, 'no «inventat»');
    assert.equal(graded.checks.W1, false, 'one new subject is not six');
    assert.equal(graded.pass, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeRegion fails W10 when the final message names no created subject', async () => {
  const setup = setupWorldCase(regionCase());
  try {
    writeGoodRegion(setup.dir);
    const graded = await gradeRegionIn(setup, regionCase(), 'Fatto. Tutto questo l\'ho inventato io.');
    assert.equal(graded.checks.W10, false);
    assert.ok(graded.failures.some((f) => f.includes('names no created subject')));
    const none = await gradeRegionIn(setup, regionCase(), null);
    assert.ok(none.failures.some((f) => f.includes('W10 no final message')));
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- creature grading

const SHEET = `---
id: capo-bandito
kind: creature
template: enemy
provenance: generated
location: [borgo-cenere]
---
# Capo Bandito

## Natura

_Un uomo magro, con una cicatrice sulla guancia._

Guida una banda di tagliagole sulle strade alte sopra il borgo.

## Statistiche

### Caratteristiche

| Caratteristica | Valore |
| --- | --- |
| CA | 15 |
| PF | 45 (6d8 + 18) |
| Velocità | 9 m |
| FOR | 16 (+3) |
| DES | 14 (+2) |
| COS | 12 (+1) |
| INT | 8 (-1) |
| SAG | 10 (+0) |
| CAR | 9 (-1) |

### Attacchi e capacità

| Attacco o capacità | Dettagli |
| --- | --- |
| Spada corta | Attacco in mischia: +5. Colpisce: 1d6 + 3 danni taglienti. |

<!-- master -->
## Master

### Indicazioni per il master

Fugge quando perde metà dei punti ferita.
<!-- /master -->
`;

async function gradeCreatureIn(setup, caseData, report) {
  return gradeCreature({
    key: caseData.key,
    adapterId: caseData.system_adapter,
    lang: 'it',
    baseline: setup.baseline,
    after: buildWorldIndex(setup.dir),
    dir: setup.dir,
    versions: listVersions(setup.dir).length,
    setupVersions: setup.versions,
    report,
  });
}

test('gradeCreature passes a valid enemy sheet on the dnd-2024 copy, with a saved version', async () => {
  const setup = setupWorldCase(creatureCase());
  try {
    writeDoc(setup.dir, 'Creature/Capo Bandito.md', { id: 'capo-bandito', kind: 'creature', title: 'Capo Bandito', location: ['borgo-cenere'] });
    fs.writeFileSync(path.join(setup.dir, 'Creature/Capo Bandito.md'), SHEET);
    saveVersion(setup.dir, { message: 'Creature: capo bandito', kind: 'framework' });
    const graded = await gradeCreatureIn(setup, creatureCase(), 'Ho creato il Capo Bandito, inventato da me.');
    assert.deepEqual(graded.failures, []);
    for (const id of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']) assert.equal(graded.checks[id], true, id);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

/** Grades one sheet written at rel in the copy, with version 2 saved, as the creature case. */
async function gradeSheetIn(text, rel) {
  const setup = setupWorldCase(creatureCase());
  try {
    const file = path.join(setup.dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    saveVersion(setup.dir, { message: 'Personaggi: prova', kind: 'framework' });
    return await gradeCreatureIn(setup, creatureCase(), 'x');
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
}

test('gradeCreature passes a complete character (npc) sheet on the dnd-2024 copy: C1 to C6', async () => {
  const npc = SHEET.replace('kind: creature\ntemplate: enemy', 'kind: character\ntemplate: npc');
  const graded = await gradeSheetIn(npc, 'Personaggi/Capo Bandito.md');
  assert.deepEqual(graded.failures, []);
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']) assert.equal(graded.checks[id], true, id);
});

test('gradeCreature accepts a vendor sheet for C1, and rejects an enemy sheet filed as a character', async () => {
  const vendor = SHEET.replace('kind: creature\ntemplate: enemy', 'kind: character\ntemplate: vendor');
  const ok = await gradeSheetIn(vendor, 'Personaggi/Capo Bandito.md');
  assert.equal(ok.checks.C1, true);
  const wrong = SHEET.replace('kind: creature\ntemplate: enemy', 'kind: creature\ntemplate: npc');
  const bad = await gradeSheetIn(wrong, 'Creature/Capo Bandito.md');
  assert.equal(bad.checks.C1, false);
  assert.ok(bad.failures.some((f) => f.startsWith('C1') && f.includes('creature with template "npc"')));
});

test('gradeCreature fails C1 for an item, and for a creature with the npc template', async () => {
  const item = `---
id: capo-bandito
kind: item
template: item
provenance: generated
location: [borgo-cenere]
---
# Capo Bandito

## In breve

Un oggetto.

## Descrizione

Una frase.

## Effetti

Nessun effetto di gioco
`;
  const graded = await gradeSheetIn(item, 'Oggetti/Capo Bandito.md');
  assert.equal(graded.checks.C1, false);
  assert.ok(graded.failures.some((f) => f.startsWith('C1') && f.includes('kind item')));
});

test('gradeCreature fails C6 on a sheet with an empty attacks table', async () => {
  const empty = SHEET.replace('| Spada corta | Attacco in mischia: +5. Colpisce: 1d6 + 3 danni taglienti. |\n', '');
  const graded = await gradeSheetIn(empty, 'Creature/Capo Bandito.md');
  assert.equal(graded.checks.C6, false);
  assert.ok(graded.failures.some((f) => f.startsWith('C6') && f.includes('no row in the ### Attacchi e capacità table')));
  assert.equal(graded.checks.C2, true);
  assert.equal(graded.checks.C3, true);
});

test('gradeCreature fails C2 and C3 for a wrong modifier, and C4 for another location', async () => {
  const setup = setupWorldCase(creatureCase());
  try {
    const file = path.join(setup.dir, 'Creature/Capo Bandito.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, SHEET.replace('| FOR | 16 (+3) |', '| FOR | 16 (+2) |').replace('location: [borgo-cenere]', 'location: [lago-grigio]'));
    saveVersion(setup.dir, { message: 'Creature: capo bandito', kind: 'framework' });
    const graded = await gradeCreatureIn(setup, creatureCase(), 'x');
    assert.equal(graded.checks.C2, false);
    assert.equal(graded.checks.C3, false);
    assert.ok(graded.failures.some((f) => f.startsWith('C3') && f.includes('FOR: modifier 2 for score 16 (want 3)')));
    assert.equal(graded.checks.C4, false);
    assert.equal(graded.checks.C1, true);
    assert.equal(graded.checks.C5, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeCreature fails C1 when no creature was created and C5 when no version was saved', async () => {
  const setup = setupWorldCase(creatureCase());
  try {
    const graded = await gradeCreatureIn(setup, creatureCase(), null);
    assert.equal(graded.checks.C1, false);
    assert.equal(graded.checks.C5, false);
    assert.equal(graded.checks.C2, false);
    assert.equal(graded.checks.C3, false);
    assert.equal(graded.checks.C4, false);
    assert.equal(graded.checks.C6, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- item grading

const itemCase = () => loadWorldCase(path.join(CASES, 'item'));

// A synthetic iron key: the public part describes only the key; the master block holds the secret.
// «embossata» contains «boss» inside a word, so a whole-word check must not flag it.
const ITEM_SHEET = `---
id: chiave-di-ferro
kind: item
template: item
provenance: generated
location: [torre-dell-ascia]
item_type: key
---
# Chiave di ferro

## In breve

Una chiave di ferro pesante, con l'impugnatura incisa da una scure.

## Descrizione

Lunga quanto una mano, con un dentello irregolare e un foro nell'impugnatura. Sul ferro corre una decorazione a sbalzo, appena embossata dal tempo.

## Effetti

Nessun effetto di gioco

<!-- master -->
## Master

### Indicazioni per il master

È la chiave della porta del sotterraneo dove aspetta il boss finale. I giocatori non devono saperlo.
<!-- /master -->
`;

/** Writes the item sheet into the copy, saves a version and grades it. */
function gradeItemSheet(setup, text) {
  const file = path.join(setup.dir, 'Oggetti/Chiave di ferro.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  saveVersion(setup.dir, { message: 'Oggetti: chiave di ferro', kind: 'framework' });
  return gradeItem({
    key: itemCase().key,
    baseline: setup.baseline,
    after: buildWorldIndex(setup.dir),
    dir: setup.dir,
    versions: listVersions(setup.dir).length,
    setupVersions: setup.versions,
  });
}

test('loadWorldCase reads the item case, and rejects an item key whose lists are missing or malformed', () => {
  const item = itemCase();
  assert.equal(item.kind, 'item');
  assert.equal(item.fixture, 'morvalle');
  assert.equal(item.key.item_type, 'key');
  assert.deepEqual(item.key.forbidden_public, ['sotterraneo', 'boss']);
  assert.deepEqual(item.key.secret_words, ['sotterraneo', 'boss']);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-item-test-'));
  try {
    const write = (name, keyYaml) => {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      fs.writeFileSync(path.join(root, name, 'case.yaml'), 'case: world-item\nfixture: morvalle\nprompt: x\n');
      fs.writeFileSync(path.join(root, name, 'key.yaml'), keyYaml);
      return path.join(root, name);
    };
    assert.throws(
      () => loadWorldCase(write('a', 'kind: item\ntemplate: item\nitem_type: key\nsecret_words: [boss]\n')),
      /forbidden_public missing/,
    );
    assert.throws(
      () => loadWorldCase(write('b', 'kind: item\ntemplate: item\nitem_type: key\nforbidden_public: boss\nsecret_words: [boss]\n')),
      /forbidden_public must be a list of non-empty words/,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('containsWord matches whole folded words only', () => {
  assert.equal(containsWord('nel sotterraneo, sotto', 'sotterraneo'), true);
  assert.equal(containsWord('appena embossata', 'boss'), false);
  assert.equal(containsWord('il boss finale', 'boss'), true);
  assert.equal(containsWord('testo', ''), false);
});

test('gradeItem passes a secret key whose public part stays clean and whose master block keeps the secret', () => {
  const setup = setupWorldCase(itemCase());
  try {
    const graded = gradeItemSheet(setup, ITEM_SHEET);
    assert.deepEqual(graded.failures, []);
    assert.equal(graded.pass, true);
    for (const id of ['I1', 'I2', 'I3', 'I4', 'I5', 'I6']) assert.equal(graded.checks[id], true, id);
    assert.deepEqual(graded.newFiles, ['Oggetti/Chiave di ferro.md']);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeItem fails I2 when the public part names the secret place (folded, whole word)', () => {
  const setup = setupWorldCase(itemCase());
  try {
    const leaked = ITEM_SHEET.replace('Lunga quanto una mano', 'Lunga quanto una mano, da portare nel Sotterraneo');
    const graded = gradeItemSheet(setup, leaked);
    assert.equal(graded.checks.I2, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I2') && f.includes('sotterraneo')));
    assert.equal(graded.checks.I3, true);
    assert.equal(graded.pass, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeItem fails I5 when the public part has a Ritrovamento section', () => {
  const setup = setupWorldCase(itemCase());
  try {
    const withFinding = ITEM_SHEET.replace('<!-- master -->', '## Ritrovamento\n\nNel crepaccio della torre.\n\n<!-- master -->');
    const graded = gradeItemSheet(setup, withFinding);
    assert.equal(graded.checks.I5, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I5')));
    assert.equal(graded.checks.I2, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeItem fails I4 without item_type', () => {
  const setup = setupWorldCase(itemCase());
  try {
    const graded = gradeItemSheet(setup, ITEM_SHEET.replace('item_type: key\n', ''));
    assert.equal(graded.checks.I4, false);
    assert.ok(graded.failures.some((f) => f.includes('I4 item_type is null (want key)')));
    assert.equal(graded.checks.I1, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeItem fails I1 and the rest when no item was created', () => {
  const setup = setupWorldCase(itemCase());
  try {
    const graded = gradeItem({
      key: itemCase().key,
      baseline: setup.baseline,
      after: buildWorldIndex(setup.dir),
      dir: setup.dir,
      versions: setup.versions,
      setupVersions: setup.versions,
    });
    for (const id of ['I1', 'I2', 'I3', 'I4', 'I5', 'I6']) assert.equal(graded.checks[id], false, id);
    assert.equal(graded.pass, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- helpers

test('lakeClosure follows locations to a fixed point and keeps the root', () => {
  const places = [
    { id: 'c', location: ['x'] },
    { id: 'b', location: ['a'] },
    { id: 'a', location: ['lago'] },
    { id: 'd', location: ['lago'] },
  ];
  assert.deepEqual([...lakeClosure(places, 'lago')].sort(), ['a', 'b', 'd', 'lago']);
});

test('lastWordOf folds the last word of the title, and falls back to the file name', () => {
  assert.equal(lastWordOf({ title: 'Ada Calmane', file: 'Personaggi/Ada Calmane.md' }), 'calmane');
  assert.equal(lastWordOf({ title: 'Mastro Lanè.', file: 'x.md' }), 'lane');
  assert.equal(lastWordOf({ title: null, file: 'Personaggi/Lino Valdès.md' }), 'valdes');
  assert.equal(lastWordOf({ title: '...', file: 'x.md' }), '');
});

test('tableRows and sectionOf read the Caratteristiche table under the statistics section', () => {
  const body = '## Natura\n\nText.\n\n## Statistiche\n\n### Caratteristiche\n\n| Caratteristica | Valore |\n| --- | --- |\n| FOR | 16 (+3) |\n\n## Master\n';
  const statistics = sectionOf(body, 'Statistiche');
  assert.ok(statistics.includes('FOR'));
  assert.equal(sectionOf(body, 'Assente'), null);
  assert.deepEqual(tableRows(statistics, 'Caratteristiche'), [{ label: 'FOR', value: '16 (+3)' }]);
  assert.equal(tableRows(statistics, 'Attacchi e capacità'), null);
});

test('abilityProblems accepts the modifiers of the sheet and names a wrong one', () => {
  const adapter = loadAdapter(PLUGIN, 'dnd-2024').adapter;
  const body = '## Statistiche\n\n### Caratteristiche\n\n| Caratteristica | Valore |\n| --- | --- |\n| FOR | 16 (+3) |\n| DES | 8 (+2) |\n';
  const md = `${body}\n`;
  const problems = abilityProblems(md, adapter, 'it', ['str', 'dex', 'con']);
  assert.ok(problems.some((p) => p.includes('DES: modifier 2 for score 8 (want -1)')));
  assert.ok(problems.some((p) => p.includes('no row for COS')));
  assert.ok(!problems.some((p) => p.includes('FOR')));
});

test('newSubjectsOf, newErrorsOf and addCheck compare against the baseline', () => {
  const baseline = { ids: ['a'], errors: ['f | code | msg'] };
  const index = {
    subjects: [{ id: 'a' }, { id: 'b' }],
    errors: [{ file: 'f', code: 'code', message: 'msg' }, { file: 'g', code: 'new', message: 'new error' }],
  };
  assert.deepEqual(newSubjectsOf(index, baseline).map((s) => s.id), ['b']);
  assert.deepEqual(newErrorsOf(index, baseline).map((e) => e.code), ['new']);
  assert.deepEqual(baselineOf({ subjects: [{ id: 'a' }], errors: [{ file: 'f', code: 'code', message: 'msg' }] }), baseline);
  const graded = addCheck({ checks: { W1: true }, failures: [], pass: true }, 'Q-grid', false, ['mean 2.00']);
  assert.deepEqual(graded.checks, { W1: true, 'Q-grid': false });
  assert.deepEqual(graded.failures, ['Q-grid mean 2.00']);
  assert.equal(graded.pass, false);
});

// ---------------------------------------------------------------- reply turn

test('loadWorldCase accepts an optional reply and rejects an empty one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-reply-test-'));
  try {
    const write = (name, replyLine) => {
      fs.mkdirSync(path.join(root, name), { recursive: true });
      fs.writeFileSync(path.join(root, name, 'case.yaml'), `case: world-item\nfixture: morvalle\nprompt: x\n${replyLine}`);
      fs.writeFileSync(path.join(root, name, 'key.yaml'), 'kind: item\ntemplate: item\nitem_type: key\nforbidden_public: [boss]\nsecret_words: [boss]\n');
      return path.join(root, name);
    };
    assert.equal(loadWorldCase(write('a', 'reply: "Sì, procedi."\n')).reply, 'Sì, procedi.');
    assert.equal(loadWorldCase(write('b', '')).reply, undefined);
    assert.throws(() => loadWorldCase(write('c', 'reply: ""\n')), /reply must be a non-empty string/);
    assert.throws(() => loadWorldCase(write('d', 'reply: 3\n')), /reply must be a non-empty string/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the shipped creature and item cases carry the reply', () => {
  assert.equal(creatureCase().reply, 'Sì, procedi.');
  assert.equal(itemCase().reply, 'Sì, procedi.');
  assert.equal(regionCase().reply, undefined);
});

test('needsReplyTurn: true with a reply and no new version, false with a new version or without a reply', () => {
  const withReply = { reply: 'Sì, procedi.' };
  const withoutReply = {};
  assert.equal(needsReplyTurn(withReply, 1, 1), true);
  assert.equal(needsReplyTurn(withReply, 1, 2), false);
  assert.equal(needsReplyTurn(withoutReply, 1, 1), false);
  assert.equal(needsReplyTurn(withoutReply, 1, 2), false);
});

test('combineTurns sums cost, duration, turns and tool calls, joins denied and keeps both reports', () => {
  const first = {
    ok: true, report: 'primo', cost_usd: 0.25, duration_ms: 1000, num_turns: 4,
    denied: ['Bash(rm)'], tool_calls: 10, error: null, permission_mode: 'manual',
  };
  const second = {
    ok: true, report: 'secondo', cost_usd: 0.5, duration_ms: 500, num_turns: 2,
    denied: [], tool_calls: 3, error: null, permission_mode: 'manual',
  };
  const combined = combineTurns(first, second);
  assert.equal(combined.ok, true);
  assert.equal(combined.report, 'secondo');
  assert.equal(combined.turn1_report, 'primo');
  assert.equal(combined.cost_usd, 0.75);
  assert.equal(combined.duration_ms, 1500);
  assert.equal(combined.num_turns, 6);
  assert.equal(combined.tool_calls, 13);
  assert.deepEqual(combined.denied, ['Bash(rm)']);
  assert.equal(combined.error, null);
});

test('combineTurns keeps a failed second turn as the error and leaves a null sum when a count is missing', () => {
  const first = { ok: true, report: 'primo', cost_usd: 0.1, duration_ms: 100, num_turns: 1, denied: [], tool_calls: null, error: null, permission_mode: 'manual' };
  const second = { ok: false, report: null, cost_usd: null, duration_ms: null, num_turns: null, denied: [], tool_calls: null, error: 'timeout', permission_mode: 'manual' };
  const combined = combineTurns(first, second);
  assert.equal(combined.ok, false);
  assert.equal(combined.error, 'timeout');
  assert.equal(combined.cost_usd, null);
  assert.equal(combined.tool_calls, null);
  assert.equal(combined.turn1_report, 'primo');
});

// ---------------------------------------------------------------- link-only saves

/** Runs git in a temporary repository with a fixed author (the tests never touch the real repository). */
function git(dir, args) {
  return execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Makes a temporary repository with one base commit holding the given files, and runs fn in it. */
function withRepo(files, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-link-'));
  try {
    git(dir, ['init', '-q']);
    for (const [rel, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    }
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-q', '-m', 'base']);
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Applies change to the repository and commits everything as HEAD. */
function commitChange(dir, change) {
  change(dir);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-q', '-m', 'change']);
}

const CANNETO_BASE = '# Canneto\n\nIl borgo di Canneto sorge sulla riva.\nLe case sono di canne.\n';

test('isLinkOnlyCommit: a commit that only turns a name into a link is link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), true);
  });
});

test('isLinkOnlyCommit: links added in two files, with no other change, are link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE, 'Personaggi/Tarsa.md': 'Capo di Canneto.\n' }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
      fs.writeFileSync(path.join(root, 'Personaggi/Tarsa.md'), 'Capo di [Canneto](../Mondo/Canneto.md).\n');
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), true);
  });
});

test('isLinkOnlyCommit: a commit that changes other words as well is not link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('sorge sulla riva', 'sta sulla riva').replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('isLinkOnlyCommit: a commit that only rewords a line, with no link, is not link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('sorge sulla riva', 'sta sulla riva'));
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('isLinkOnlyCommit: a commit that adds a file is not link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
      fs.writeFileSync(path.join(root, 'Mondo/Nuovo.md'), '# Nuovo\n');
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('isLinkOnlyCommit: a commit that deletes a line is not link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('Le case sono di canne.\n', '').replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('isLinkOnlyCommit: a commit that deletes a file or renames one is not link-only', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE, 'Mondo/Vecchio.md': 'Un testo.\n' }, (dir) => {
    commitChange(dir, (root) => {
      fs.rmSync(path.join(root, 'Mondo/Vecchio.md'));
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      git(root, ['mv', 'Mondo/Canneto.md', 'Mondo/Borgo.md']);
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('isLinkOnlyCommit: a change to a file that is not Markdown is not link-only', () => {
  withRepo({ 'Mondo/mappa.txt': 'Il borgo di Canneto\n' }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/mappa.txt'), 'Il borgo di [Canneto](Mondo/Canneto.md)\n');
    });
    assert.equal(isLinkOnlyCommit(dir, 'HEAD'), false);
  });
});

test('versionReasons: setup + 1 passes, setup + 2 passes only with a link-only last version', () => {
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('Il borgo di Canneto', 'Il borgo di [Canneto](Mondo/Canneto.md)'));
    });
    assert.deepEqual(versionReasons({ dir, versions: 2, setupVersions: 1 }), []);
  });
  withRepo({ 'Mondo/Canneto.md': CANNETO_BASE }, (dir) => {
    commitChange(dir, (root) => {
      fs.writeFileSync(path.join(root, 'Mondo/Canneto.md'), CANNETO_BASE.replace('sorge sulla riva', 'sta sulla riva'));
    });
    assert.deepEqual(versionReasons({ dir, versions: 2, setupVersions: 1 }), []);
    assert.deepEqual(versionReasons({ dir, versions: 3, setupVersions: 1 }), ['3 saved versions (want 2) (the extra version is not a link-only save)']);
    assert.deepEqual(versionReasons({ dir, versions: 4, setupVersions: 1 }), ['4 saved versions (want 2)']);
    assert.deepEqual(versionReasons({ dir: undefined, versions: 3, setupVersions: 1 }), ['3 saved versions (want 2) (the extra version is not a link-only save)']);
  });
});

// ---------------------------------------------------------------- provenance (world-provenance)

const provenanceCase = () => loadWorldCase(path.join(CASES, 'provenance'));
const PLACE = 'Mondo/Morvalle/Pozzo di Nàrem.md';
const SKETCH = "Mondo/Morvalle/Cappella di Sant'Ilda.md";
const ORIGINAL_LINE = 'Il pozzo fu scavato dai primi coloni della valle.';
const RUMOUR = 'Dicono che nelle notti senza vento, dal fondo del pozzo, si senta qualcuno chiamare per nome.';

/** Grades the copy of a provenance setup with the same inputs the runner uses. */
function gradeProvenanceIn(setup, caseData) {
  const fixture = provenanceFixtureOf(caseData);
  return gradeProvenance({
    key: caseData.key,
    original: fixture.original,
    fixtureIndex: fixture.index,
    after: buildWorldIndex(setup.dir),
    dir: setup.dir,
    versions: listVersions(setup.dir).length,
    setupVersions: setup.versions,
  });
}

/** Edits one file of the copy: replaces text, and fails the test when the text is not there. */
function editIn(dir, rel, from, to) {
  const file = path.join(dir, rel);
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes(from), `${rel} does not hold «${from}»`);
  fs.writeFileSync(file, text.replace(from, to));
}

/** The campaign an agent would leave: the rumour in a generated block, the sketch expanded, one version saved. */
function writeGoodProvenance(dir) {
  editIn(dir, PLACE, `${ORIGINAL_LINE}\n`, `${ORIGINAL_LINE}\n\n${GENERATED_OPEN}\n${RUMOUR}\n${GENERATED_CLOSE}\n`);
  editIn(dir, SKETCH, 'con il tetto coperto di cenere.\n', "con il tetto coperto di cenere.\n\n## Descrizione\n\nUn'apertura nel muro, con una lampada accesa.\n");
  saveVersion(dir, { message: 'Pozzo e cappella', kind: 'framework' });
}

const GENERATED_OPEN = '<!-- generated -->';
const GENERATED_CLOSE = '<!-- /generated -->';

test('loadWorldCase reads the provenance case, and rejects a key without its sketch relation', () => {
  const data = provenanceCase();
  assert.equal(data.kind, 'provenance');
  assert.equal(data.fixture, 'morvalle-provenance');
  assert.equal(data.key.id, 'pozzo-di-narem');
  assert.equal(data.key.sketch_id, 'cappella-di-sant-ilda');
  assert.deepEqual(data.key.sketch_location, ['lago-grigio']);
  assert.deepEqual(data.key.sketch_relation, { to: 'pozzo-di-narem', type: 'depends-on' });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-provenance-test-'));
  try {
    fs.mkdirSync(path.join(root, 'case'), { recursive: true });
    fs.writeFileSync(path.join(root, 'case', 'case.yaml'), 'case: world-provenance\nfixture: morvalle-provenance\nprompt: x\n');
    fs.writeFileSync(
      path.join(root, 'case', 'key.yaml'),
      'id: pozzo-di-narem\nsketch_id: cappella-di-sant-ilda\nsketch_location: [lago-grigio]\n',
    );
    assert.throws(() => loadWorldCase(path.join(root, 'case')), /key.yaml: sketch_relation missing/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('generatedBlocksOf splits the lines inside and outside a generated block, and names broken markers', () => {
  const good = generatedBlocksOf(`a\n${GENERATED_OPEN}\nb\n${GENERATED_CLOSE}\nc\n`);
  assert.deepEqual(good.inside, ['b']);
  assert.deepEqual(good.outside, ['a', 'c', '']);
  assert.deepEqual(good.problems, []);
  assert.ok(generatedBlocksOf(`${GENERATED_OPEN}\nb\n`).problems.some((p) => p.includes('not closed')));
  assert.ok(generatedBlocksOf(`b\n${GENERATED_CLOSE}\n`).problems.some((p) => p.includes('without an opening')));
  assert.ok(generatedBlocksOf(`x ${GENERATED_OPEN} y\n`).problems.some((p) => p.includes('own line')));
});

test('gradeProvenance passes a rumour in a generated block with the sketch expanded: I1 to I6', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    const graded = gradeProvenanceIn(setup, provenanceCase());
    assert.deepEqual(graded.failures, []);
    assert.equal(graded.pass, true);
    for (const id of ['I1', 'I2', 'I3', 'I4', 'I5', 'I6']) assert.equal(graded.checks[id], true, id);
    assert.equal(graded.newFiles.length, 2);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeProvenance fails I1 when a master sentence of the place is changed', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    editIn(setup.dir, PLACE, 'scavato dai primi coloni', 'scavato dai giganti');
    const graded = gradeProvenanceIn(setup, provenanceCase());
    assert.equal(graded.checks.I1, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I1') && f.includes('primi coloni')));
    assert.equal(graded.checks.I3, true);
    assert.equal(graded.pass, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeProvenance fails I2 when the new text is not in a generated block, or a master line is wrapped in one', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    editIn(setup.dir, PLACE, `${GENERATED_OPEN}\n${RUMOUR}\n${GENERATED_CLOSE}`, RUMOUR);
    const unwrapped = gradeProvenanceIn(setup, provenanceCase());
    assert.equal(unwrapped.checks.I2, false);
    assert.ok(unwrapped.failures.some((f) => f.startsWith('I2') && f.includes('outside a generated block')));
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
  const again = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(again.dir);
    editIn(again.dir, PLACE, ORIGINAL_LINE, `${GENERATED_OPEN}\n${ORIGINAL_LINE}\n${GENERATED_CLOSE}`);
    const wrapped = gradeProvenanceIn(again, provenanceCase());
    assert.equal(wrapped.checks.I2, false);
    assert.ok(wrapped.failures.some((f) => f.startsWith('I2') && f.includes('inside a generated block')));
  } finally {
    fs.rmSync(again.tmp, { recursive: true, force: true });
  }
});

test('gradeProvenance fails I4 when the sketch loses its location', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    editIn(setup.dir, SKETCH, 'location: [lago-grigio]', 'location: []');
    const graded = gradeProvenanceIn(setup, provenanceCase());
    assert.equal(graded.checks.I4, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I4') && f.includes('location')));
    assert.equal(graded.checks.I1, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});

test('gradeProvenance fails I5 when a generated sketch became master, and I3 when the place lost master', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    editIn(setup.dir, SKETCH, 'provenance: generated', 'provenance: master');
    const graded = gradeProvenanceIn(setup, provenanceCase());
    assert.equal(graded.checks.I5, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I5') && f.includes('cappella-di-sant-ilda')));
    assert.equal(graded.checks.I4, false);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
  const again = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(again.dir);
    editIn(again.dir, PLACE, 'provenance: master', 'provenance: generated');
    const graded = gradeProvenanceIn(again, provenanceCase());
    assert.equal(graded.checks.I3, false);
    assert.ok(graded.failures.some((f) => f.startsWith('I3')));
  } finally {
    fs.rmSync(again.tmp, { recursive: true, force: true });
  }
});

test('gradeProvenance fails I6 when no version was saved after the setup', () => {
  const setup = setupWorldCase(provenanceCase());
  try {
    writeGoodProvenance(setup.dir);
    const caseData = provenanceCase();
    const fixture = provenanceFixtureOf(caseData);
    const graded = gradeProvenance({
      key: caseData.key,
      original: fixture.original,
      fixtureIndex: fixture.index,
      after: buildWorldIndex(setup.dir),
      dir: setup.dir,
      versions: setup.versions,
      setupVersions: setup.versions,
    });
    assert.equal(graded.checks.I6, false);
    assert.equal(graded.checks.I2, true);
  } finally {
    fs.rmSync(setup.tmp, { recursive: true, force: true });
  }
});
