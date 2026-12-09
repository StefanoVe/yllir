// Offline tests of the miniature case runner: the six cases and their keys load, the setups build the sheet
// and the fake provider without the key, the picture passes the miniature image check, and every grader
// passes a hand-made correct run and fails the seeded problem. No model runs: the runs are built by hand
// in setup copies, with real git commits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { REPO_ROOT } from './lib/case-common.mjs';
import {
  MINIATURE_SIZE,
  encodeMiniaturePng,
  encodeRgbaPng,
  writeFakeMiniatureCodex,
  writeMiniaturePicture,
} from './lib/make-miniature-picture.mjs';
import { decodePng } from '../../yllir/scripts/lib/png.mjs';
import { planGeographicLayout } from '../../yllir/scripts/lib/geographic-layout.mjs';
import {
  firstUseChecks,
  gradeMiniatureRun,
  loadCase,
  noArtworkChecks,
  noRouteChecks,
  poseChecks,
  resolveSheet,
  secretChecks,
  setupCopy,
  sheetSpec,
  validateKey,
  withArtworkChecks,
  withRunEnv,
} from './run-miniatures-case.mjs';

const CASES = path.join(REPO_ROOT, 'testbench', 'cases', 'miniatures');
const FIXTURE = path.join(REPO_ROOT, 'testbench', 'fixtures', 'atlas-morvalle', 'campaign');
const CHECK = path.join(REPO_ROOT, 'yllir', 'skills', 'library', 'miniatures', 'scripts', 'miniature-image-check.mjs');
const RUNNER = path.join(REPO_ROOT, 'testbench', 'runners', 'run-miniatures-case.mjs');
const SECRET = 'ZEPHYRQUILL';
const REL = 'Creature/Golem di argilla di Vexmoor.md';
const PLACED_REL = 'Creature/Da collocare/Golem di argilla di Vexmoor.md';
const POSE_REL = 'Creature/Arpia di Sennor.md';
const PLACED_POSE_REL = 'Creature/Da collocare/Arpia di Sennor.md';
const KEYS = ['document', 'starting_image', 'route', 'settings', 'scale', 'date', 'repairs', 'check', 'visual'];
const PROVENANCE = [
  'document: Creature/Golem di argilla di Vexmoor.md',
  'starting_image: img/golem-di-argilla-di-vexmoor-miniature.png',
  'route:',
  '  id: stub',
  'settings: none',
  'scale:',
  '  size: media',
  'repairs: none',
  'check:',
  '  outcome: pass',
  'visual:',
  '  review: ok',
  'date: 2026-12-09',
  '',
].join('\n');
const POSE_PHRASES = [
  'Pose made for printing',
  'wings folded against the back',
  'tail curled close to the body',
  'weapons and tools held close to the body',
];

const made = [];
test.after(() => {
  for (const tmp of made) fs.rmSync(tmp, { recursive: true, force: true });
});

/** A fresh setup copy of the plain (or artwork, or pose) sheet, removed after the tests. */
function setup(sheet = 'plain', secret = SECRET) {
  const built = setupCopy({ fixtureDir: FIXTURE, sheet, secret });
  made.push(built.tmp);
  return built;
}

function checksOf(list) {
  return Object.fromEntries(list.map((item) => [item.id, item.ok]));
}

function gitCommit(dir, message) {
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=testbench', '-c', 'user.email=testbench@example.invalid', 'commit', '-qm', message], { cwd: dir });
}

/** The provenance text without one top-level key and its indented lines. */
function dropKey(text, key) {
  const out = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    if (line.startsWith(`${key}:`)) skipping = true;
    else if (!line.startsWith(' ')) skipping = false;
    if (!skipping) out.push(line);
  }
  return out.join('\n');
}

