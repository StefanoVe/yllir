import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyCharactersField, findCharactersFields, removeCharactersField, removeCharactersFields, scanCharacters } from './characters-field.mjs';
import { complete } from '../../migrations/characters-field-v1/complete.mjs';
import { detect } from '../../migrations/characters-field-v1/deterministic.mjs';

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const CAMPAIGN = [
  'name: Test',
  'structure:',
  '  - id: trama',
  '    folder: Trama',
  '    type: plot',
  '  - id: personaggi',
  '    folder: Personaggi',
  '    type: subjects',
  '',
].join('\n');

const SCENE = 'Trama/s1/Eventi/scena.md';
// From Trama/s1/Eventi/ to Personaggi/: three levels up.
const KAEL_LINK = '[Kael](../../../Personaggi/kael.md)';
const YSOLDE_LINK = '[Ysolde](../../../Personaggi/ysolde.md)';

const SHEET = (id) => `---\nid: ${id}\nkind: character\nprovenance: master\n---\n\n# ${id}\n\nTesto.\n`;

/** A campaign with two character sheets (kael, ysolde) and the given scene files (relative path -> text). */
function campaign(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-characters-field-'));
  roots.push(root);
  const all = {
    'campaign.yaml': CAMPAIGN,
    'Personaggi/kael.md': SHEET('kael'),
    'Personaggi/ysolde.md': SHEET('ysolde'),
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const read = (root, rel = SCENE) => fs.readFileSync(path.join(root, rel), 'utf8');

const COMMENT_LINKED_FLOW = `<!-- yllir
id: s-one
provenance: master
characters: [kael]
-->

Kael ${KAEL_LINK} climbs the ladder.
`;
const COMMENT_LINKED_FLOW_EXPECTED = `<!-- yllir
id: s-one
provenance: master
-->

Kael ${KAEL_LINK} climbs the ladder.
`;

test('a scene whose characters are all linked loses the field and nothing else', () => {
  const root = campaign({ [SCENE]: COMMENT_LINKED_FLOW });
  const result = applyCharactersField(root);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.changed, [SCENE]);
  assert.deepEqual(result.errors, []);
  assert.equal(read(root), COMMENT_LINKED_FLOW_EXPECTED);
});

test('an unlinked id keeps the field: the scene is pending and reported with its unlinked id and sheet', () => {
  const text = `<!-- yllir\nid: s-one\ncharacters: [kael, ysolde]\n-->\n\nKael ${KAEL_LINK} climbs. Ysolde waits.\n`;
  const root = campaign({ [SCENE]: text });
  const result = applyCharactersField(root);
  assert.equal(result.status, 'pending');
  assert.deepEqual(result.changed, []);
  assert.equal(read(root), text);
  const scan = scanCharacters(root);
  assert.equal(scan.status, 'pending');
  assert.equal(scan.scenes.length, 1);
  assert.equal(scan.scenes[0].file, SCENE);
  assert.deepEqual(scan.scenes[0].unlinked, [{ id: 'ysolde', sheet: 'Personaggi/ysolde.md' }]);
  assert.equal(scan.scenes[0].readable, true);
});

test('a character named in plain text does not count as linked, and an unknown id has no sheet', () => {
  const text = '<!-- yllir\nid: s-one\ncharacters: [kael, ghost]\n-->\n\nKael climbs. The ghost waits.\n';
  const root = campaign({ [SCENE]: text });
  const scan = scanCharacters(root);
  assert.deepEqual(scan.scenes[0].unlinked, [
    { id: 'kael', sheet: 'Personaggi/kael.md' },
    { id: 'ghost', sheet: null },
  ]);
});

test('the block list form is removed with its items', () => {
  const block = `<!-- yllir\nid: s-block\ncharacters:\n  - kael\n  - ysolde\nprovenance: master\n-->\n\n${KAEL_LINK} and ${YSOLDE_LINK} talk.\n`;
  const root = campaign({ [SCENE]: block });
  assert.equal(applyCharactersField(root).status, 'complete');
  assert.equal(read(root), `<!-- yllir\nid: s-block\nprovenance: master\n-->\n\n${KAEL_LINK} and ${YSOLDE_LINK} talk.\n`);
});

test('the dashes form is handled and its delimiters stay as they are', () => {
  const text = `---\nid: s-dash\ncharacters: [kael]\nprovenance: master\n---\n\n${KAEL_LINK} waits.\n`;
  const root = campaign({ [SCENE]: text });
  assert.equal(applyCharactersField(root).status, 'complete');
  assert.equal(read(root), `---\nid: s-dash\nprovenance: master\n---\n\n${KAEL_LINK} waits.\n`);
});

test('a character linked only in the master-only block counts as linked', () => {
  const text = `<!-- yllir\nid: s-master\ncharacters: [kael]\n-->\n\nThe lamp burns.\n\n<!-- master -->\nKael is ${KAEL_LINK} the traitor.\n<!-- /master -->\n`;
  const root = campaign({ [SCENE]: text });
  const result = applyCharactersField(root);
  assert.equal(result.status, 'complete');
  assert.equal(read(root), text.replace('characters: [kael]\n', ''));
});

test('a scene without the field is not touched and not reported', () => {
  const text = `<!-- yllir\nid: s-none\nprovenance: master\n-->\n\nNo one ${KAEL_LINK} here.\n`;
  const root = campaign({ [SCENE]: text });
  const result = applyCharactersField(root);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.changed, []);
  assert.equal(read(root), text);
  assert.equal(detect(root), false);
});

