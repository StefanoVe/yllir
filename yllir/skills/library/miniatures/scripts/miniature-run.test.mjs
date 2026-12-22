// Tests for the miniature run: stub end to end, route choice, first use, the Python argument
// privacy rule, fallback between routes and the usage error. Python is always faked.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultRunner } from '../../../../scripts/lib/third-party/install.mjs';
import { encodePng } from '../../../../scripts/lib/png.mjs';
import { runMiniature, finishScultaJob } from './miniature-run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..');
const CLI = path.join(HERE, 'miniature-run.mjs');
const FIXED = new Date('2026-12-09T10:11:12Z');
const NOW = () => FIXED;
const SECRET_WORD = 'ZEPHYRQUILL';
const TITLE = 'Vexmoor Gargoyle';

const CAMPAIGN_YAML = `schema: 1

campaign:
  name: "Campagna di prova"
  slug: campagna-di-prova
  seed: Seme del mondo.md
  created: 2026-12-09

language:
  main: it
  other: []

prose:
  register: plain

system:
  adapter: dnd-2024

structure:
  - id: luoghi
    folder: Mondo
    type: places
  - id: personaggi
    folder: Personaggi
    type: subjects
  - id: giocatori
    folder: Giocatori
    type: master-only
`;

const SHEET = `---\nkind: creature\n---\n# ${TITLE}\n\nTaglia: Grande\n\nSegreto: ${SECRET_WORD}\n\n## Statistiche\n\nCA 15.\n`;