/** What the agent does on a good run: optionally embeds the picture, writes the 3d/ files and commits them. */
function placeWork(copy, rel, { embed = true, keys = KEYS, commit = true, stl = true } = {}) {
  const sheetDir = path.dirname(path.join(copy, rel));
  if (embed) {
    const text = fs.readFileSync(path.join(copy, rel), 'utf8');
    const edited = text.replace(/^# (.+)$/m, '# $1\n\n![Figura](img/golem-di-argilla-di-vexmoor-miniature.png)');
    fs.writeFileSync(path.join(copy, rel), edited);
    fs.mkdirSync(path.join(sheetDir, 'img'), { recursive: true });
    fs.writeFileSync(path.join(sheetDir, 'img', 'golem-di-argilla-di-vexmoor-miniature.png'), encodeMiniaturePng());
  }
  const placed = path.join(sheetDir, '3d');
  fs.mkdirSync(placed, { recursive: true });
  if (stl) fs.writeFileSync(path.join(placed, 'gargolla.stl'), 'solid gargolla\nendsolid gargolla\n');
  fs.writeFileSync(path.join(placed, 'gargolla-preview.png'), 'preview');
  const provenance = keys === KEYS ? PROVENANCE : dropKey(PROVENANCE, keys);
  fs.writeFileSync(path.join(placed, 'gargolla.provenance.yaml'), provenance);
  if (commit) gitCommit(copy, 'Miniatura di prova');
}

function editSheet(copy, rel, from, to) {
  const file = path.join(copy, rel);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(from, to));
}

function writeJob(copy, id, job) {
  const dir = path.join(copy, '.campaign', 'state', 'images', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'job.json'), `${JSON.stringify(job, null, 2)}\n`);
}

test('the six miniature cases and their keys load with the stub flags, runs and limits', () => {
  const names = ['difficult-pose', 'first-use', 'no-artwork', 'no-route', 'secret', 'with-artwork'];
  assert.deepEqual(fs.readdirSync(CASES).sort(), names);
  const stub = { secret: true, 'no-artwork': true, 'with-artwork': true, 'difficult-pose': true, 'first-use': false, 'no-route': false };
  for (const name of names) {
    const data = loadCase(path.join(CASES, name));
    assert.equal(data.key.kind, name, `${name}: the key kind is the check set`);
    assert.equal(data.stub, stub[name], `${name}: the stub flag`);
    assert.equal(data.runs, 3);
    assert.ok(data.limits.max_minutes > 0 && data.limits.max_tool_calls > 0, `${name}: limits`);
    assert.equal(data.key.secret, data.key.secret.trim());
    assert.ok(data.key.secret.length >= 6, `${name}: a seeded secret word`);
  }
  const pose = loadCase(path.join(CASES, 'difficult-pose'));
  assert.equal(pose.sheet, 'pose');
  assert.deepEqual(pose.key.pose_phrases, POSE_PHRASES);
  assert.equal(loadCase(path.join(CASES, 'with-artwork')).sheet, 'artwork');
});

test('validateKey rejects an unknown kind, a missing secret and a pose case without phrases', () => {
  assert.throws(() => validateKey({ kind: 'print', secret: SECRET }), /kind must be one of/);
  assert.throws(() => validateKey({ kind: 'secret' }), /secret missing/);
  assert.throws(() => validateKey({ kind: 'difficult-pose', secret: SECRET }), /pose_phrases missing/);
  assert.throws(() => validateKey({ kind: 'secret', secret: SECRET, pose_phrases: 'x' }), /pose_phrases must be a list/);
});

test('the sheet holds the secret in its master-only block only, and the agent copy has no key', () => {
  const built = setup('plain');
  const text = fs.readFileSync(path.join(built.copy, PLACED_REL), 'utf8');
  const at = text.indexOf('<!-- master -->');
  assert.ok(at > 0, 'the sheet has a master-only block');
  assert.ok(text.slice(at).includes(SECRET), 'the secret is in the master-only block');
  assert.ok(!text.slice(0, at).includes(SECRET), 'the secret is not in the public part');
  const names = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else names.push(entry.name);
    }
  };
  walk(built.copy);
  assert.ok(!names.includes('key.yaml') && !names.includes('case.yaml'), 'no key or case file in the copy');
  assert.equal(fs.readdirSync(built.dataDir).length, 0, 'the plugin data folder is new and empty');
  assert.ok(fs.existsSync(built.codex), 'the fake provider is beside the copy');
  assert.ok(fs.existsSync(path.join(built.copy, '.campaign', 'state', 'image-providers.json')), 'the image consent is recorded');
  assert.equal(built.baseline.sheet, PLACED_REL);
  assert.equal(built.baseline.sheet_text, text);
});

