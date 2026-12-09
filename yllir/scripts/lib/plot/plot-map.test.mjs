import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plotMap } from './plot-map.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.resolve(HERE, '..', '..', '..', '..', 'testbench', 'fixtures', 'morvalle', 'campaign');

const CAMPAIGN = [
  'name: Test',
  'structure:',
  '  - id: trama',
  '    folder: Trama',
  '    type: plot',
  '  - id: cronaca',
  '    folder: Cronaca',
  '    type: chronicle',
  '  - id: luoghi',
  '    folder: Mondo',
  '    type: places',
  '',
].join('\n');

/** Creates a temporary campaign with the given files (relative path -> content). */
function makeCampaign(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-plot-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const all = { 'campaign.yaml': CAMPAIGN, ...files };
  for (const [rel, content] of Object.entries(all)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

/** A session main file; `dependsOn` undefined omits the field, `arc` undefined omits it too. */
function plot(id, dependsOn, arc) {
  const deps = dependsOn === undefined ? '' : `depends_on: [${dependsOn.join(', ')}]\n`;
  const arcLine = arc === undefined ? '' : `arc: ${arc}\n`;
  return `---\nid: ${id}\n${deps}${arcLine}---\n\n# ${id}\n\nTesto.\n`;
}

/** An event file; `session`, `dependsOn` and `location` undefined omit the field. */
function event(id, session, dependsOn, location) {
  const sess = session === undefined ? '' : `session: ${session}\n`;
  const deps = dependsOn === undefined ? '' : `depends_on: [${dependsOn.join(', ')}]\n`;
  const loc = location === undefined ? '' : `location: [${location.join(', ')}]\n`;
  return `---\nid: ${id}\n${sess}${deps}${loc}---\n\n# ${id}\n\nTesto.\n`;
}

/** A chronicle page; `played` undefined omits the field. */
function chronicle(id, played) {
  const line = played === undefined ? '' : `played: [${played.join(', ')}]\n`;
  return `---\nid: ${id}\n${line}---\n\n# Cronaca\n\nTesto.\n`;
}

function statuses(result) {
  return Object.fromEntries(
    result.sessions.map((s) => [s.id, s.played ? 'played' : s.ready ? 'ready' : 'waiting']),
  );
}

function codes(result) {
  return result.errors.map((e) => e.code);
}

test('chain of three with the first played: 1 played, 2 ready, 3 waiting', (t) => {
  const root = makeCampaign(t, {
    'Trama/Sessione 1/Sessione 1.md': plot('s-01', [], 'Arco'),
    'Trama/Sessione 2/Sessione 2.md': plot('s-02', ['s-01'], 'Arco'),
    'Trama/Sessione 3/Sessione 3.md': plot('s-03', ['s-02'], 'Arco'),
    'Cronaca/2026-01-01.md': chronicle('c-1', ['s-01']),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(statuses(result), { 's-01': 'played', 's-02': 'ready', 's-03': 'waiting' });
  assert.deepEqual(
    result.sessions.map((s) => s.id),
    ['s-01', 's-02', 's-03'],
  );
  assert.equal(result.sessions[1].arc, 'Arco');
  assert.equal(result.sessions[1].name, 'Sessione 2');
  assert.equal(result.sessions[1].file, 'Trama/Sessione 2/Sessione 2.md');
  assert.deepEqual(result.sessions[1].depends_on, ['s-01']);
  assert.deepEqual(result.sessions[1].location, []);
  assert.deepEqual(result.sessions[1].events, []);
});

test('missing depends_on is an error and counts as no prerequisites', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', undefined),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['missing-depends-on']);
  assert.equal(result.errors[0].file, 'Trama/a/a.md');
  assert.equal(statuses(result).a, 'ready');
});

test('unknown dependency is reported and the session waits', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', ['nope']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['unknown-dependency']);
  assert.equal(statuses(result).a, 'waiting');
});

test('a cycle is reported once and its members are not ready', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', ['b']),
    'Trama/b/b.md': plot('b', ['c']),
    'Trama/c/c.md': plot('c', ['a']),
    'Trama/d/d.md': plot('d', ['a']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['cycle']);
  assert.match(result.errors[0].message, /a, b, c/);
  assert.equal(result.errors[0].file, 'Trama/a/a.md');
  assert.deepEqual(statuses(result), { a: 'waiting', b: 'waiting', c: 'waiting', d: 'waiting' });
});

test('a self dependency is a cycle', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', ['a']),
  });
  assert.deepEqual(codes(plotMap(root)), ['cycle']);
});