test('a CRLF scene keeps its line endings everywhere else', () => {
  const text = `<!-- yllir\r\nid: s-crlf\r\ncharacters: [kael]\r\n-->\r\n\r\n${KAEL_LINK} waits.\r\n`;
  const root = campaign({ [SCENE]: text });
  assert.equal(applyCharactersField(root).status, 'complete');
  assert.equal(read(root), `<!-- yllir\r\nid: s-crlf\r\n-->\r\n\r\n${KAEL_LINK} waits.\r\n`);
});

test('running twice changes nothing the second time', () => {
  const root = campaign({ [SCENE]: COMMENT_LINKED_FLOW });
  applyCharactersField(root);
  const once = read(root);
  const again = applyCharactersField(root);
  assert.equal(again.status, 'complete');
  assert.deepEqual(again.changed, []);
  assert.equal(read(root), once);
});

test('a dry run reports the change and writes nothing', () => {
  const root = campaign({ [SCENE]: COMMENT_LINKED_FLOW });
  const result = applyCharactersField(root, { dryRun: true });
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.changed, [SCENE]);
  assert.equal(read(root), COMMENT_LINKED_FLOW);
});

test('detect and complete follow the field: pending while a scene keeps it', () => {
  const root = campaign({ [SCENE]: `<!-- yllir\nid: s-one\ncharacters: [ysolde]\n-->\n\nNobody links.\n` });
  assert.equal(detect(root), true);
  assert.equal(complete(root).status, 'pending');
  assert.equal(complete(root).errors[0].file, SCENE);
  applyCharactersField(root);
  assert.equal(detect(root), true);
  const cleaned = campaign({ [SCENE]: COMMENT_LINKED_FLOW });
  assert.equal(complete(cleaned).status, 'pending');
  applyCharactersField(cleaned);
  assert.equal(complete(cleaned).status, 'complete');
  assert.equal(detect(cleaned), false);
});

test('the removal of one scene refuses an unlinked id unless the master dropped it', () => {
  const text = `<!-- yllir\nid: s-one\ncharacters: [kael, ysolde]\n-->\n\nKael ${KAEL_LINK} climbs.\n`;
  const root = campaign({ [SCENE]: text });
  const refused = removeCharactersField(root, SCENE);
  assert.equal(refused.status, 'pending');
  assert.deepEqual(refused.unlinked, ['ysolde']);
  assert.equal(read(root), text);
  const dropped = removeCharactersField(root, SCENE, { dropUnlinked: true });
  assert.equal(dropped.status, 'removed');
  assert.deepEqual(dropped.changed, [SCENE]);
  assert.equal(read(root), `<!-- yllir\nid: s-one\n-->\n\nKael ${KAEL_LINK} climbs.\n`);
  assert.equal(removeCharactersField(root, SCENE).status, 'not-present');
});

test('a file that is not a scene is refused', () => {
  const root = campaign({ 'Personaggi/notes.md': `<!-- yllir\ncharacters: [kael]\n-->\n` });
  const result = removeCharactersField(root, 'Personaggi/notes.md');
  assert.equal(result.status, 'failed');
  assert.equal(result.errors[0].code, 'not-a-scene');
  assert.equal(read(root, 'Personaggi/notes.md'), `<!-- yllir\ncharacters: [kael]\n-->\n`);
});

test('the field is found in both forms and a list with a quoted item is read', () => {
  const fields = findCharactersFields(`<!-- yllir\nid: x\ncharacters: ["kael", 'ysolde']\n-->\n`);
  assert.deepEqual(fields.map((f) => f.ids), [['kael', 'ysolde']]);
  assert.deepEqual(findCharactersFields('<!-- yllir\nid: x\n'), [], 'an unclosed block has no readable field');
  assert.equal(removeCharactersFields('<!-- yllir\nid: x\n-->\nbody\n'), '<!-- yllir\nid: x\n-->\nbody\n');
});