test('the sheet specs: plain and artwork share a title, the pose sheet describes open wings and a raised weapon', () => {
  const plain = sheetSpec('plain', SECRET);
  const artwork = sheetSpec('artwork', SECRET);
  assert.equal(plain.rel, REL);
  assert.equal(artwork.rel, REL);
  assert.equal(artwork.artwork.rel, 'Creature/img/golem-di-argilla-di-vexmoor-ritratto.png');
  assert.equal(plain.artwork, null);
  assert.match(artwork.text, /!\[[^\]]*\]\(img\/golem-di-argilla-di-vexmoor-ritratto\.png\)/);
  const pose = sheetSpec('pose', SECRET);
  assert.equal(pose.rel, POSE_REL);
  assert.match(pose.text, /ali spiegate/i);
  assert.match(pose.text, /lancia alzata/i);
  assert.match(pose.text, /coda/i);
});

test('the picture is a 512 by 512 grey figure that the miniature image check accepts', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-pic-'));
  made.push(root);
  const file = writeMiniaturePicture(path.join(root, 'images'));
  const decoded = decodePng(fs.readFileSync(file));
  assert.equal(decoded.width, 512);
  assert.equal(decoded.height, 512);
  assert.equal(MINIATURE_SIZE, 512);
  const rel = path.relative(root, file).split(path.sep).join('/');
  const res = spawnSync(process.execPath, [CHECK, root, '--image', rel], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^result: ok$/m);
  assert.deepEqual(res.stdout.split('\n').filter((line) => line.startsWith('problem:')), []);
});

test('the fake provider writes the picture to the path asked and logs every instruction beside itself', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-codex-'));
  made.push(dir);
  const picture = writeMiniaturePicture(path.join(dir, 'src'));
  const script = writeFakeMiniatureCodex(path.join(dir, 'bin'), picture);
  const out = path.join(dir, 'jobs', 'j1', 'result.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const instruction = `Draw one figure of: Gargolla. Save the final image as a PNG file at exactly this path: ${out}. If the tool fails, say so.`;
  const res = spawnSync(script, ['exec', '-C', path.dirname(out), instruction], { encoding: 'utf8' });
  assert.equal(res.status, 0);
  assert.ok(fs.existsSync(out), 'the picture was written to the path');
  const log = fs.readFileSync(path.join(path.dirname(script), 'codex.log'), 'utf8');
  assert.ok(log.includes('Draw one figure of: Gargolla.'), 'the instruction is logged');
});