test('duplicate plot id keeps the first file and reports the second', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('same', []),
    'Trama/b/b.md': plot('same', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['duplicate-id']);
  assert.equal(result.errors[0].file, 'Trama/b/b.md');
  assert.equal(result.sessions.length, 1);
  assert.equal(result.sessions[0].file, 'Trama/a/a.md');
});

test('chronicle page without played is an error', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', []),
    'Cronaca/c.md': chronicle('c-1', undefined),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['missing-played']);
  assert.equal(result.errors[0].file, 'Cronaca/c.md');
});

test('played id that is not a plot document is an error', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', []),
    'Cronaca/c.md': chronicle('c-1', ['ghost']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['unknown-played-id']);
  assert.equal(result.errors[0].file, 'Cronaca/c.md');
});

test('played before a prerequisite is an error', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', []),
    'Trama/b/b.md': plot('b', ['a']),
    'Cronaca/c.md': chronicle('c-1', ['b']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['played-before-prerequisite']);
  assert.equal(result.errors[0].file, 'Trama/b/b.md');
  assert.deepEqual(statuses(result), { a: 'ready', b: 'played' });
});

test('a session file directly in the category folder is a legacy file, not a session', (t) => {
  const root = makeCampaign(t, {
    'Trama/vecchia.md': plot('old', []),
    'Trama/a/a.md': plot('a', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['legacy-session-layout']);
  assert.deepEqual(result.errors[0], {
    code: 'legacy-session-layout',
    file: 'Trama/vecchia.md',
    message: 'session file is not in its own folder; run the update',
  });
  assert.deepEqual(
    result.sessions.map((s) => s.id),
    ['a'],
  );
});

test('a file whose name differs from its folder is a legacy file', (t) => {
  const root = makeCampaign(t, {
    'Trama/Arco/Sessione 1.md': plot('s-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['legacy-session-layout']);
  assert.equal(result.sessions.length, 0);
});

test('arc comes from the metadata, not from the folder', (t) => {
  const root = makeCampaign(t, {
    'Trama/Arco A/Arco A.md': plot('no-arc', []),
    'Trama/Sessione 1/Sessione 1.md': plot('with-arc', [], 'Atto II'),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  const arcOf = Object.fromEntries(result.sessions.map((s) => [s.id, s.arc]));
  assert.deepEqual(arcOf, { 'no-arc': '', 'with-arc': 'Atto II' });
});

test('arcs list sessions in order and give the next number', (t) => {
  const root = makeCampaign(t, {
    'Trama/Intro/Intro.md': plot('intro', []),
    'Trama/Sessione 1/Sessione 1.md': plot('a-1', [], 'Arco A'),
    'Trama/Sessione 3/Sessione 3.md': plot('a-3', ['a-1'], 'Arco A'),
    'Trama/Incontro/Incontro.md': plot('b-x', [], 'Arco B'),
    'Cronaca/c.md': chronicle('c-1', ['a-1']),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.arcs, [
    { arc: '', sessions: ['intro'], next_number: 1 },
    { arc: 'Arco A', sessions: ['a-1', 'a-3'], next_number: 4 },
    { arc: 'Arco B', sessions: ['b-x'], next_number: 1 },
  ]);
  assert.deepEqual(
    result.sessions.map((s) => s.id),
    ['intro', 'a-1', 'a-3', 'b-x'],
  );
});

test('a non-string arc is an error and the session has no arc', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': `---\nid: a\ndepends_on: []\narc: [x, y]\n---\n\n# a\n`,
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['invalid-arc']);
  assert.equal(result.sessions[0].arc, '');
});

test('event files are listed under their session in topological order', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/c.md': event('c', 's-1', ['b'], ['Porto']),
    'Trama/S1/Eventi/b.md': event('b', 's-1', ['a']),
    'Trama/S1/Eventi/a.md': event('a', 's-1', []),
    'Trama/S1/Eventi/z.md': event('z', 's-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.sessions[0].events.map((e) => e.id),
    ['a', 'b', 'c', 'z'],
  );
  assert.deepEqual(result.sessions[0].events[2], {
    id: 'c',
    file: 'Trama/S1/Eventi/c.md',
    name: 'c',
    depends_on: ['b'],
    location: ['Porto'],
  });
});

test('events in an Events folder belong to their session too', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Events/e.md': event('e', 's-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.sessions[0].events.map((e) => e.id),
    ['e'],
  );
});

test('geographic event symlink aliases are not counted as extra malformed events', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/e.md': event('e', 's-1', []),
  });
  fs.mkdirSync(path.join(root, 'Trama', 'By location', 'Porto'), { recursive: true });
  fs.symlinkSync('../../S1/Eventi/e.md', path.join(root, 'Trama', 'By location', 'Porto', 'e.md'));
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.sessions[0].events.map((item) => item.id), ['e']);
});

