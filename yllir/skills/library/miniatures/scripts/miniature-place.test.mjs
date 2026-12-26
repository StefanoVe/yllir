// Tests for miniature-place: placement of a checked job under the sheet folder, numbered
// slugs that never overwrite, the provenance file, refusals and the command line.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { placeMiniature } from './miniature-place.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-place.mjs');
const FIXED_DATE = new Date('2026-12-09T10:00:00.000Z');
const now = () => FIXED_DATE;

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'miniature-place-'));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** A complete checked job for the sheet sheets/ogre.md, with the starting image beside it. */
function makeJob(root, id = 'job-1', overrides = {}) {
  const dir = path.join(root, '.campaign', 'state', 'miniatures', id);
  fs.mkdirSync(dir, { recursive: true });
  const job = {
    document: 'sheets/ogre.md',
    image: 'sheets/img/ogre-miniature.png',
    route: 'triposr',
    fallback_from: null,
    code_commit: 'abc123',
    weights_revision: 'def456',
    scale: { size: 'medium', height_mm: 32, base_mm: 25, source: 'adapter' },
    print: { nozzle_mm: 0.4 },
    budget_triangles: 50000,
    created: '2026-12-09T09:00:00.000Z',
    ...overrides.job,
  };
  writeJson(path.join(dir, 'job.json'), job);
  fs.writeFileSync(path.join(dir, 'prepared.stl'), Buffer.from(`stl-${id}`));
  fs.writeFileSync(path.join(dir, 'preview.png'), Buffer.from(`png-${id}`));
  writeJson(path.join(dir, 'prepare.json'), overrides.prepare ?? {
    holes_filled: 0,
    removed: [],
    flagged: [],
    normals_fixed: false,
    decimated: false,
    prepared_triangles: 1000,
  });
  writeJson(path.join(dir, 'check.json'), overrides.check ?? {
    outcome: 'pass',
    failures: [],
    warnings: [],
  });
  return dir;
}

function baseArgs(overrides = {}) {
  return {
    root: null,
    job: 'job-1',
    review: 'A hulking ogre with a crooked club.',
    fromSheet: ['grey skin', 'crooked club'],
    artistic: ['dramatic low light'],
    backInferred: false,
    acceptAfterTold: false,
    now,
    ...overrides,
  };
}

function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

test('first placement uses the sheet slug under 3d/ and copies the files', () => {
  const root = makeRoot();
  makeJob(root);
  fs.mkdirSync(path.join(root, 'sheets'), { recursive: true });
  const result = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(result.result, 'ok');
  assert.equal(result.name, 'ogre');
  assert.equal(result.stl, 'sheets/3d/ogre.stl');
  assert.equal(result.preview, 'sheets/3d/ogre-preview.png');
  assert.equal(result.provenance, 'sheets/3d/ogre.provenance.yaml');
  assert.equal(readText(path.join(root, 'sheets/3d/ogre.stl')), 'stl-job-1');
  assert.equal(readText(path.join(root, 'sheets/3d/ogre-preview.png')), 'png-job-1');
  assert.ok(fs.existsSync(path.join(root, 'sheets/3d/ogre.provenance.yaml')));
});

test('a second placement of the same subject gets a numbered slug and never overwrites', () => {
  const root = makeRoot();
  makeJob(root, 'job-1');
  placeMiniature({ ...baseArgs({ root, job: 'job-1' }) });
  const firstStl = fs.readFileSync(path.join(root, 'sheets/3d/ogre.stl'));
  const firstPreview = fs.readFileSync(path.join(root, 'sheets/3d/ogre-preview.png'));
  const firstYaml = fs.readFileSync(path.join(root, 'sheets/3d/ogre.provenance.yaml'));

  makeJob(root, 'job-2');
  const second = placeMiniature({ ...baseArgs({ root, job: 'job-2' }) });
  assert.equal(second.result, 'ok');
  assert.equal(second.name, 'ogre-2');
  assert.equal(second.stl, 'sheets/3d/ogre-2.stl');
  assert.ok(Buffer.from(fs.readFileSync(path.join(root, 'sheets/3d/ogre.stl'))).equals(firstStl));
  assert.ok(Buffer.from(fs.readFileSync(path.join(root, 'sheets/3d/ogre-preview.png'))).equals(firstPreview));
  assert.ok(Buffer.from(fs.readFileSync(path.join(root, 'sheets/3d/ogre.provenance.yaml'))).equals(firstYaml));
  assert.equal(readText(path.join(root, 'sheets/3d/ogre-2.stl')), 'stl-job-2');
});

