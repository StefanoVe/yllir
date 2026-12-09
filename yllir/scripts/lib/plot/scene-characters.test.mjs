import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  sceneCharacters,
  sceneCharactersFromText,
  isCharacterSubject,
  resolveLinkedSheet,
} from './scene-characters.mjs';
import { buildWorldIndex } from '../world-graph.mjs';

const CAMPAIGN = [
  'name: Test',
  'structure:',
  '  - id: trama',
  '    folder: Trama',
  '    type: plot',
  '  - id: personaggi',
  '    folder: Personaggi',
  '    type: subjects',
  '  - id: luoghi',
  '    folder: Mondo',
  '    type: places',
  '  - id: oggetti',
  '    folder: Oggetti',
  '    type: objects',
  '',
].join('\n');

const SCENE = 'Trama/s1/scena.md';

/** Creates a temporary campaign with the given files (relative path -> content). */
function makeCampaign(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-scene-characters-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const all = { 'campaign.yaml': CAMPAIGN, ...files };
  for (const [rel, content] of Object.entries(all)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

/** A character sheet (kind character). */
function character(id) {
  return `---\nid: ${id}\nkind: character\nprovenance: master\n---\n\n# ${id}\n\nTesto.\n`;
}

/** A place sheet. */
function place(id) {
  return `---\nid: ${id}\nkind: place\nprovenance: master\n---\n\n# ${id}\n\nTesto.\n`;
}

/** An item sheet. */
function item(id) {
  return `---\nid: ${id}\nkind: item\nprovenance: master\n---\n\n# ${id}\n\nTesto.\n`;
}

/** A scene file with the given body. */
function scene(body) {
  return `---\nid: s1-scena\nprovenance: master\n---\n\n# Scena\n\n${body}\n`;
}

const BOB = 'Personaggi/bob.md';
const ANNA = 'Personaggi/anna.md';
const PORTO = 'Mondo/porto.md';
const SPADA = 'Oggetti/spada.md';
const BOB_LINK = '../../Personaggi/bob.md';
const ANNA_LINK = '../../Personaggi/anna.md';

test('a character linked once is returned once', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [SCENE]: scene(`Arriva [Bob](${BOB_LINK}) al porto.`),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['bob']);
});

test('a character linked twice appears once, in link order', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [ANNA]: character('anna'),
    [SCENE]: scene(
      `[Anna](${ANNA_LINK}) parla.\n\n- [Bob](${BOB_LINK}) risponde.\n- [Anna](${ANNA_LINK}) se ne va.`,
    ),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['anna', 'bob']);
});

test('place and item links are ignored', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [PORTO]: place('porto'),
    [SPADA]: item('spada'),
    [SCENE]: scene(`Al [porto](../../Mondo/porto.md) [Bob](${BOB_LINK}) brandisce la [spada](../../Oggetti/spada.md).`),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['bob']);
});

test('a character named in plain text but not linked is not counted', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [SCENE]: scene('Bob arriva al porto, e anche Bob parla.'),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), []);
});

test('a link in the master-only block is excluded by default and included with includeMaster', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [ANNA]: character('anna'),
    [SCENE]: scene(
      `[Anna](${ANNA_LINK}) parla.\n\n<!-- master -->\n## Master\n\nSegreto: [Bob](${BOB_LINK}) e il traditore.\n<!-- /master -->`,
    ),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['anna']);
  assert.deepEqual(sceneCharacters(root, SCENE, { includeMaster: true }), ['anna', 'bob']);
});

test('a link with a #anchor still counts', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [SCENE]: scene(`Vedi [Bob](${BOB_LINK}#aspetto) per i dettagli.`),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['bob']);
});

test('a URL link is ignored', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [SCENE]: scene('Vedi [Bob](https://example.com/Personaggi/bob.md).'),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), []);
});

test('an unreadable scene file gives an empty list', (t) => {
  const root = makeCampaign(t, { [BOB]: character('bob') });
  assert.deepEqual(sceneCharacters(root, 'Trama/s1/mancante.md'), []);
});

test('an npc template sheet counts, and so does kind character', (t) => {
  const npc = `---\nid: guardia\ntemplate: npc\nprovenance: master\n---\n\n# Guardia\n\nTesto.\n`;
  const root = makeCampaign(t, {
    'Personaggi/guardia.md': npc,
    [BOB]: character('bob'),
    [SCENE]: scene(`[Guardia](../../Personaggi/guardia.md) e [Bob](${BOB_LINK}).`),
  });
  assert.deepEqual(sceneCharacters(root, SCENE), ['guardia', 'bob']);
  assert.equal(isCharacterSubject(root, { id: 'guardia', kind: null, file: 'Personaggi/guardia.md' }), true);
  assert.equal(isCharacterSubject(root, { id: 'bob', kind: 'character', file: BOB }), true);
  assert.equal(isCharacterSubject(root, { id: 'porto', kind: 'place', file: PORTO }), false);
});

test('sceneCharactersFromText reads the given text instead of the file', (t) => {
  const root = makeCampaign(t, { [BOB]: character('bob') });
  const text = scene(`[Bob](${BOB_LINK})`);
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text), ['bob']);
});

test('a prebuilt index gives the same ids as the index built from disk', (t) => {
  const root = makeCampaign(t, {
    [BOB]: character('bob'),
    [ANNA]: character('anna'),
    [SCENE]: scene(`[Anna](${ANNA_LINK}) e [Bob](${BOB_LINK}).`),
  });
  const text = scene(`[Anna](${ANNA_LINK}) e [Bob](${BOB_LINK}).`);
  const index = buildWorldIndex(root);
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text), ['anna', 'bob']);
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text, { index }), ['anna', 'bob']);
  assert.deepEqual(sceneCharacters(root, SCENE, { index }), ['anna', 'bob']);
});

test('a prebuilt index is used as given, not the disk', (t) => {
  const root = makeCampaign(t, { [BOB]: character('bob') });
  const text = scene(`[Bob](${BOB_LINK})`);
  // The disk says the sheet is 'bob'; the given index renames it, so the result follows the index.
  const renamed = { subjects: [{ id: 'bob-rinominato', kind: 'character', file: BOB }] };
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text, { index: renamed }), ['bob-rinominato']);
  // An index that does not list the character gives no id, even though the sheet exists on disk.
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text, { index: { subjects: [] } }), []);
  assert.deepEqual(sceneCharactersFromText(root, SCENE, text), ['bob']);
});

test('resolveLinkedSheet ignores URLs, absolute paths and paths outside the campaign', (t) => {
  const root = makeCampaign(t, { [BOB]: character('bob') });
  assert.equal(resolveLinkedSheet(root, SCENE, 'https://example.com/a.md'), null);
  assert.equal(resolveLinkedSheet(root, SCENE, '/etc/passwd.md'), null);
  assert.equal(resolveLinkedSheet(root, SCENE, '../../../fuori.md'), null);
  assert.equal(resolveLinkedSheet(root, SCENE, '#solo-ancora'), null);
  assert.equal(resolveLinkedSheet(root, SCENE, BOB_LINK), BOB);
});