test('event whose session field names another session is an error and is not listed', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S2/S2.md': plot('s-2', []),
    'Trama/S1/Eventi/e.md': event('e', 's-2', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-session-mismatch']);
  assert.equal(result.errors[0].file, 'Trama/S1/Eventi/e.md');
  assert.deepEqual(result.sessions.map((s) => s.events), [[], []]);
});

test('event in a folder without a valid session file is a session mismatch', (t) => {
  const root = makeCampaign(t, {
    'Trama/S9/Eventi/e.md': event('e', 's-9', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-session-mismatch']);
  assert.equal(result.sessions.length, 0);
});

test('event without a session field is an error and is not listed', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/e.md': event('e', undefined, []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-missing-session']);
  assert.deepEqual(result.sessions[0].events, []);
});

test('event without id or depends_on is an error', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/no-id.md': `---\nsession: s-1\ndepends_on: []\n---\n\n# x\n`,
    'Trama/S1/Eventi/no-deps.md': event('nd', 's-1', undefined),
    'Trama/S1/Eventi/bad-deps.md': `---\nid: bd\nsession: s-1\ndepends_on: yes\n---\n\n# x\n`,
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), [
    'event-invalid-depends-on',
    'event-missing-depends-on',
    'event-missing-id',
  ]);
  assert.deepEqual(
    result.sessions[0].events.map((e) => e.id),
    ['bd', 'nd'],
  );
});

test('duplicate event id across sessions keeps the first file', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S2/S2.md': plot('s-2', []),
    'Trama/S1/Eventi/x.md': event('same', 's-1', []),
    'Trama/S2/Events/y.md': event('same', 's-2', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-duplicate-id']);
  assert.equal(result.errors[0].file, 'Trama/S2/Events/y.md');
  assert.deepEqual(result.sessions.map((s) => s.events.map((e) => e.id)), [['same'], []]);
  assert.equal(result.sessions[0].events[0].file, 'Trama/S1/Eventi/x.md');
});

test('event depending on something that is not an event is an error', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/e.md': event('e', 's-1', ['ghost']),
    'Trama/S1/Eventi/f.md': event('f', 's-1', ['s-1']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-unknown-dependency', 'event-unknown-dependency']);
  assert.equal(result.errors[0].file, 'Trama/S1/Eventi/e.md');
  assert.equal(result.errors[1].file, 'Trama/S1/Eventi/f.md');
  assert.deepEqual(
    result.sessions[0].events.map((e) => e.id),
    ['e', 'f'],
  );
});

