import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { summarize } from './lib/results.mjs';
import { DEFAULT_TOLERANCE_POINTS, compare } from './regression-gate.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'regression-gate.mjs');
const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** Records of one case and model, one per pass value, under one hash and dated from day (minutes apart). */
function runs(hash, passes, { day = 1, model = 'haiku', caseName = 'entry-go-back' } = {}) {
  return passes.map((pass, index) => ({
    case: caseName,
    run: index + 1,
    date: new Date(Date.UTC(2026, 10, day, 10, index)).toISOString(),
    model,
    instructions_hash: hash,
    pass,
    checks: {},
  }));
}

/** A set of `total` runs of which the first `passed` pass. */
function sample(total, passed) {
  return Array.from({ length: total }, (_, index) => index < passed);
}

/** The comparison of the previous set (hash old) with the current set (hash new). */
function compareSets(previousPasses, currentPasses, tolerance) {
  const records = [
    ...runs('old', previousPasses, { day: 1 }),
    ...runs('new', currentPasses, { day: 10 }),
  ];
  return tolerance === undefined ? compare(summarize(records)) : compare(summarize(records), tolerance);
}

/** A temporary results folder holding the records in one file. */
function fixtureDir(records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-gate-'));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'g.jsonl'), records.map((r) => JSON.stringify(r)).join('\n'));
  return dir;
}

/** Runs the script; returns its exit status and output, without throwing on a non-zero exit. */
function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', stdio: 'pipe' });
    return { status: 0, stdout, stderr: '' };
  } catch (err) {
    return { status: err.status, stdout: err.stdout, stderr: err.stderr };
  }
}

test('the default tolerance is 10 percentage points', () => {
  assert.equal(DEFAULT_TOLERANCE_POINTS, 10);
});

test('a drop of exactly 10 points is not blocked', () => {
  const [item] = compareSets(sample(10, 10), sample(10, 9));
  assert.equal(item.status, 'ok');
  assert.ok(Math.abs(item.drop - 0.1) < 1e-9);
});

test('a drop of 11 points is blocked by the default', () => {
  const [item] = compareSets(sample(100, 100), sample(100, 89));
  assert.equal(item.status, 'blocked');
  assert.ok(Math.abs(item.drop - 0.11) < 1e-9);
  assert.equal(item.previous_hash, 'old');
  assert.equal(item.current_hash, 'new');
});

test('a drop of 34 points passes with a tolerance of 34 and is blocked by the default', () => {
  const [passing] = compareSets(sample(100, 100), sample(100, 66), 34);
  assert.equal(passing.status, 'ok');
  const [blocked] = compareSets(sample(100, 100), sample(100, 66));
  assert.equal(blocked.status, 'blocked');
});

test('a drop of two runs in three (3 to 1 of 3) is blocked', () => {
  const [item] = compareSets([true, true, true], [true, false, false]);
  assert.equal(item.status, 'blocked');
  assert.ok(Math.abs(item.drop - 2 / 3) < 1e-9);
});

test('equal pass rates are ok', () => {
  const [item] = compareSets([true, false, true], [false, true, true]);
  assert.equal(item.drop, 0);
  assert.equal(item.status, 'ok');
});

test('an improvement is ok', () => {
  const [item] = compareSets(sample(10, 5), sample(10, 10));
  assert.equal(item.status, 'ok');
  assert.ok(item.drop < 0);
});

test('a case with only one group is no-baseline and does not block', () => {
  const items = compare(summarize(runs('only', [false, false, false])));
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'no-baseline');
  assert.equal(items[0].previous_hash, null);
  assert.equal(items[0].previous_rate, null);
  assert.equal(items[0].drop, null);
});

test('the previous group is the one before the latest by its newest run, not by array order', () => {
  const records = [
    ...runs('new', [false, false, false], { day: 20 }),
    ...runs('old', [true, true, true], { day: 1 }),
  ];
  const [item] = compare(summarize(records));
  assert.equal(item.current_hash, 'new');
  assert.equal(item.previous_hash, 'old');
  assert.equal(item.status, 'blocked');
});

test('models are compared only with the same model', () => {
  const records = [
    ...runs('a', [true, true, true], { day: 1, model: 'haiku' }),
    ...runs('b', [false, false, false], { day: 10, model: 'sonnet' }),
  ];
  const items = compare(summarize(records));
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.status === 'no-baseline'));
});

test('groups for different models of the same case are compared separately', () => {
  const records = [
    ...runs('old', sample(10, 10), { day: 1, model: 'haiku' }),
    ...runs('new', sample(10, 10), { day: 10, model: 'haiku' }),
    ...runs('old', sample(10, 10), { day: 1, model: 'sonnet' }),
    ...runs('new', sample(10, 5), { day: 10, model: 'sonnet' }),
  ];
  const items = compare(summarize(records));
  assert.equal(items.length, 2);
  const haiku = items.find((item) => item.model === 'haiku');
  const sonnet = items.find((item) => item.model === 'sonnet');
  assert.equal(haiku.status, 'ok');
  assert.equal(sonnet.status, 'blocked');
  assert.equal(sonnet.previous_rate, 1);
  assert.equal(sonnet.current_rate, 0.5);
});

test('the CLI exits 1 when a case is blocked', () => {
  const dir = fixtureDir([...runs('old', [true, true, true], { day: 1 }), ...runs('new', [false, false, false], { day: 10 })]);
  const result = runCli(['--results', dir]);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /^BLOCKED /m);
});

test('the CLI exits 0 when a drop of 10 points is not blocked by the default', () => {
  const dir = fixtureDir([...runs('old', sample(10, 10), { day: 1 }), ...runs('new', sample(10, 9), { day: 10 })]);
  const result = runCli(['--results', dir]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /^ok /m);
});

test('the CLI accepts --tolerance 34 in percentage points', () => {
  const dir = fixtureDir([...runs('old', sample(100, 100), { day: 1 }), ...runs('new', sample(100, 66), { day: 10 })]);
  assert.equal(runCli(['--results', dir, '--tolerance', '34']).status, 0);
  assert.equal(runCli(['--results', dir]).status, 1);
});

test('the CLI exits 2 on a tolerance above 100 or not a number', () => {
  const dir = fixtureDir([...runs('old', [true, true, true], { day: 1 }), ...runs('new', [true, true, true], { day: 10 })]);
  for (const value of ['150', 'abc', '', '-1']) {
    const result = runCli(['--results', dir, '--tolerance', value]);
    assert.equal(result.status, 2, `value ${JSON.stringify(value)}`);
    assert.match(result.stderr, /--tolerance must be a number from 0 to 100 \(percentage points\)/);
  }
});
