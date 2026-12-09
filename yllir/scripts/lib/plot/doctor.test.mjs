import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unreachableNodes, forgottenCharacters } from './doctor.mjs';

const CAMPAIGN = [
  'name: Test',
  'structure:',
  '  - id: trama',
  '    folder: Trama',
  '    type: plot',
  '  - id: cronaca',
  '    folder: Cronaca',
  '    type: chronicle',
  '  - id: personaggi',
  '    folder: Personaggi',
  '    type: subjects',
  '  - id: luoghi',
  '    folder: Mondo',
  '    type: places',
  '',
].join('\n');

/** Creates a temporary campaign with the given files (relative path -> content). */
function makeCampaign(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-doctor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const all = { 'campaign.yaml': CAMPAIGN, 'Cronaca/cronaca.md': chronicle([]), ...files };
  for (const [rel, content] of Object.entries(all)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

/** A session main file in its own folder. */
function session(id, dependsOn) {
  return `---\nid: ${id}\ndepends_on: [${dependsOn.join(', ')}]\narc: Arco\n---\n\n# ${id}\n\nTesto.\n`;
}

/** An event file in the Eventi folder of its session. */
function event(id, sessionId, dependsOn, extra = '') {
  return `---\nid: ${id}\nsession: ${sessionId}\ndepends_on: [${dependsOn.join(', ')}]\n${extra}---\n\n# ${id}\n\nTesto.\n`;
}

/** A chronicle page listing the played sessions. */
function chronicle(played, body = '') {
  return `---\nid: cronaca-1\nplayed: [${played.join(', ')}]\nprovenance: played\n---\n\n# Cronaca\n\n${body}\n`;
}

/** A character sheet. */
function character(id, extra = '') {
  return `---\nid: ${id}\nkind: character\nprovenance: master\n${extra}---\n\n# ${id}\n\nTesto.\n`;
}

/** Shorthand for a plain document in a folder with no metadata beyond the id. */
function place(id, body) {
  return `---\nid: ${id}\nkind: place\nprovenance: master\n---\n\n# ${id}\n\n${body}\n`;
}

test('a missing dependency is listed with the missing id', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': session('a', ['ghost']),
  });
  assert.deepEqual(unreachableNodes(root), [
    { id: 'a', file: 'Trama/a/a.md', kind: 'session', reason: 'missing-dependency', via: ['ghost'] },
  ]);
});

test('a missing event dependency is listed as an event', (t) => {
  const root = makeCampaign(t, {
    'Trama/s1/s1.md': session('s1', []),
    'Trama/s1/Eventi/e1.md': event('e1', 's1', ['ghost-event']),
  });
  assert.deepEqual(unreachableNodes(root), [
    { id: 'e1', file: 'Trama/s1/Eventi/e1.md', kind: 'event', reason: 'missing-dependency', via: ['ghost-event'] },
  ]);
});

test('a two-node cycle lists both nodes with the cycle as via', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': session('a', ['b']),
    'Trama/b/b.md': session('b', ['a']),
  });
  assert.deepEqual(unreachableNodes(root), [
    { id: 'a', file: 'Trama/a/a.md', kind: 'session', reason: 'cycle', via: ['a', 'b'] },
    { id: 'b', file: 'Trama/b/b.md', kind: 'session', reason: 'cycle', via: ['a', 'b'] },
  ]);
});

test('a node that depends on the cycle is unreachable through the cycle', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': session('a', ['b']),
    'Trama/b/b.md': session('b', ['a']),
    'Trama/c/c.md': session('c', ['b']),
  });
  const result = unreachableNodes(root);
  assert.deepEqual(
    result.map((r) => [r.id, r.reason, r.via]),
    [
      ['a', 'cycle', ['a', 'b']],
      ['b', 'cycle', ['a', 'b']],
      ['c', 'depends-on-unreachable', ['b']],
    ],
  );
});

test('a played node with a missing dependency is not listed', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': session('a', ['ghost']),
    'Cronaca/cronaca.md': chronicle(['a']),
  });
  assert.deepEqual(unreachableNodes(root), []);
});