test('event cycle is reported once at the lowest file and its events go last', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/p.md': event('p', 's-1', ['q']),
    'Trama/S1/Eventi/q.md': event('q', 's-1', ['p']),
    'Trama/S1/Eventi/r.md': event('r', 's-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['event-cycle']);
  assert.equal(result.errors[0].file, 'Trama/S1/Eventi/p.md');
  assert.match(result.errors[0].message, /p, q/);
  assert.deepEqual(
    result.sessions[0].events.map((e) => e.id),
    ['r', 'p', 'q'],
  );
});

test('event self dependency is an event cycle', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/e.md': event('e', 's-1', ['e']),
  });
  assert.deepEqual(codes(plotMap(root)), ['event-cycle']);
});

test('session with 3 events and no edges is unlinked', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/a.md': event('a', 's-1', []),
    'Trama/S1/Eventi/b.md': event('b', 's-1', []),
    'Trama/S1/Eventi/c.md': event('c', 's-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.unlinked, ['s-1']);
});

test('session with one intra-session edge is not unlinked', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/a.md': event('a', 's-1', []),
    'Trama/S1/Eventi/b.md': event('b', 's-1', ['a']),
    'Trama/S1/Eventi/c.md': event('c', 's-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.unlinked, []);
});

test('a single event session is not unlinked', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S1/Eventi/a.md': event('a', 's-1', []),
  });
  assert.deepEqual(plotMap(root).unlinked, []);
});

test('a session with no events is not unlinked', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
  });
  assert.deepEqual(plotMap(root).unlinked, []);
});