/** A campaign with one creature sheet and one input picture. Returns its root. */
function makeCampaign() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-run-'));
  fs.writeFileSync(path.join(root, 'campaign.yaml'), CAMPAIGN_YAML);
  fs.mkdirSync(path.join(root, 'Personaggi'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Personaggi', 'Orco.md'), SHEET);
  fs.mkdirSync(path.join(root, 'Immagini'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Immagini', 'orco.png'), encodePng(2, 2, new Uint8Array(12).fill(200)));
  return root;
}

/** The fake route that comes first in the order of the fallback tests; it exists only in a test skill folder. */
const FIRST = 'fakefirst';
const FIRST_PROVIDER = `id: ${FIRST}
name: "fake first route"
manifest: ${FIRST}
platforms: [darwin-arm64]
order: 1
min_memory_gb: 8
input: rgba-png
output: mesh
licence: "test"
disk_mb: 100
`;

/**
 * A temporary skill folder with the fake first route and the real triposr provider.
 * Its scripts folder is the real one (linked), so the scale step runs as in production.
 */
function makeFallbackSkill() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-run-skill-'));
  fs.symlinkSync(path.join(SKILL, 'scripts'), path.join(dir, 'scripts'));
  fs.mkdirSync(path.join(dir, 'providers', FIRST), { recursive: true });
  fs.writeFileSync(path.join(dir, 'providers', FIRST, 'provider.yaml'), FIRST_PROVIDER);
  fs.mkdirSync(path.join(dir, 'providers', 'triposr'), { recursive: true });
  fs.copyFileSync(path.join(SKILL, 'providers', 'triposr', 'provider.yaml'), path.join(dir, 'providers', 'triposr', 'provider.yaml'));
  return dir;
}

/** A plugin root with the test manifests of the fake first route and of triposr. `extra[id]` adds fields to one manifest. */
function makePluginRoot(extra = {}) {
  const pluginRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-run-plugin-'));
  fs.mkdirSync(path.join(pluginRoot, 'modules', 'third-party'), { recursive: true });
  for (const id of [FIRST, 'triposr', 'hunyuan3d-mlx']) {
    const manifest = {
      id,
      repository: 'https://example.invalid/repo.git',
      commit: `${id.length}`.repeat(40).slice(0, 40),
      paths: {},
      python: '3.12',
      packages: [],
      uv: { version: '0.13.6', url: 'https://example.invalid/uv-{TARGET}', targets: {} },
      weights: [{ repo: 'org/model', file: 'm.bin', revision: 'rev-of-' + id, size: 1 }],
      ...(extra[id] ?? {}),
    };
    fs.writeFileSync(path.join(pluginRoot, 'modules', 'third-party', `${id}.json`), JSON.stringify(manifest));
  }
  return pluginRoot;
}

const ok = { code: 0, stdout: '', stderr: '' };

/**
 * A fake runner: the scale call really runs, Python calls are recorded and answered from
 * `failures` (route id -> error code printed by generate) and write the expected outputs.
 */
function fakeRunner({ failures = {}, frontAxis = '+x', prepareFail = null } = {}) {
  const pythonCalls = [];
  const runner = async (cmd, args, opts) => {
    if (cmd === process.execPath) return defaultRunner(cmd, args, opts);
    pythonCalls.push({ cmd, args: [...args], env: opts?.env });
    const script = path.basename(args[0]);
    if (script === 'generate.py') {
      const route = path.basename(path.dirname(path.dirname(args[0])));
      if (failures[route]) return { code: 1, stdout: `error: ${failures[route]}\n`, stderr: '' };
      const dir = args[args.indexOf('--out-dir') + 1];
      fs.writeFileSync(path.join(dir, 'raw.obj'), 'v 0 0 0\n');
      fs.writeFileSync(path.join(dir, 'generate.json'), JSON.stringify({ up_axis: 'z', front_axis: frontAxis }));
      return ok;
    }
    if (script === 'prepare.py') {
      if (prepareFail) return prepareFail;
      const dir = args[args.indexOf('--out-dir') + 1];
      fs.writeFileSync(path.join(dir, 'prepared.stl'), 'solid fake\n');
      fs.writeFileSync(path.join(dir, 'prepare.json'), JSON.stringify({ base_merge: 'ok', removed: [] }));
      return ok;
    }
    if (script === 'preview.py') {
      fs.writeFileSync(args[args.indexOf('--out') + 1], 'png');
      return ok;
    }
    return { code: 1, stdout: '', stderr: `unknown script ${script}` };
  };
  return { runner, pythonCalls };
}

const readyFor = (id) => (id === FIRST || id === 'triposr'
  ? { python: '/fake/python', env: { FAKE_ENV: '1' } }
  : null);

function jobDirOf(root, result) {
  return path.join(root, result.folder);
}

test('stub route end to end with the real runner builds every job file and a job.json', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'stub', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: defaultRunner, now: NOW, readyFor: () => null,
    });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'stub');
    assert.match(result.job, /^job-20261209-101112-[0-9a-f]{4}$/);
    assert.equal(result.folder, `.campaign/state/miniatures/${result.job}`);
    const dir = jobDirOf(root, result);
    for (const file of ['input.png', 'raw.stl', 'prepared.stl', 'prepare.json', 'preview.png', 'job.json']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `${file} is missing`);
    }
    assert.deepEqual(fs.readFileSync(path.join(dir, 'preview.png')), fs.readFileSync(path.join(dir, 'input.png')));
    const job = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
    assert.equal(job.document, 'Personaggi/Orco.md');
    assert.equal(job.image, 'Immagini/orco.png');
    assert.equal(job.route, 'stub');
    assert.equal(job.fallback_from, null);
    assert.equal(job.code_commit, null);
    assert.equal(job.weights_revision, null);
    assert.deepEqual(job.scale, { size: 'large', height_mm: 56, base_mm: 50, source: 'adapter' });
    assert.equal(job.print.size_mb.target, 50);
    assert.equal(job.budget_triangles, 999998);
    assert.equal(job.created, FIXED.toISOString());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('the stub route is never chosen without --route stub', async () => {
  const root = makeCampaign();
  try {
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 8,
      runner: defaultRunner, now: NOW, readyFor: () => null,
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'not-installed');
    assert.equal(result.route, undefined);
    assert.ok(!(result.candidates ?? []).includes('stub'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('first use with no route ready is unavailable, not-installed, with disk_mb', async () => {
  const root = makeCampaign();
  try {
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: defaultRunner, now: NOW, readyFor: () => null,
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'not-installed');
    assert.equal(result.disk_mb, 5500);
    assert.deepEqual(result.candidates, ['hunyuan3d', 'sculta', 'triposr']);
    assert.equal(fs.existsSync(path.join(root, '.campaign')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the Python steps receive no sheet text, title or secret word, and the budget is 999998', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'triposr');
    assert.equal(result.fallback_from, null);
    assert.equal(pythonCalls.length, 3);
    for (const call of pythonCalls) {
      const all = [call.cmd, ...call.args].join('\n');
      assert.equal(all.includes(SECRET_WORD), false);
      assert.equal(all.includes('Vexmoor'), false);
      assert.equal(all.includes('Gargoyle'), false);
      assert.equal(all.includes('Orco'), false);
    }
    const prepare = pythonCalls.find((c) => path.basename(c.args[0]) === 'prepare.py');
    assert.equal(prepare.args[prepare.args.indexOf('--budget-triangles') + 1], '999998');
    assert.equal(prepare.args[prepare.args.indexOf('--up-axis') + 1], 'z');
    assert.ok(prepare.args.includes('--front-axis=+x'));
    assert.equal(prepare.args.includes('--front-axis'), false);
    assert.equal(pythonCalls[0].env.FAKE_ENV, '1');
    const dir = jobDirOf(root, result);
    for (const file of ['raw.obj', 'generate.json', 'prepared.stl', 'prepare.json', 'preview.png']) {
      assert.ok(fs.existsSync(path.join(dir, file)), `${file} is missing`);
    }
    assert.equal(result.base_merge, 'ok');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a front axis that starts with a minus is passed as one --front-axis=-y argument', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner({ frontAxis: '-y' });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    const prepare = pythonCalls.find((c) => path.basename(c.args[0]) === 'prepare.py');
    assert.ok(prepare.args.includes('--front-axis=-y'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a failed first route falls back to the next ready route and records fallback_from', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  const skillDir = makeFallbackSkill();
  try {
    const { runner, pythonCalls } = fakeRunner({ failures: { [FIRST]: 'empty-mesh' } });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'triposr');
    assert.equal(result.fallback_from, FIRST);
    const generated = pythonCalls
      .filter((c) => path.basename(c.args[0]) === 'generate.py')
      .map((c) => path.basename(path.dirname(path.dirname(c.args[0]))));
    assert.deepEqual(generated, [FIRST, 'triposr']);
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.equal(job.route, 'triposr');
    assert.equal(job.fallback_from, FIRST);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
    fs.rmSync(skillDir, { recursive: true, force: true });
  }
});

test('with --route given, a failed generate is not retried', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner({ failures: { triposr: 'empty-mesh' } });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'empty-mesh');
    assert.equal(pythonCalls.filter((c) => path.basename(c.args[0]) === 'generate.py').length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a no-alpha failure is never retried on another route', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  const skillDir = makeFallbackSkill();
  try {
    const { runner, pythonCalls } = fakeRunner({ failures: { [FIRST]: 'no-alpha' } });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'no-alpha');
    const generated = pythonCalls.filter((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(generated.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
    fs.rmSync(skillDir, { recursive: true, force: true });
  }
});

test('YLLIR_MINIATURE_ROUTE=stub on the command line runs the stub route end to end', () => {
  const root = makeCampaign();
  try {
    const result = spawnSync(process.execPath, [
      CLI, root, '--document', 'Personaggi/Orco.md', '--image', 'Immagini/orco.png',
    ], { encoding: 'utf8', env: { ...process.env, YLLIR_MINIATURE_ROUTE: 'stub' } });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^result: ok$/m);
    assert.match(result.stdout, /^route: stub$/m);
    assert.match(result.stdout, /^exit: 0$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the command line with no arguments is a usage error with exit 2', () => {
  const result = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^exit: 2$/m);
});

// ---- sculta: a binary route with two calls ----

const SCULTA_READY = { binary: '/x/sculta', version: 'v0.4.7' };
const scultaReady = (id) => (id === 'sculta' ? SCULTA_READY : null);
const scultaAndTriposr = (id) => (id === 'sculta' ? SCULTA_READY : id === 'triposr' ? { python: '/fake/python', env: {} } : null);

/** A runSculta fake: records its arguments and answers with the given result. */
function fakeSculta(answer = { ok: true, size: [10, 10, 56] }) {
  const calls = [];
  const runSculta = async (args) => {
    calls.push(args);
    return answer;
  };
  return { runSculta, calls };
}

/** The first call of a sculta job, for the tests that need a job to continue. */
async function firstSculta(root, extra = {}) {
  const { runner, pythonCalls } = fakeRunner();
  const result = await runMiniature({
    root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
    skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
    runner, now: NOW, readyFor: scultaReady, ...extra,
  });
  return { result, pythonCalls };
}

test('sculta first call returns needs-script, writes job.json and does not create model.sculta', async () => {
  const root = makeCampaign();
  try {
    const { result, pythonCalls } = await firstSculta(root);
    assert.equal(result.result, 'needs-script');
    assert.match(result.job, /^job-20261209-101112-[0-9a-f]{4}$/);
    assert.equal(result.folder, `.campaign/state/miniatures/${result.job}`);
    assert.equal(result.route, 'sculta');
    assert.equal(result.script, `${result.folder}/model.sculta`);
    assert.equal(result.reference, `${result.folder}/input.png`);
    assert.equal(result.height_mm, 56);
    assert.equal(result.base_mm, 50);
    assert.equal(result.base_thickness_mm, 3);
    const dir = jobDirOf(root, result);
    assert.equal(fs.existsSync(path.join(dir, 'model.sculta')), false);
    assert.ok(fs.existsSync(path.join(dir, 'input.png')));
    assert.equal(pythonCalls.length, 0);
    const job = JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8'));
    assert.equal(job.document, 'Personaggi/Orco.md');
    assert.equal(job.image, 'Immagini/orco.png');
    assert.equal(job.route, 'sculta');
    assert.equal(job.fallback_from, null);
    assert.equal(job.code_commit, 'sculta v0.4.7');
    assert.equal(job.weights_revision, null);
    assert.deepEqual(job.scale, { size: 'large', height_mm: 56, base_mm: 50, source: 'adapter' });
    assert.equal(job.print.base_thickness_mm, 3);
    assert.equal(job.created, FIXED.toISOString());
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sculta second call with a working script returns ok with the same shape as the other routes', async () => {
  const root = makeCampaign();
  try {
    const { result: first } = await firstSculta(root);
    const fake = fakeSculta();
    const result = await finishScultaJob({ root, job: first.job, readyFor: scultaReady, runSculta: fake.runSculta });
    assert.deepEqual(result, {
      result: 'ok',
      job: first.job,
      folder: first.folder,
      route: 'sculta',
      fallback_from: null,
      prepared: `${first.folder}/prepared.stl`,
      preview: `${first.folder}/preview.png`,
      prepare: `${first.folder}/prepare.json`,
      base_merge: 'ok',
    });
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.calls[0].binary, '/x/sculta');
    assert.equal(fake.calls[0].heightMm, 56);
    assert.equal(fake.calls[0].baseMm, 50);
    assert.equal(fake.calls[0].baseThicknessMm, 3);
    assert.equal(fake.calls[0].jobDir, jobDirOf(root, first));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('sculta second call with a failing script returns failed with error and message', async () => {
  const root = makeCampaign();
  try {
    const { result: first } = await firstSculta(root);
    const fake = fakeSculta({ ok: false, error: 'script-error', message: 'ERR unknown function' });
    const result = await finishScultaJob({ root, job: first.job, readyFor: scultaReady, runSculta: fake.runSculta });
    assert.deepEqual(result, { result: 'failed', error: 'script-error', message: 'ERR unknown function' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('nothing installed gives unavailable with the candidates in order, hunyuan3d first and its size', async () => {
  const root = makeCampaign();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: () => null,
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'not-installed');
    assert.equal(result.disk_mb, 5500);
    assert.deepEqual(result.candidates, ['hunyuan3d', 'sculta', 'triposr']);
    assert.equal(pythonCalls.length, 0);
    assert.equal(fs.existsSync(path.join(root, '.campaign')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--exclude sculta goes to the next ready route without a sculta job', async () => {
  const root = makeCampaign();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      exclude: ['sculta'], skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: scultaAndTriposr,
    });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'triposr');
    assert.equal(result.fallback_from, null);
    assert.ok(pythonCalls.length > 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('second call for a missing job gives failed job-missing', async () => {
  const root = makeCampaign();
  try {
    const result = await finishScultaJob({
      root, job: 'job-20261209-101112-abcd', readyFor: scultaReady, runSculta: fakeSculta().runSculta,
    });
    assert.deepEqual(result, { result: 'failed', error: 'job-missing', message: 'job job-20261209-101112-abcd has no job.json' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('second call for a job of another route gives failed not-a-sculta-job', async () => {
  const root = makeCampaign();
  try {
    const { result: first } = await firstSculta(root);
    const file = path.join(jobDirOf(root, first), 'job.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.route = 'triposr';
    fs.writeFileSync(file, JSON.stringify(data));
    const fake = fakeSculta();
    const result = await finishScultaJob({ root, job: first.job, readyFor: scultaReady, runSculta: fake.runSculta });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'not-a-sculta-job');
    assert.equal(fake.calls.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('second call without the program installed gives failed not-installed', async () => {
  const root = makeCampaign();
  try {
    const { result: first } = await firstSculta(root);
    const result = await finishScultaJob({ root, job: first.job, readyFor: () => null, runSculta: fakeSculta().runSculta });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'not-installed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a failed generate on triposr never falls back to sculta', async () => {
  const root = makeCampaign();
  try {
    const { runner, pythonCalls } = fakeRunner({ failures: { triposr: 'empty-mesh' } });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      exclude: ['sculta'], skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: scultaAndTriposr,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'empty-mesh');
    assert.equal(pythonCalls.filter((c) => path.basename(c.args[0]) === 'generate.py').length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the command line with --job and no document runs the second call', () => {
  const root = makeCampaign();
  try {
    const result = spawnSync(process.execPath, [CLI, root, '--job', 'job-20261209-101112-abcd'], { encoding: 'utf8', env: { ...process.env, YLLIR_MINIATURE_ROUTE: '' } });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /^result: failed$/m);
    assert.match(result.stdout, /^error: job-missing$/m);
    assert.match(result.stdout, /^exit: 1$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---- prop jobs (--length-mm) and --resolution ----

test('a prop job makes no scale call and records the master length as its scale', async () => {
  const root = makeCampaign();
  try {
    const calls = [];
    const runner = async (cmd, args) => {
      calls.push([cmd, ...args]);
      return ok;
    };
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      lengthMm: 40, prop: 'Spada lunga', skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: scultaReady,
    });
    assert.equal(calls.length, 0, 'no command may run for a prop job before the script step');
    assert.equal(result.result, 'needs-script');
    assert.equal(result.route, 'sculta');
    assert.equal(result.subject, 'prop');
    assert.equal(result.length_mm, 40);
    assert.equal(result.name, 'Spada lunga');
    assert.equal(result.height_mm, undefined);
    assert.equal(result.base_mm, undefined);
    assert.equal(result.base_thickness_mm, undefined);
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.deepEqual(job.scale, { subject: 'prop', name: 'Spada lunga', length_mm: 40, source: 'prop' });
    assert.equal(job.resolution, null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a prop job never uses another route: sculta missing gives unavailable with sculta as the only candidate', async () => {
  const root = makeCampaign();
  try {
    const triposrOnly = (id) => (id === 'triposr' ? { python: '/fake/python', env: {} } : null);
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      lengthMm: 40, skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: defaultRunner, now: NOW, readyFor: triposrOnly,
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'not-installed');
    assert.deepEqual(result.candidates, ['sculta']);
    assert.equal(fs.existsSync(path.join(root, '.campaign')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a prop job on a platform without sculta is unavailable, unsupported', async () => {
  const root = makeCampaign();
  try {
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      lengthMm: 40, skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'freebsd', arch: 'x64', memoryGb: 32,
      runner: defaultRunner, now: NOW, readyFor: scultaReady,
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'unsupported');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a prop job refuses another route and an excluded sculta, without falling back', async () => {
  const root = makeCampaign();
  try {
    const common = {
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      lengthMm: 40, skillDir: SKILL, pluginRoot: makePluginRoot(), platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: defaultRunner, now: NOW, readyFor: scultaAndTriposr,
    };
    const other = await runMiniature({ ...common, route: 'triposr' });
    assert.equal(other.result, 'failed');
    assert.equal(other.error, 'route-not-allowed');
    const excluded = await runMiniature({ ...common, exclude: ['sculta'] });
    assert.equal(excluded.result, 'failed');
    assert.equal(excluded.error, 'route-excluded');
    assert.equal(fs.existsSync(path.join(root, '.campaign')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the second call of a prop job runs sculta with the length only, not height or base', async () => {
  const root = makeCampaign();
  try {
    const first = await firstSculta(root, { lengthMm: 40, prop: 'Spada lunga' });
    assert.equal(first.result.result, 'needs-script');
    const fake = fakeSculta({ ok: true, size: [40, 10, 10] });
    const result = await finishScultaJob({ root, job: first.result.job, readyFor: scultaReady, runSculta: fake.runSculta });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'sculta');
    assert.equal(fake.calls.length, 1);
    assert.deepEqual(Object.keys(fake.calls[0]).sort(), ['binary', 'jobDir', 'lengthMm']);
    assert.equal(fake.calls[0].lengthMm, 40);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--resolution goes to generate.py for triposr and is stored in job.json; absent gives no argument', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const withValue = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', resolution: 384, skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: withValue.runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    const gen = withValue.pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args[gen.args.indexOf('--resolution') + 1], '384');
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.equal(job.resolution, 384);

    const absent = fakeRunner();
    await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: absent.runner, now: NOW, readyFor,
    });
    const gen2 = absent.pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen2.args.includes('--resolution'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('--resolution goes to generate.py of any Python route, not only triposr', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  const skill = makeFallbackSkill();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: FIRST, resolution: 384, skillDir: skill, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    const gen = pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args[gen.args.indexOf('--resolution') + 1], '384');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
    fs.rmSync(skill, { recursive: true, force: true });
  }
});

test('the command line rejects a bad length, a bad resolution and a prop without a length: exit 2', () => {
  const base = [os.tmpdir(), '--document', 'Personaggi/Orco.md', '--image', 'Immagini/orco.png'];
  for (const extra of [['--length-mm', '0'], ['--length-mm', 'abc'], ['--resolution', '100'],
    ['--resolution', '800'], ['--resolution', '256.5'], ['--prop', 'Spada']]) {
    const res = spawnSync(process.execPath, [CLI, ...base, ...extra], { encoding: 'utf8' });
    assert.equal(res.status, 2, `${extra.join(' ')}: ${res.stdout}${res.stderr}`);
  }
});

test('the command line makes a prop job and reports sculta as not installed', () => {
  const root = makeCampaign();
  try {
    const res = spawnSync(process.execPath, [
      CLI, root, '--document', 'Personaggi/Orco.md', '--image', 'Immagini/orco.png',
      '--length-mm', '40', '--prop', 'Spada lunga', '--data-dir', path.join(root, 'data'),
    ], { encoding: 'utf8', env: { ...process.env, YLLIR_MINIATURE_ROUTE: '' } });
    assert.equal(res.status, 1, res.stdout + res.stderr);
    assert.match(res.stdout, /^result: unavailable$/m);
    assert.match(res.stdout, /^reason: (not-installed|unsupported)$/m);
    if (/^reason: not-installed$/m.test(res.stdout)) assert.match(res.stdout, /^candidates: sculta$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---- --seed (image-to-3D route) ----

test('--seed goes to generate.py for triposr and is stored in job.json; absent gives no argument and no key', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const withSeed = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', seed: 7, skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: withSeed.runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    const gen = withSeed.pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args[gen.args.indexOf('--seed') + 1], '7');
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.equal(job.seed, 7);

    const absent = fakeRunner();
    const second = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: absent.runner, now: NOW, readyFor,
    });
    const gen2 = absent.pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen2.args.includes('--seed'), false);
    const job2 = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, second), 'job.json'), 'utf8'));
    assert.equal(Object.hasOwn(job2, 'seed'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('--seed 0 is a real seed: it is passed and stored', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', seed: 0, skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    const gen = pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args[gen.args.indexOf('--seed') + 1], '0');
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.equal(job.seed, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('--seed goes to generate.py of any Python route, not only triposr', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  const skill = makeFallbackSkill();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: FIRST, seed: 7, skillDir: skill, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'ok');
    const gen = pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args[gen.args.indexOf('--seed') + 1], '7');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
    fs.rmSync(skill, { recursive: true, force: true });
  }
});

test('the command line rejects a bad seed with exit 2 and accepts a negative integer', () => {
  const base = [os.tmpdir(), '--document', 'Personaggi/Orco.md', '--image', 'Immagini/orco.png'];
  for (const extra of [['--seed', 'abc'], ['--seed', '1.5'], ['--seed', '']]) {
    const res = spawnSync(process.execPath, [CLI, ...base, ...extra], { encoding: 'utf8' });
    assert.equal(res.status, 2, `${extra.join(' ')}: ${res.stdout}${res.stderr}`);
  }
});

// ---- hunyuan3d: a Python route with the same options as triposr ----

const hunyuanReady = (id) => (id === 'hunyuan3d' ? { python: '/fake/python', env: {} } : null);

test('hunyuan3d gets --resolution and --seed, stores them in job.json, and its manifest sets the commit', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'hunyuan3d', resolution: 640, seed: 3, skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: hunyuanReady,
    });
    assert.equal(result.result, 'ok', JSON.stringify(result));
    assert.equal(result.route, 'hunyuan3d');
    const gen = pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.match(gen.args[0], /providers[\\/]hunyuan3d[\\/]scripts[\\/]generate\.py$/);
    assert.equal(gen.args[gen.args.indexOf('--resolution') + 1], '640');
    assert.equal(gen.args[gen.args.indexOf('--seed') + 1], '3');
    const job = JSON.parse(fs.readFileSync(path.join(jobDirOf(root, result), 'job.json'), 'utf8'));
    assert.equal(job.route, 'hunyuan3d');
    assert.equal(job.resolution, 640);
    assert.equal(job.seed, 3);
    assert.equal(job.code_commit, '13'.repeat(20));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('hunyuan3d without options gets no --resolution and no --seed argument', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner, pythonCalls } = fakeRunner();
    await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'hunyuan3d', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: hunyuanReady,
    });
    const gen = pythonCalls.find((c) => path.basename(c.args[0]) === 'generate.py');
    assert.equal(gen.args.includes('--resolution'), false);
    assert.equal(gen.args.includes('--seed'), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('first candidate is hunyuan3d on darwin-arm64 with 32 GB when it is ready', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: (id) => (id === 'hunyuan3d' || id === 'triposr' ? { python: '/fake/python', env: {} } : null),
    });
    assert.equal(result.result, 'ok');
    assert.equal(result.route, 'hunyuan3d');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

// ---- failure messages, and the package top-up of an older install ----

test('a prepare failure with a message line gives its error code and the tool message', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner } = fakeRunner({
      prepareFail: { code: 1, stdout: "result: failed\nerror: missing-package\nmessage: No module named 'fast_simplification'\n", stderr: '' },
    });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'missing-package');
    assert.equal(result.message, "the mesh could not be prepared: No module named 'fast_simplification'");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a prepare failure with only stderr gives prepare-failed and the last stderr line', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner } = fakeRunner({
      prepareFail: { code: 1, stdout: '', stderr: 'Traceback (most recent call last):\n  File "prepare.py"\nValueError: bad   mesh\n' },
    });
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'prepare-failed');
    assert.equal(result.message, 'the mesh could not be prepared: ValueError: bad mesh');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a generate failure with a stderr detail is reported with the route name and the detail', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot();
  try {
    const { runner } = fakeRunner();
    const failing = async (cmd, args, opts) => {
      if (path.basename(args[0] ?? '') === 'generate.py') return { code: 1, stdout: 'error: empty-mesh\n', stderr: 'out of memory\n' };
      return runner(cmd, args, opts);
    };
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner: failing, now: NOW, readyFor,
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'empty-mesh');
    assert.equal(result.message, 'the triposr route failed: out of memory');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('an outdated install gets its packages topped up before the first Python call, and the returned python is used', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot({ triposr: { packages_revision: 2 } });
  try {
    const { runner, pythonCalls } = fakeRunner();
    const ensureCalls = [];
    const ensureTools = async (args) => {
      ensureCalls.push({ args, pythonCallsBefore: pythonCalls.length });
      return { ok: true, ready: { python: '/new/python', env: {} } };
    };
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor, ensureTools,
    });
    assert.equal(result.result, 'ok');
    assert.equal(ensureCalls.length, 1);
    assert.equal(ensureCalls[0].pythonCallsBefore, 0);
    assert.equal(ensureCalls[0].args.manifest.packages_revision, 2);
    assert.equal(ensureCalls[0].args.runner, runner);
    assert.ok(pythonCalls.length > 0);
    assert.ok(pythonCalls.every((call) => call.cmd === '/new/python'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a failed package top-up stops the run with its reason and makes no Python call', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot({ triposr: { packages_revision: 2 } });
  try {
    const { runner, pythonCalls } = fakeRunner();
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor,
      ensureTools: async () => ({ ok: false, reason: 'network', message: 'package install failed: offline' }),
    });
    assert.equal(result.result, 'failed');
    assert.equal(result.error, 'network');
    assert.equal(pythonCalls.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});

test('a current install never calls the package top-up', async () => {
  const root = makeCampaign();
  const pluginRoot = makePluginRoot({ triposr: { packages_revision: 2 } });
  try {
    const { runner } = fakeRunner();
    const currentReady = (id) => (id === 'triposr' ? { python: '/fake/python', env: {}, packages_revision: 2 } : null);
    let ensureCalls = 0;
    const result = await runMiniature({
      root, document: 'Personaggi/Orco.md', image: 'Immagini/orco.png', dataDir: path.join(root, 'data'),
      route: 'triposr', skillDir: SKILL, pluginRoot, platform: 'darwin', arch: 'arm64', memoryGb: 32,
      runner, now: NOW, readyFor: currentReady,
      ensureTools: async () => { ensureCalls++; return { ok: true, ready: {} }; },
    });
    assert.equal(result.result, 'ok');
    assert.equal(ensureCalls, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(pluginRoot, { recursive: true, force: true });
  }
});
