// Tests for sculta-run.mjs. A fake runner stands in for the sculta binary; the real binary
// is exercised only when SCULTA_BIN is set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runSculta } from './sculta-run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.join(HERE, 'sculta-run.mjs');
const GOOD = { watertight: true, components: 1, size: [20, 20, 22], bbox_min: [-10, -10, 0] };

function newJob({ script = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sculta-run-test-'));
  if (script) fs.writeFileSync(path.join(dir, 'model.sculta'), 'fig = cyl(4,22)\n');
  return dir;
}

/**
 * Fake runner. Dispatches on the arguments: 'eval' writes files and returns canned output,
 * 'inspect' returns the inspect JSON, '--version' returns the version line.
 */
function fakeRunner(cfg = {}) {
  const calls = [];
  const runner = async (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    if (args[0] === 'eval') {
      if (cfg.evalStdout) return { code: cfg.evalCode ?? 1, stdout: cfg.evalStdout, stderr: '' };
      if (cfg.evalCode && cfg.evalCode !== 0) return { code: cfg.evalCode, stdout: '', stderr: cfg.evalStderr ?? '' };
      if (cfg.writeStl !== false) fs.writeFileSync(path.join(opts.cwd, 'prepared.stl'), 'solid x\n');
      if (cfg.writePreview !== false) fs.writeFileSync(path.join(opts.cwd, 'preview.png'), 'png');
      return { code: 0, stdout: 'OK [12ms] parts=1 unit=mm\n', stderr: '' };
    }
    if (args[0] === 'inspect') {
      return { code: cfg.inspectCode ?? 0, stdout: cfg.inspectStdout ?? JSON.stringify({ invariants: cfg.inv ?? GOOD }), stderr: '' };
    }
    if (args[0] === '--version') {
      return cfg.version === null
        ? { code: 1, stdout: '', stderr: 'no version' }
        : { code: 0, stdout: `sculta ${cfg.version ?? '0.4.7'}\n`, stderr: '' };
    }
    throw new Error(`unexpected call: ${args.join(' ')}`);
  };
  return { runner, calls };
}

const base = { binary: '/opt/sculta', heightMm: 22, baseMm: 20, baseThicknessMm: 2 };

test('script missing: fails before running anything', async () => {
  const jobDir = newJob({ script: false });
  const { runner, calls } = fakeRunner();
  const res = await runSculta({ ...base, jobDir, runner });
  assert.deepEqual(res, { ok: false, error: 'script-missing', message: 'model.sculta was not written' });
  assert.equal(calls.length, 0);
});

test('ERR line from the program becomes script-error with that line', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({
    evalCode: 1,
    evalStdout: "some noise\nERR: line 1: unknown identifier 'let'\n",
  });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'script-error');
  assert.equal(res.message, "ERR: line 1: unknown identifier 'let'");
});

test('script-error falls back to the first non-empty line and caps it at 200 characters', async () => {
  const jobDir = newJob();
  const long = 'x'.repeat(300);
  const { runner } = fakeRunner({ evalCode: 1, evalStdout: `\n${long}\nmore\n` });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'script-error');
  assert.equal(res.message, long.slice(0, 200));
});

test('eval that makes no prepared.stl is script-error', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ writeStl: false });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'script-error');
});

test('open mesh is not-closed, with the measured values', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inv: { ...GOOD, watertight: false, components: 2 } });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'not-closed');
  assert.match(res.message, /watertight is false/);
  assert.match(res.message, /components is 2/);
});

test('model not standing on z = 0 is not-on-ground', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inv: { ...GOOD, bbox_min: [-10, -10, 1.5] } });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'not-on-ground');
  assert.match(res.message, /1\.5/);
});

test('height off by more than 5% is wrong-height with the message format', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inv: { ...GOOD, size: [20, 20, 25] } });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'wrong-height');
  assert.equal(res.message, 'height is 25 mm, expected 22 mm');
});

test('footprint too large or too small is wrong-base', async () => {
  const jobDir = newJob();
  const big = await runSculta({ ...base, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [22, 20, 22] } }).runner });
  assert.equal(big.error, 'wrong-base');
  assert.match(big.message, /base is 22 mm, expected 20 mm/);
  const small = await runSculta({ ...base, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [13, 13, 22] } }).runner });
  assert.equal(small.error, 'wrong-base');
});

test('unreadable inspect output is inspect-failed', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inspectStdout: 'not json' });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'inspect-failed');
});

test('success writes prepare.json and generate.json with the tool version', async () => {
  const jobDir = newJob();
  const { runner, calls } = fakeRunner({ version: '0.4.7' });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.deepEqual(res, { ok: true, size: [20, 20, 22] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(jobDir, 'prepare.json'), 'utf8')), {
    route: 'sculta', base_merge: 'ok', removed: [], flagged: [], holes_filled: 0,
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(jobDir, 'generate.json'), 'utf8')), {
    tool_version: '0.4.7', unit: 'mm',
  });
  const evalCall = calls.find((c) => c.args[0] === 'eval');
  assert.equal(evalCall.cwd, jobDir);
  assert.equal(evalCall.cmd, '/opt/sculta');
  assert.ok(evalCall.args.includes('--strict') && evalCall.args.includes('--no-fs'));
});

test('a failing --version gives a null tool_version and still succeeds', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ version: null });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.ok, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(jobDir, 'generate.json'), 'utf8')).tool_version, null);
});