test('a dependency on an event of another session does not link the session', (t) => {
  const root = makeCampaign(t, {
    'Trama/S1/S1.md': plot('s-1', []),
    'Trama/S2/S2.md': plot('s-2', []),
    'Trama/S1/Eventi/a.md': event('a', 's-1', []),
    'Trama/S1/Eventi/b.md': event('b', 's-1', ['x']),
    'Trama/S2/Eventi/x.md': event('x', 's-2', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.unlinked, ['s-1']);
});

test('the same campaign gives the same result every time', (t) => {
  const root = makeCampaign(t, {
    'Trama/a/a.md': plot('a', ['b']),
    'Trama/b/b.md': plot('b', ['c']),
    'Trama/c/c.md': plot('c', ['a']),
    'Trama/d/d.md': plot('d', ['zzz']),
    'Trama/d/Eventi/e.md': event('e', 'd', ['nope']),
    'Cronaca/c.md': chronicle('c-1', ['c', 'nope']),
  });
  const first = JSON.stringify(plotMap(root));
  const second = JSON.stringify(plotMap(root));
  assert.equal(first, second);
});

test('morvalle fixture in the session layout: 01 played, 02 ready, 03 waiting, no errors', () => {
  const result = plotMap(FIXTURE);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(statuses(result), {
    'la-cenere-che-canta-01': 'played',
    'la-cenere-che-canta-02': 'ready',
    'la-cenere-che-canta-03': 'waiting',
  });
  assert.deepEqual(result.arcs, [
    {
      arc: 'La cenere che canta',
      sessions: ['la-cenere-che-canta-01', 'la-cenere-che-canta-02', 'la-cenere-che-canta-03'],
      next_number: 4,
    },
  ]);
});

test('the session object carries the provenance of its main file, or null when missing or invalid', (t) => {
  const root = makeCampaign(t, {
    'Trama/Sessione 1/Sessione 1.md': '---\nid: s-01\ndepends_on: []\nprovenance: master\n---\n\n# S1\n',
    'Trama/Sessione 2/Sessione 2.md': '---\nid: s-02\ndepends_on: []\n---\n\n# S2\n',
    'Trama/Sessione 3/Sessione 3.md': '---\nid: s-03\ndepends_on: []\nprovenance: invented\n---\n\n# S3\n',
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.sessions.map((s) => [s.id, s.provenance]),
    [['s-01', 'master'], ['s-02', null], ['s-03', null]],
  );
});

test('depends_on_declared is true when the main file has a depends_on key, false when the key is absent', (t) => {
  const root = makeCampaign(t, {
    'Trama/Sessione 1/Sessione 1.md': '---\nid: s-01\ndepends_on: []\n---\n\n# S1\n',
    'Trama/Sessione 2/Sessione 2.md': '---\nid: s-02\n---\n\n# S2\n',
  });
  const result = plotMap(root);
  const byId = Object.fromEntries(result.sessions.map((s) => [s.id, s]));
  assert.equal(byId['s-01'].depends_on_declared, true);
  assert.deepEqual(byId['s-01'].depends_on, []);
  assert.equal(byId['s-02'].depends_on_declared, false);
  assert.deepEqual(byId['s-02'].depends_on, []);
});

/** A group main file (`Trama/<Group>/<Group>.md`); `dependsOn` undefined omits depends_on. */
function groupFile(dependsOn) {
  const deps = dependsOn === undefined ? '' : `depends_on: [${dependsOn.join(', ')}]\n`;
  return `---\ntitle: Gruppo\n${deps}---\n\n# Gruppo\n\nTesto.\n`;
}

test('plotMap grouped: a group with two activities and no main file is two sessions of one arc', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
    'Trama/Viaggio/Capitolo 2/Capitolo 2.md': plot('v-2', ['v-1']),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(
    result.sessions.map((s) => [s.id, s.arc, s.group, s.name]),
    [
      ['v-1', 'Viaggio', 'Viaggio', 'Capitolo 1'],
      ['v-2', 'Viaggio', 'Viaggio', 'Capitolo 2'],
    ],
  );
  assert.deepEqual(result.sessions.map((s) => s.group_depends_on), [[], []]);
  assert.deepEqual(result.arcs, [{ arc: 'Viaggio', sessions: ['v-1', 'v-2'], next_number: 3 }]);
});

test('plotMap grouped: scenes in Eventi/ or Events/ of an activity are listed in dependency order', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
    'Trama/Viaggio/Capitolo 1/Eventi/b.md': event('ev-b', 'v-1', ['ev-a']),
    'Trama/Viaggio/Capitolo 1/Eventi/a.md': event('ev-a', 'v-1', []),
    'Trama/Viaggio/Capitolo 2/Capitolo 2.md': plot('v-2', []),
    'Trama/Viaggio/Capitolo 2/Events/e.md': event('ev-e', 'v-2', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  const eventsOf = Object.fromEntries(result.sessions.map((s) => [s.id, s.events.map((e) => e.id)]));
  assert.deepEqual(eventsOf, { 'v-1': ['ev-a', 'ev-b'], 'v-2': ['ev-e'] });
});

test('plotMap grouped: the group folder is the arc and wins over an arc field in the activity', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', [], 'Atto II'),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.equal(result.sessions[0].arc, 'Viaggio');
  assert.deepEqual(result.arcs, [{ arc: 'Viaggio', sessions: ['v-1'], next_number: 2 }]);
});

test('plotMap grouped: the group depends_on applies to every activity until its prerequisite is played', (t) => {
  const shape = {
    'Trama/X/X.md': plot('x', []),
    'Trama/Viaggio/Viaggio.md': groupFile(['x']),
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
    'Trama/Viaggio/Capitolo 2/Capitolo 2.md': plot('v-2', []),
  };
  const waiting = plotMap(makeCampaign(t, shape));
  assert.deepEqual(waiting.errors, []);
  assert.deepEqual(statuses(waiting), { x: 'ready', 'v-1': 'waiting', 'v-2': 'waiting' });

  const played = plotMap(makeCampaign(t, { ...shape, 'Cronaca/c.md': chronicle('c-1', ['x']) }));
  assert.deepEqual(played.errors, []);
  assert.deepEqual(statuses(played), { x: 'played', 'v-1': 'ready', 'v-2': 'ready' });
  const byId = Object.fromEntries(played.sessions.map((s) => [s.id, s]));
  assert.deepEqual(byId['v-1'].depends_on, []);
  assert.deepEqual(byId['v-1'].group_depends_on, ['x']);
  assert.deepEqual(byId['v-2'].group_depends_on, ['x']);
});

test('plotMap grouped: an activity played before its group prerequisite is played-before-prerequisite', (t) => {
  const root = makeCampaign(t, {
    'Trama/X/X.md': plot('x', []),
    'Trama/Viaggio/Viaggio.md': groupFile(['x']),
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
    'Cronaca/c.md': chronicle('c-1', ['v-1']),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['played-before-prerequisite']);
  assert.equal(result.errors[0].file, 'Trama/Viaggio/Capitolo 1/Capitolo 1.md');
  assert.match(result.errors[0].message, /\bx\b/);
});

test('plotMap grouped: a group depends_on that names one of its own activities is one cycle', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Viaggio.md': groupFile(['b']),
    'Trama/Viaggio/a/a.md': plot('a', []),
    'Trama/Viaggio/b/b.md': plot('b', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['cycle']);
  assert.match(result.errors[0].message, /\bb\b/);
});

test('plotMap grouped: an unknown id in the group depends_on is reported at the group file', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Viaggio.md': groupFile(['nope']),
    'Trama/Viaggio/a/a.md': plot('a', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['unknown-dependency']);
  assert.equal(result.errors[0].file, 'Trama/Viaggio/Viaggio.md');
  assert.equal(statuses(result).a, 'waiting');
});