test('a clean plot has no unreachable nodes', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': session('a', []),
    'Trama/b/b.md': session('b', ['a']),
    'Trama/b/Eventi/e1.md': event('e1', 'b', []),
    'Trama/b/Eventi/e2.md': event('e2', 'b', ['e1']),
  });
  assert.deepEqual(unreachableNodes(root), []);
});

test('a character linked from an event body is not forgotten', (t) => {
  const root = makeCampaign(t, {
    'Trama/s1/s1.md': session('s1', []),
    'Trama/s1/Eventi/e1.md': '---\nid: e1\nsession: s1\ndepends_on: []\n---\n\n# e1\n\nIncontro con [Teodo](../../../Personaggi/teodo.md).\n',
    'Personaggi/teodo.md': character('teodo'),
  });
  assert.deepEqual(forgottenCharacters(root), []);
});

test('a character named only in a legacy characters field is forgotten', (t) => {
  const root = makeCampaign(t, {
    'Trama/s1/s1.md': session('s1', []),
    'Trama/s1/Eventi/e1.md': event('e1', 's1', [], 'characters: [teodo]\n'),
    'Personaggi/teodo.md': character('teodo'),
  });
  assert.deepEqual(forgottenCharacters(root), [
    { id: 'teodo', title: 'teodo', file: 'Personaggi/teodo.md', sketch: false },
  ]);
});

test('a character linked from a chronicle page is not forgotten', (t) => {
  const root = makeCampaign(t, {
    'Cronaca/2026-01-01.md': chronicle([], 'Incontro con [Teodo](../Personaggi/teodo.md).'),
    'Personaggi/teodo.md': character('teodo'),
  });
  assert.deepEqual(forgottenCharacters(root), []);
});

test('a character referenced only from a place sheet is forgotten', (t) => {
  const root = makeCampaign(t, {
    'Mondo/borgo.md': place('borgo', 'Qui vive [Teodo](../Personaggi/teodo.md).'),
    'Personaggi/teodo.md': character('teodo'),
  });
  assert.deepEqual(forgottenCharacters(root), [
    { id: 'teodo', title: 'teodo', file: 'Personaggi/teodo.md', sketch: false },
  ]);
});

test('a sketch character that nothing mentions is forgotten with sketch true', (t) => {
  const root = makeCampaign(t, {
    'Personaggi/schizzo.md': character('schizzo', 'sketch: true\n'),
  });
  assert.deepEqual(forgottenCharacters(root), [
    { id: 'schizzo', title: 'schizzo', file: 'Personaggi/schizzo.md', sketch: true },
  ]);
});

// ---------------------------------------------------------------- group prerequisites

const SEASONS_FIXTURE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..', '..', '..', '..', 'testbench', 'fixtures', 'plot-seasons', 'campaign',
);
const STAGIONE_2_MAIN = 'Stagioni/Stagione 2/Stagione 2.md';
const CHAPTER_1 = 'Stagioni/Stagione 1/Capitolo 1/Capitolo 1.md';

/** A temporary copy of the plot-seasons campaign, changed by edit(root, replaceInFile). */
function seasonsCampaign(t, edit = () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-doctor-seasons-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(SEASONS_FIXTURE, root, { recursive: true });
  const replaceIn = (rel, from, to) => {
    const full = path.join(root, rel);
    const text = fs.readFileSync(full, 'utf8');
    assert.ok(text.includes(from), `${rel} contains ${from}`);
    fs.writeFileSync(full, text.replace(from, to));
  };
  edit(root, replaceIn);
  return root;
}

/** Only the session-level reports (the scenes are reported as events). */
function unreachableSessions(root) {
  return unreachableNodes(root).filter((r) => r.kind === 'session');
}

test('plot-seasons as it is: no session of Stagione 2 is unreachable', (t) => {
  const root = seasonsCampaign(t);
  assert.deepEqual(unreachableSessions(root), []);
  // The two scenes of chapter 4 depend on each other: they are the only unreachable nodes.
  assert.deepEqual(
    unreachableNodes(root).map((r) => [r.id, r.kind, r.reason]),
    [
      ['brenna-capitolo-4-scena-a', 'event', 'cycle'],
      ['brenna-capitolo-4-scena-b', 'event', 'cycle'],
    ],
  );
});