test('missing preview after a successful eval is preview-failed', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ writePreview: false });
  const res = await runSculta({ ...base, jobDir, runner });
  assert.equal(res.error, 'preview-failed');
});

test('command line: usage error exits 2 and a bad number is rejected', () => {
  const noArgs = spawnSync(process.execPath, [SCRIPT_PATH], { encoding: 'utf8' });
  assert.equal(noArgs.status, 2);
  const badNumber = spawnSync(process.execPath, [SCRIPT_PATH, '--job-dir', '/x', '--binary', '/y',
    '--height-mm', '-3', '--base-mm', '20', '--base-thickness-mm', '2'], { encoding: 'utf8' });
  assert.equal(badNumber.status, 2);
});

test('command line: a failure prints result, error and message and exits 1', () => {
  const jobDir = newJob({ script: false });
  const run = spawnSync(process.execPath, [SCRIPT_PATH, '--job-dir', jobDir, '--binary', '/nonexistent',
    '--height-mm', '22', '--base-mm', '20', '--base-thickness-mm', '2'], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /^result: failed\nerror: script-missing\nmessage: model\.sculta was not written\n$/);
});

// Real binary: runs only when SCULTA_BIN points at a sculta executable.
test('real sculta binary builds a 20x20x22 mm figure', { skip: !process.env.SCULTA_BIN }, async () => {
  const jobDir = newJob({ script: false });
  fs.writeFileSync(path.join(jobDir, 'model.sculta'), [
    'base = cyl(10,2) | align(z,min,0)',
    'body = cyl(4,20) | align(z,min,2)',
    'fig = base | add(body)',
    '',
  ].join('\n'));
  const res = await runSculta({ binary: process.env.SCULTA_BIN, jobDir, heightMm: 22, baseMm: 20, baseThicknessMm: 2 });
  assert.equal(res.ok, true, JSON.stringify(res));
});

// ---- prop mode: lengthMm instead of height, base and base thickness ----

const PROP = { binary: '/opt/sculta', lengthMm: 22 };

test('prop mode: a closed model on the ground with the longest side at the length passes', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inv: { ...GOOD, size: [10, 10, 22] } });
  const res = await runSculta({ ...PROP, jobDir, runner });
  assert.deepEqual(res, { ok: true, size: [10, 10, 22] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(jobDir, 'generate.json'), 'utf8')), {
    tool_version: '0.4.7', unit: 'mm',
  });
});

test('prop mode: no base is checked, a wide prop passes when its longest side matches', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner({ inv: { ...GOOD, size: [40, 5, 22] } });
  const res = await runSculta({ binary: '/opt/sculta', lengthMm: 40, jobDir, runner });
  assert.equal(res.ok, true);
});

test('prop mode: longest side more than 5% off is wrong-length with the message format', async () => {
  const jobDir = newJob();
  const long = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [10, 10, 25] } }).runner });
  assert.equal(long.error, 'wrong-length');
  assert.equal(long.message, 'longest side is 25 mm, expected 22 mm');
  const short = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [10, 10, 20] } }).runner });
  assert.equal(short.error, 'wrong-length');
});

test('prop mode: within 5% passes, just over fails', async () => {
  const jobDir = newJob();
  const inside = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [10, 10, 23] } }).runner });
  assert.equal(inside.ok, true);
  const outside = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, size: [10, 10, 23.3] } }).runner });
  assert.equal(outside.error, 'wrong-length');
});

test('prop mode: an open mesh is not-closed and a floating one is not-on-ground', async () => {
  const jobDir = newJob();
  const open = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, watertight: false } }).runner });
  assert.equal(open.error, 'not-closed');
  const floating = await runSculta({ ...PROP, jobDir, runner: fakeRunner({ inv: { ...GOOD, bbox_min: [-10, -10, 1.5] } }).runner });
  assert.equal(floating.error, 'not-on-ground');
});

test('the two modes cannot be mixed, and an empty mode is refused', async () => {
  const jobDir = newJob();
  const { runner } = fakeRunner();
  await assert.rejects(runSculta({ ...base, lengthMm: 22, jobDir, runner }), /not both/);
  await assert.rejects(runSculta({ binary: '/opt/sculta', jobDir, runner }), /heightMm must be a positive number/);
  await assert.rejects(runSculta({ binary: '/opt/sculta', lengthMm: -1, jobDir, runner }), /lengthMm must be a positive number/);
});

test('command line: prop mode takes --length-mm alone, and mixing modes is a usage error', () => {
  const jobDir = newJob({ script: false });
  const mixed = spawnSync(process.execPath, [SCRIPT_PATH, '--job-dir', jobDir, '--binary', '/nonexistent',
    '--length-mm', '22', '--height-mm', '22'], { encoding: 'utf8' });
  assert.equal(mixed.status, 2);
  const partial = spawnSync(process.execPath, [SCRIPT_PATH, '--job-dir', jobDir, '--binary', '/nonexistent',
    '--height-mm', '22', '--base-mm', '20'], { encoding: 'utf8' });
  assert.equal(partial.status, 2);
  const prop = spawnSync(process.execPath, [SCRIPT_PATH, '--job-dir', jobDir, '--binary', '/nonexistent',
    '--length-mm', '22'], { encoding: 'utf8' });
  assert.equal(prop.status, 1);
  assert.match(prop.stdout, /^result: failed\nerror: script-missing\n/);
});