test('plotMap grouped: a group depends_on that is not a list is invalid-depends-on at the group file', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Viaggio.md': '---\ntitle: Gruppo\ndepends_on: yes\n---\n\n# Gruppo\n',
    'Trama/Viaggio/a/a.md': plot('a', []),
  });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['invalid-depends-on']);
  assert.equal(result.errors[0].file, 'Trama/Viaggio/Viaggio.md');
});

test('plotMap grouped: a group main file without depends_on is no error', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Viaggio.md': groupFile(undefined),
    'Trama/Viaggio/a/a.md': plot('a', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.equal(statuses(result).a, 'ready');
});

test('plotMap grouped: a flat session folder is still a session with no group, next to a grouped one', (t) => {
  const root = makeCampaign(t, {
    'Trama/Solo/Solo.md': plot('solo', []),
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  const byId = Object.fromEntries(result.sessions.map((s) => [s.id, s]));
  assert.equal(byId.solo.group, '');
  assert.deepEqual(byId.solo.group_depends_on, []);
  assert.equal(byId.solo.arc, '');
  assert.equal(byId['v-1'].group, 'Viaggio');
});

test('plotMap grouped: a session two folders deep is still a legacy file', (t) => {
  const root = makeCampaign(t, { 'Trama/A/B/C/C.md': plot('c', []) });
  const result = plotMap(root);
  assert.deepEqual(codes(result), ['legacy-session-layout']);
  assert.equal(result.errors[0].file, 'Trama/A/B/C/C.md');
  assert.equal(result.sessions.length, 0);
});

test('plotMap grouped: a chronicle that plays a grouped activity recognises its id', (t) => {
  const root = makeCampaign(t, {
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', []),
    'Cronaca/c.md': chronicle('c-1', ['v-1']),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(statuses(result), { 'v-1': 'played' });
});

test('plotMap: prerequisites are the own depends_on followed by the group depends_on, or depends_on alone with no group', (t) => {
  const root = makeCampaign(t, {
    'Trama/X/X.md': plot('x', []),
    'Trama/Y/Y.md': plot('y', []),
    'Trama/Viaggio/Viaggio.md': groupFile(['x']),
    'Trama/Viaggio/Capitolo 1/Capitolo 1.md': plot('v-1', ['y']),
    'Trama/Solo/Solo.md': plot('solo', ['x']),
  });
  const result = plotMap(root);
  assert.deepEqual(result.errors, []);
  const byId = Object.fromEntries(result.sessions.map((s) => [s.id, s]));
  assert.deepEqual(byId['v-1'].prerequisites, ['y', 'x']);
  assert.deepEqual(byId['v-1'].prerequisites, [...byId['v-1'].depends_on, ...byId['v-1'].group_depends_on]);
  assert.deepEqual(byId.solo.group, '');
  assert.deepEqual(byId.solo.prerequisites, byId.solo.depends_on);
  assert.deepEqual(byId.solo.prerequisites, ['x']);
});