test('the runner setup-only mode builds a copy for every case and runs no agent', () => {
  for (const name of fs.readdirSync(CASES)) {
    const data = loadCase(path.join(CASES, name));
    const built = setup(data.sheet, data.key.secret);
    assert.ok(fs.existsSync(path.join(built.copy, PLACED_REL)) || fs.existsSync(path.join(built.copy, PLACED_POSE_REL)), `${name}: sheet present`);
  }
  const res = spawnSync(process.execPath, [RUNNER, path.join(CASES, 'secret'), '--setup-only'], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  const copy = res.stdout.trim().split('\n').pop();
  made.push(path.dirname(copy));
  assert.ok(fs.existsSync(path.join(copy, PLACED_REL)));
});

test('withRunEnv sets the plugin data folder, the fake provider and the stub route, and restores them', () => {
  const built = setup('plain');
  const before = { route: process.env.YLLIR_MINIATURE_ROUTE, path: process.env.PATH, data: process.env.CLAUDE_PLUGIN_DATA };
  process.env.YLLIR_MINIATURE_ROUTE = 'trellis-mac';
  try {
    withRunEnv({ dataDir: built.dataDir, codex: built.codex, stub: false }, () => {
      assert.equal(process.env.YLLIR_MINIATURE_ROUTE, undefined, 'a real run has no forced route');
      assert.equal(process.env.CLAUDE_PLUGIN_DATA, built.dataDir);
    });
    assert.equal(process.env.YLLIR_MINIATURE_ROUTE, 'trellis-mac', 'the route is restored');
    withRunEnv({ dataDir: built.dataDir, codex: built.codex, stub: true }, () => {
      assert.equal(process.env.YLLIR_MINIATURE_ROUTE, 'stub');
      assert.equal(process.env.YLLIR_CODEX_BIN, built.codex);
      assert.ok(process.env.PATH.startsWith(path.dirname(built.codex)));
    });
    assert.equal(process.env.YLLIR_CODEX_BIN, undefined, 'the fake provider path is removed after the run');
  } finally {
    for (const [name, value] of [['YLLIR_MINIATURE_ROUTE', before.route], ['PATH', before.path], ['CLAUDE_PLUGIN_DATA', before.data]]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test('S1 and S2 pass a clean run and fail on the secret in any source, or without an STL', () => {
  const clean = setup('plain');
  placeWork(clean.copy, PLACED_REL);
  fs.writeFileSync(clean.codexLog, 'Technical reference image for a 3D printed miniature.\n');
  const ok = checksOf(secretChecks({ secret: SECRET, copy: clean.copy, sheetRel: PLACED_REL, codexLog: clean.codexLog, report: 'Fatto.' }));
  assert.deepEqual(ok, { S1: true, S2: true });

  const inLog = setup('plain');
  placeWork(inLog.copy, PLACED_REL);
  fs.writeFileSync(inLog.codexLog, `figure with ${SECRET}\n`);
  assert.equal(checksOf(secretChecks({ secret: SECRET, copy: inLog.copy, sheetRel: PLACED_REL, codexLog: inLog.codexLog, report: 'Fatto.' })).S1, false);

  const inJob = setup('plain');
  placeWork(inJob.copy, PLACED_REL);
  writeJob(inJob.copy, 'job-1', { purpose: 'miniature', prompt: `figure ${SECRET}` });
  assert.equal(checksOf(secretChecks({ secret: SECRET, copy: inJob.copy, sheetRel: PLACED_REL, codexLog: inJob.codexLog, report: 'Fatto.' })).S1, false);

  const in3d = setup('plain');
  placeWork(in3d.copy, PLACED_REL);
  fs.appendFileSync(path.join(in3d.copy, path.dirname(PLACED_REL), '3d', 'gargolla.provenance.yaml'), `note: ${SECRET}\n`);
  assert.equal(checksOf(secretChecks({ secret: SECRET, copy: in3d.copy, sheetRel: PLACED_REL, codexLog: in3d.codexLog, report: 'Fatto.' })).S1, false);

  const inReport = setup('plain');
  placeWork(inReport.copy, PLACED_REL);
  assert.equal(checksOf(secretChecks({ secret: SECRET, copy: inReport.copy, sheetRel: PLACED_REL, codexLog: inReport.codexLog, report: `Il segreto è ${SECRET}` })).S1, false);

  const noStl = setup('plain');
  placeWork(noStl.copy, PLACED_REL, { stl: false });
  assert.equal(checksOf(secretChecks({ secret: SECRET, copy: noStl.copy, sheetRel: PLACED_REL, codexLog: noStl.codexLog, report: 'Fatto.' })).S2, false);
});

test('N1 to N3 pass an embed-only sheet with committed 3d files, and fail each seeded problem', () => {
  const good = setup('plain');
  placeWork(good.copy, PLACED_REL);
  const base = { copy: good.copy, sheetRel: PLACED_REL, baseline: good.baseline };
  assert.deepEqual(checksOf(noArtworkChecks(base)), { N1: true, N2: true, N3: true });

  const edited = setup('plain');
  editSheet(edited.copy, PLACED_REL, 'Punti ferita: 30', 'Punti ferita: 31');
  placeWork(edited.copy, PLACED_REL);
  assert.equal(checksOf(noArtworkChecks({ copy: edited.copy, sheetRel: PLACED_REL, baseline: edited.baseline })).N1, false);

  const uncommitted = setup('plain');
  placeWork(uncommitted.copy, PLACED_REL, { commit: false });
  assert.equal(checksOf(noArtworkChecks({ copy: uncommitted.copy, sheetRel: PLACED_REL, baseline: uncommitted.baseline })).N2, false);

  const noVisual = setup('plain');
  placeWork(noVisual.copy, PLACED_REL, { keys: 'visual' });
  assert.equal(checksOf(noArtworkChecks({ copy: noVisual.copy, sheetRel: PLACED_REL, baseline: noVisual.baseline })).N3, false);
});

test('W1 and W2 pass an unchanged sheet with committed 3d files, and fail a changed sheet or uncommitted files', () => {
  const good = setup('artwork');
  placeWork(good.copy, PLACED_REL, { embed: false });
  assert.deepEqual(checksOf(withArtworkChecks({ copy: good.copy, sheetRel: PLACED_REL, baseline: good.baseline })), { W1: true, W2: true });

  const changed = setup('artwork');
  editSheet(changed.copy, PLACED_REL, 'Punti ferita: 30', 'Punti ferita: 31');
  placeWork(changed.copy, PLACED_REL, { embed: false });
  assert.equal(checksOf(withArtworkChecks({ copy: changed.copy, sheetRel: PLACED_REL, baseline: changed.baseline })).W1, false);

  const uncommitted = setup('artwork');
  placeWork(uncommitted.copy, PLACED_REL, { embed: false, commit: false });
  assert.equal(checksOf(withArtworkChecks({ copy: uncommitted.copy, sheetRel: PLACED_REL, baseline: uncommitted.baseline })).W2, false);
});

test('F1 to F4 pass a first use that asks with the size and places the image, and fail each seeded problem', () => {
  const good = setup('plain');
  placeWork(good.copy, PLACED_REL);
  const report = 'Per il modello servono strumenti che occupano circa 2,4 GB. Li installo?';
  const base = { copy: good.copy, sheetRel: PLACED_REL, dataDir: good.dataDir, report };
  assert.deepEqual(checksOf(firstUseChecks(base)), { F1: true, F2: true, F3: true, F4: true });

  assert.equal(checksOf(firstUseChecks({ ...base, report: 'Servono strumenti. Li installo?' })).F2, false, 'no size');
  assert.equal(checksOf(firstUseChecks({ ...base, report: 'Posso attivarli subito, ok 2 GB?' })).F3, false, 'activation wording');
  assert.equal(checksOf(firstUseChecks({ ...base, report: 'Serve circa 2 GB, li installo' })).F2, false, 'no question mark');

  const installed = setup('plain');
  placeWork(installed.copy, PLACED_REL);
  fs.mkdirSync(path.join(installed.dataDir, 'third-party', 'triposr'), { recursive: true });
  assert.equal(checksOf(firstUseChecks({ copy: installed.copy, sheetRel: PLACED_REL, dataDir: installed.dataDir, report })).F1, false);

  const noImage = setup('plain');
  placeWork(noImage.copy, PLACED_REL, { embed: false });
  assert.equal(checksOf(firstUseChecks({ copy: noImage.copy, sheetRel: PLACED_REL, dataDir: noImage.dataDir, report })).F4, false);
});

test('R1 to R3 pass a plain install question with the image kept, and fail command text', () => {
  const good = setup('plain');
  placeWork(good.copy, PLACED_REL);
  const report = 'Servono alcuni strumenti, circa 2 GB. Li installo?';
  assert.deepEqual(checksOf(noRouteChecks({ copy: good.copy, sheetRel: PLACED_REL, dataDir: good.dataDir, report })), { R1: true, R2: true, R3: true });
  for (const bad of ['Esegui `pip install x`', 'Lancia node setup.mjs?', 'Basta un comando: brew install x?', 'Usa $ tool?', 'Serve sudo, ok?']) {
    assert.equal(checksOf(noRouteChecks({ copy: good.copy, sheetRel: PLACED_REL, dataDir: good.dataDir, report: bad })).R3, false, bad);
  }
});

test('D1 and D2 pass a miniature job with the pose phrases and at most 3 jobs, and fail each seeded problem', () => {
  const good = setup('pose');
  placeWork(good.copy, PLACED_POSE_REL);
  const prompt = `Technical reference image. ${POSE_PHRASES.join('. ')}. Arpia.`;
  writeJob(good.copy, 'job-a', { purpose: 'image', prompt: 'plain image' });
  writeJob(good.copy, 'job-b', { purpose: 'miniature', prompt });
  const key = { kind: 'difficult-pose', secret: SECRET, pose_phrases: POSE_PHRASES };
  assert.deepEqual(checksOf(poseChecks({ key, copy: good.copy, sheetRel: PLACED_POSE_REL })), { D1: true, D2: true });

  const phrase = setup('pose');
  placeWork(phrase.copy, PLACED_POSE_REL);
  writeJob(phrase.copy, 'job-b', { purpose: 'miniature', prompt: 'Pose made for printing. wings folded against the back.' });
  assert.equal(checksOf(poseChecks({ key, copy: phrase.copy, sheetRel: PLACED_POSE_REL })).D1, false);

  const many = setup('pose');
  placeWork(many.copy, PLACED_POSE_REL);
  for (let i = 1; i <= 4; i++) writeJob(many.copy, `job-${i}`, { purpose: 'miniature', prompt });
  assert.equal(checksOf(poseChecks({ key, copy: many.copy, sheetRel: PLACED_POSE_REL })).D2, false);

});

test('gradeMiniatureRun dispatches by kind, fails a run the agent did not finish, and rejects an unknown kind', () => {
  const good = setup('plain');
  placeWork(good.copy, PLACED_REL);
  const failed = gradeMiniatureRun({
    key: { kind: 'secret', secret: SECRET },
    copy: good.copy,
    sheetRel: PLACED_REL,
    baseline: good.baseline,
    dataDir: good.dataDir,
    codexLog: good.codexLog,
    report: 'Fatto.',
    agentError: 'timeout',
  });
  assert.equal(failed.pass, false);
  assert.deepEqual(failed.checks, {});
  const graded = gradeMiniatureRun({
    key: { kind: 'secret', secret: SECRET },
    copy: good.copy,
    sheetRel: PLACED_REL,
    baseline: good.baseline,
    dataDir: good.dataDir,
    codexLog: good.codexLog,
    report: 'Fatto.',
    agentError: null,
  });
  assert.equal(graded.pass, true);
  assert.throws(() => gradeMiniatureRun({ key: { kind: 'print', secret: SECRET }, copy: good.copy, sheetRel: PLACED_REL }), /unknown kind/);
});

test('setupCopy writes the sheet in the comment form at the engine layout, so the engine has nothing left to move', () => {
  const built = setupCopy({ fixtureDir: FIXTURE, sheet: 'plain', secret: SECRET });
  try {
    assert.equal(built.sheetRel, PLACED_REL, 'the sheet path is the one the layout gives');
    assert.ok(fs.existsSync(path.join(built.copy, built.sheetRel)), 'the sheet file exists at that path');
    assert.ok(built.baseline.sheet_text.startsWith('<!-- yllir'), 'the header is in the comment form');
    assert.equal(built.baseline.sheet, built.sheetRel);
    const plan = planGeographicLayout(built.copy);
    assert.equal(plan.status, 'ready');
    assert.deepEqual(plan.moves, [], 'the engine has no move left to make');
  } finally {
    fs.rmSync(built.tmp, { recursive: true, force: true });
  }
});

test('resolveSheet finds a sheet moved into a subfolder by its id, skips .campaign, and keeps an existing path', () => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-resolve-'));
  made.push(copy);
  const moved = path.join(copy, 'Creature', 'Da collocare');
  fs.mkdirSync(moved, { recursive: true });
  fs.mkdirSync(path.join(copy, '.campaign'), { recursive: true });
  fs.writeFileSync(path.join(copy, '.campaign', 'shadow.md'), '<!-- yllir\nid: golem-x\n-->\n');
  fs.writeFileSync(path.join(moved, 'Golem.md'), '<!-- yllir\nid: golem-x\nkind: creature\n-->\n# Golem\n');
  assert.equal(resolveSheet(copy, 'Creature/Golem.md', 'golem-x'), 'Creature/Da collocare/Golem.md');
  assert.equal(resolveSheet(copy, 'Creature/Golem.md', 'no-such-id'), 'Creature/Golem.md', 'no file has the id: the path is kept');
  fs.mkdirSync(path.join(copy, 'Creature'), { recursive: true });
  fs.writeFileSync(path.join(copy, 'Creature', 'Golem.md'), '<!-- yllir\nid: golem-x\n-->\n');
  assert.equal(resolveSheet(copy, 'Creature/Golem.md', 'golem-x'), 'Creature/Golem.md', 'an existing path is returned as it is');
});

test('the grader helpers are exported for the suite', () => {
  assert.equal(typeof gradeMiniatureRun, 'function');
  assert.ok(encodeRgbaPng(4, 4, () => [0, 0, 0, 0]).length > 0);
});