test('a group depends_on naming a missing id makes its unplayed activities missing-dependency', (t) => {
  const root = seasonsCampaign(t, (dir, replaceIn) => {
    replaceIn(STAGIONE_2_MAIN, 'depends_on: [brenna-capitolo-2]', 'depends_on: [brenna-capitolo-fantasma]');
  });
  // Chapter 3 is played, so it is never listed; chapter 4 inherits the group's missing id.
  assert.deepEqual(unreachableSessions(root), [
    {
      id: 'brenna-capitolo-4',
      file: 'Stagioni/Stagione 2/Capitolo 4/Capitolo 4.md',
      kind: 'session',
      reason: 'missing-dependency',
      via: ['brenna-capitolo-fantasma'],
    },
  ]);
});

test('a group depends_on naming a session in a cycle makes its activities depends-on-unreachable', (t) => {
  const root = seasonsCampaign(t, (dir, replaceIn) => {
    // Chapter 1 depends on chapter 2 and chapter 2 depends on chapter 1: a cycle.
    replaceIn(CHAPTER_1, 'depends_on: []', 'depends_on: [brenna-capitolo-2]');
    replaceIn('Stagioni/Stagione 1/Capitolo 2/Capitolo 2.md', 'depends_on: []', 'depends_on: [brenna-capitolo-1]');
  });
  // The group of season 2 depends on chapter 2, which is in the cycle (chapter 1 is played, so it
  // is never listed). Chapter 2 is reported as a cycle and chapter 4 through the group.
  assert.deepEqual(unreachableSessions(root), [
    {
      id: 'brenna-capitolo-2',
      file: 'Stagioni/Stagione 1/Capitolo 2/Capitolo 2.md',
      kind: 'session',
      reason: 'cycle',
      via: ['brenna-capitolo-1', 'brenna-capitolo-2'],
    },
    {
      id: 'brenna-capitolo-4',
      file: 'Stagioni/Stagione 2/Capitolo 4/Capitolo 4.md',
      kind: 'session',
      reason: 'depends-on-unreachable',
      via: ['brenna-capitolo-2'],
    },
  ]);
});

test('a group depends_on naming an unreachable session makes its activities depends-on-unreachable', (t) => {
  const root = seasonsCampaign(t, (dir, replaceIn) => {
    // Chapter 2 gets a missing dependency of its own; the group of season 2 depends on it.
    replaceIn('Stagioni/Stagione 1/Capitolo 2/Capitolo 2.md', 'depends_on: []', 'depends_on: [brenna-capitolo-fantasma]');
  });
  const sessions = unreachableSessions(root);
  assert.deepEqual(
    sessions.map((r) => [r.id, r.reason, r.via]),
    [
      ['brenna-capitolo-2', 'missing-dependency', ['brenna-capitolo-fantasma']],
      ['brenna-capitolo-4', 'depends-on-unreachable', ['brenna-capitolo-2']],
    ],
  );
});

// ---------------------------------------------------------------- creature sheets

/** A creature sheet (kind creature). */
function creature(id) {
  return `---\nid: ${id}\nkind: creature\nprovenance: master\n---\n\n# ${id}\n\nTesto.\n`;
}

test('a creature sheet linked from a scene is not forgotten', (t) => {
  const root = makeCampaign(t, {
    'Trama/s1/s1.md': session('s1', []),
    'Trama/s1/Eventi/e1.md': '---\nid: e1\nsession: s1\ndepends_on: []\n---\n\n# e1\n\nScontro con [Drago](../../../Personaggi/drago.md).\n',
    'Personaggi/drago.md': creature('drago'),
  });
  assert.deepEqual(forgottenCharacters(root), []);
});

test('an unlinked creature sheet is forgotten', (t) => {
  const root = makeCampaign(t, {
    'Personaggi/orco.md': creature('orco'),
  });
  assert.deepEqual(forgottenCharacters(root), [
    { id: 'orco', title: 'orco', file: 'Personaggi/orco.md', sketch: false },
  ]);
});