test('a pre-existing preview alone forces the numbered slug', () => {
  const root = makeRoot();
  makeJob(root);
  fs.mkdirSync(path.join(root, 'sheets/3d'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sheets/3d/ogre-preview.png'), 'old preview');
  const result = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(result.name, 'ogre-2');
  assert.equal(readText(path.join(root, 'sheets/3d/ogre-preview.png')), 'old preview');
});

test('a generate.json with tool_version puts it in the provenance settings', () => {
  const root = makeRoot();
  makeJob(root);
  fs.mkdirSync(path.join(root, 'sheets/img'), { recursive: true });
  writeJson(path.join(root, '.campaign/state/miniatures/job-1/generate.json'), {
    tool_version: 'v0.4.7',
  });
  placeMiniature({ ...baseArgs({ root, backInferred: true }) });
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  assert.match(text, /tool_version: "v0\.4\.7"/);
});

test('the provenance file holds every required key with the job values', () => {
  const root = makeRoot();
  makeJob(root);
  fs.mkdirSync(path.join(root, 'sheets/img'), { recursive: true });
  writeJson(path.join(root, '.campaign/state/miniatures/job-1/generate.json'), {
    seed: 42,
    resolution: 256,
  });
  placeMiniature({ ...baseArgs({ root, backInferred: true }) });
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  const lines = text.split('\n');
  const has = (line) => assert.ok(lines.includes(line), `missing line: ${line}\n${text}`);
  for (const key of ['document:', 'starting_image:', 'route:', 'settings:', 'scale:', 'date:',
    'repairs:', 'check:', 'visual:']) {
    assert.ok(lines.some((l) => l.startsWith(key)), `missing key ${key}`);
  }
  has('document: "sheets/ogre.md"');
  has('starting_image: "img/ogre-miniature.png"');
  has('route:');
  has('  id: "triposr"');
  has('  code_commit: "abc123"');
  has('  weights_revision: "def456"');
  has('  fallback_from: null');
  has('settings:');
  has('  seed: 42');
  has('  resolution: 256');
  has('scale:');
  has('  size: "medium"');
  has('  height_mm: 32');
  has('  base_mm: 25');
  has('  source: "adapter"');
  has('date: "2026-12-09T10:00:00.000Z"');
  has('repairs: []');
  has('check:');
  has('  outcome: "pass"');
  has('visual:');
  has('  review: "A hulking ogre with a crooked club."');
  has('  back_inferred: true');
  assert.ok(text.includes('"grey skin"'));
  assert.ok(text.includes('"dramatic low light"'));
});

test('repairs are written in plain English from prepare.json', () => {
  const root = makeRoot();
  makeJob(root, 'job-1', {
    prepare: {
      holes_filled: 2,
      removed: [{ kind: 'internal-shell' }, { kind: 'small-fragment' }],
      flagged: [],
      normals_fixed: false,
      decimated: false,
      prepared_triangles: 1000,
    },
  });
  placeMiniature({ ...baseArgs({ root }) });
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  assert.ok(text.includes('"closed 2 small holes"'));
  assert.ok(text.includes('"removed 1 internal shells"'));
  assert.ok(text.includes('"removed 1 small fragments"'));
  assert.ok(!text.includes('repairs: []'));
});

test('a failed check is refused without acceptAfterTold and placed with it', () => {
  const root = makeRoot();
  makeJob(root, 'job-1', {
    check: { outcome: 'fail', failures: ['open-edges'], warnings: [] },
  });
  const refused = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(refused.result, 'refused');
  assert.equal(refused.error, 'check-failed');
  assert.equal(fs.existsSync(path.join(root, 'sheets')), false);

  const placed = placeMiniature({ ...baseArgs({ root, acceptAfterTold: true }) });
  assert.equal(placed.result, 'ok');
  assert.equal(readText(path.join(root, 'sheets/3d/ogre.stl')), 'stl-job-1');
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  assert.ok(text.includes('"open-edges"'));
});

test('an incomplete job is refused and nothing is written', () => {
  const root = makeRoot();
  const dir = makeJob(root);
  fs.rmSync(path.join(dir, 'check.json'));
  const result = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(result.result, 'refused');
  assert.equal(result.error, 'incomplete-job');
  assert.equal(fs.existsSync(path.join(root, 'sheets')), false);
});

test('an empty review is refused and nothing is written', () => {
  const root = makeRoot();
  makeJob(root);
  const result = placeMiniature({ ...baseArgs({ root, review: '   ' }) });
  assert.equal(result.result, 'refused');
  assert.equal(result.error, 'incomplete-job');
  assert.equal(fs.existsSync(path.join(root, 'sheets')), false);
});

test('the CLI with no arguments exits with 2', () => {
  const res = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(res.status, 2);
});

test('the CLI prints result, paths and the exit line', () => {
  const root = makeRoot();
  makeJob(root);
  const res = spawnSync(process.execPath, [
    CLI, root, '--job', 'job-1', '--review', 'A hulking ogre.',
    '--from-sheet', 'grey skin', '--artistic', 'low light',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^result: ok$/m);
  assert.match(res.stdout, /^stl: sheets\/3d\/ogre\.stl$/m);
  assert.match(res.stdout, /^preview: sheets\/3d\/ogre-preview\.png$/m);
  assert.match(res.stdout, /^provenance: sheets\/3d\/ogre\.provenance\.yaml$/m);
  assert.match(res.stdout, /^name: ogre$/m);
  assert.match(res.stdout, /^exit: 0$/m);
});

// ---- props: file names and provenance ----

/** A job whose scale is a prop, with the given name (or null). */
function propJob(root, name) {
  return makeJob(root, 'job-1', {
    job: { scale: { subject: 'prop', name, length_mm: 40, source: 'prop' } },
  });
}

test('a prop job is placed as <sheet slug>-<prop slug> with accents removed', () => {
  const root = makeRoot();
  propJob(root, 'Bastón di Àrgento!');
  const result = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(result.result, 'ok');
  assert.equal(result.name, 'ogre-baston-di-argento');
  assert.equal(result.stl, 'sheets/3d/ogre-baston-di-argento.stl');
  assert.equal(result.preview, 'sheets/3d/ogre-baston-di-argento-preview.png');
  assert.equal(result.provenance, 'sheets/3d/ogre-baston-di-argento.provenance.yaml');
  assert.equal(readText(path.join(root, result.stl)), 'stl-job-1');
});

test('a prop provenance records subject, name and length in its scale block', () => {
  const root = makeRoot();
  propJob(root, 'Spada lunga');
  placeMiniature({ ...baseArgs({ root }) });
  const text = readText(path.join(root, 'sheets/3d/ogre-spada-lunga.provenance.yaml'));
  const lines = text.split('\n');
  assert.ok(lines.includes('  subject: "prop"'), text);
  assert.ok(lines.includes('  name: "Spada lunga"'), text);
  assert.ok(lines.includes('  length_mm: 40'), text);
  assert.ok(lines.includes('  source: "prop"'), text);
});

test('a second prop with the same name gets a numbered name and no file is overwritten', () => {
  const root = makeRoot();
  propJob(root, 'Spada lunga');
  placeMiniature({ ...baseArgs({ root }) });
  const second = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(second.name, 'ogre-spada-lunga-2');
  assert.equal(readText(path.join(root, 'sheets/3d/ogre-spada-lunga.stl')), 'stl-job-1');
});

test('a prop without a name keeps the sheet names and records subject and length', () => {
  const root = makeRoot();
  propJob(root, null);
  const result = placeMiniature({ ...baseArgs({ root }) });
  assert.equal(result.name, 'ogre');
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  assert.ok(text.split('\n').includes('  subject: "prop"'), text);
  assert.ok(text.split('\n').includes('  length_mm: 40'), text);
});

test('a creature provenance keeps its scale block with no subject line', () => {
  const root = makeRoot();
  makeJob(root);
  placeMiniature({ ...baseArgs({ root }) });
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  assert.equal(text.includes('subject:'), false);
  assert.equal(text.includes('length_mm:'), false);
});

// ---- fidelity block of the provenance ----

function writeFidelity(root, attempts) {
  writeJson(path.join(root, '.campaign/state/miniatures/job-1/fidelity.json'), { attempts });
}

function attemptEntry(n, verdict, scores) {
  return { attempt: n, verdict, details: scores[0], pose: scores[1], style: scores[2], note: null, at: 'x' };
}

test('without a fidelity.json the provenance says not-reviewed with zero attempts', () => {
  const root = makeRoot();
  makeJob(root);
  placeMiniature({ ...baseArgs({ root }) });
  const text = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml'));
  const lines = text.split('\n');
  assert.ok(lines.includes('fidelity:'), text);
  assert.ok(lines.includes('  attempts: 0'), text);
  assert.ok(lines.includes('  verdict: "not-reviewed"'), text);
  assert.ok(lines.includes('  details: null'), text);
  assert.ok(lines.includes('  pose: null'), text);
  assert.ok(lines.includes('  style: null'), text);
});

test('an accepted job records the attempt count and the scores of the accepted attempt', () => {
  const root = makeRoot();
  makeJob(root);
  writeFidelity(root, [
    attemptEntry(1, 'retry', [2, 2, 2]),
    attemptEntry(2, 'accept', [4, 5, 3]),
  ]);
  placeMiniature({ ...baseArgs({ root }) });
  const lines = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml')).split('\n');
  assert.ok(lines.includes('  attempts: 2'), lines.join('\n'));
  assert.ok(lines.includes('  verdict: "accept"'), lines.join('\n'));
  assert.ok(lines.includes('  details: 4'), lines.join('\n'));
  assert.ok(lines.includes('  pose: 5'), lines.join('\n'));
  assert.ok(lines.includes('  style: 3'), lines.join('\n'));
});

test('a job whose last verdict is retry is recorded as give-up with the scores of that last attempt', () => {
  const root = makeRoot();
  makeJob(root);
  writeFidelity(root, [
    attemptEntry(1, 'retry', [1, 1, 1]),
    attemptEntry(2, 'retry', [3, 2, 4]),
    attemptEntry(3, 'retry', [3, 3, 3]),
    attemptEntry(4, 'retry', [4, 3, 2]),
  ]);
  placeMiniature({ ...baseArgs({ root }) });
  const lines = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml')).split('\n');
  assert.ok(lines.includes('  attempts: 4'), lines.join('\n'));
  assert.ok(lines.includes('  verdict: "give-up"'), lines.join('\n'));
  assert.ok(lines.includes('  details: 4'), lines.join('\n'));
  assert.ok(lines.includes('  pose: 3'), lines.join('\n'));
  assert.ok(lines.includes('  style: 2'), lines.join('\n'));
  assert.equal(lines.includes('  details: 1'), false);
});

test('a job whose last verdict is refine is recorded as accept-with-gaps', () => {
  const root = makeRoot();
  makeJob(root);
  writeFidelity(root, [attemptEntry(2, 'refine', [3, 4, 4])]);
  placeMiniature({ ...baseArgs({ root }) });
  const lines = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml')).split('\n');
  assert.ok(lines.includes('  attempts: 2'), lines.join('\n'));
  assert.ok(lines.includes('  verdict: "accept-with-gaps"'), lines.join('\n'));
});

test('a retry job whose only entry is attempt 3 records attempts 3, not the entry count', () => {
  const root = makeRoot();
  makeJob(root);
  writeFidelity(root, [attemptEntry(3, 'accept', [4, 4, 4])]);
  placeMiniature({ ...baseArgs({ root }) });
  const lines = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml')).split('\n');
  assert.ok(lines.includes('  attempts: 3'), lines.join('\n'));
  assert.ok(lines.includes('  verdict: "accept"'), lines.join('\n'));
});

test('the existing provenance keys are still written next to the fidelity block', () => {
  const root = makeRoot();
  makeJob(root);
  writeFidelity(root, [attemptEntry(1, 'accept', [3, 3, 3])]);
  placeMiniature({ ...baseArgs({ root }) });
  const lines = readText(path.join(root, 'sheets/3d/ogre.provenance.yaml')).split('\n');
  for (const key of ['document:', 'starting_image:', 'route:', 'settings:', 'scale:', 'date:',
    'repairs:', 'check:', 'visual:', 'fidelity:']) {
    assert.ok(lines.some((l) => l.startsWith(key)), `missing key ${key}`);
  }
});
