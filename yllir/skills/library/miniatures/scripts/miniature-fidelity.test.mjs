// Tests for miniature-fidelity: recording each review in fidelity.json, the next step (accept,
// ask, retry, give-up at the attempt cap), the refusal of an accept with a low score, and the command line.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recordFidelity } from './miniature-fidelity.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-fidelity.mjs');
const FIXED_DATE = new Date('2026-12-21T10:00:00.000Z');
const now = () => FIXED_DATE;
const JOB = 'job-20261221-100000-ab12';

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'miniature-fidelity-'));
  fs.mkdirSync(path.join(root, '.campaign', 'state', 'miniatures', JOB), { recursive: true });
  return root;
}

function jobDir(root) {
  return path.join(root, '.campaign', 'state', 'miniatures', JOB);
}

function readFidelity(root) {
  return JSON.parse(fs.readFileSync(path.join(jobDir(root), 'fidelity.json'), 'utf8'));
}

function review(root, overrides = {}) {
  return recordFidelity({
    root, job: JOB, verdict: 'retry', details: 3, pose: 3, style: 3, note: null, now,
    maxAttempts: 4, ...overrides,
  });
}

test('the first review is attempt 1 and is written to fidelity.json with its scores and time', () => {
  const root = makeRoot();
  const result = review(root, { details: 4, pose: 5, style: 3, note: 'Helmet crest is flat.' });
  assert.deepEqual(result, { result: 'ok', attempt: 1, next: 'retry' });
  assert.deepEqual(readFidelity(root), {
    attempts: [{
      attempt: 1, verdict: 'retry', details: 4, pose: 5, style: 3,
      note: 'Helmet crest is flat.', at: '2026-12-21T10:00:00.000Z',
    }],
  });
});

test('each review appends, and attempt defaults to the recorded count plus one', () => {
  const root = makeRoot();
  review(root);
  const second = review(root, { verdict: 'retry' });
  assert.equal(second.attempt, 2);
  const third = review(root, { verdict: 'retry' });
  assert.equal(third.attempt, 3);
  assert.equal(readFidelity(root).attempts.length, 3);
  assert.deepEqual(readFidelity(root).attempts.map((a) => a.attempt), [1, 2, 3]);
});

test('an accept gives next accept at any attempt', () => {
  const root = makeRoot();
  review(root);
  const result = review(root, { verdict: 'accept', details: 4, pose: 4, style: 3 });
  assert.deepEqual(result, { result: 'ok', attempt: 2, next: 'accept' });
});

test('a retry below the cap gives next retry', () => {
  const root = makeRoot();
  assert.equal(review(root, { maxAttempts: 4 }).next, 'retry');
  assert.equal(review(root, { maxAttempts: 4 }).next, 'retry');
  assert.equal(review(root, { maxAttempts: 4 }).next, 'retry');
});

test('a retry at the cap gives next give-up', () => {
  const root = makeRoot();
  for (let i = 0; i < 3; i++) review(root, { maxAttempts: 4 });
  const fourth = review(root, { maxAttempts: 4 });
  assert.deepEqual(fourth, { result: 'ok', attempt: 4, next: 'give-up' });
});

test('the cap is read from defaults.yaml when no cap is passed (4 attempts)', () => {
  const root = makeRoot();
  const results = [];
  for (let i = 0; i < 4; i++) {
    results.push(recordFidelity({ root, job: JOB, verdict: 'retry', details: 2, pose: 2, style: 2, now }));
  }
  assert.deepEqual(results.map((r) => r.next), ['retry', 'retry', 'retry', 'give-up']);
});

test('an accept with a score of 2 is refused with accept-with-low-score and writes nothing', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'accept', details: 2, pose: 4, style: 4 });
  assert.equal(result.result, 'refused');
  assert.equal(result.error, 'accept-with-low-score');
  assert.match(result.message, /details/);
  assert.equal(fs.existsSync(path.join(jobDir(root), 'fidelity.json')), false);
});

test('an accept with all scores at 3 is recorded', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'accept', details: 3, pose: 3, style: 3 });
  assert.equal(result.next, 'accept');
});

test('a retry with low scores is recorded: the floor applies to accept only', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'retry', details: 1, pose: 1, style: 1 });
  assert.equal(result.result, 'ok');
  assert.equal(result.next, 'retry');
});

test('a missing job gives job-missing and writes nothing', () => {
  const root = makeRoot();
  const result = recordFidelity({ root, job: 'job-nope', verdict: 'retry', details: 3, pose: 3, style: 3, now });
  assert.deepEqual(result, { result: 'refused', error: 'job-missing', message: 'there is no miniature job job-nope' });
});

test('an explicit attempt number that is already recorded is refused', () => {
  const root = makeRoot();
  review(root);
  const result = review(root, { attempt: 1 });
  assert.equal(result.error, 'attempt-exists');
  assert.equal(readFidelity(root).attempts.length, 1);
});

test('an unreadable fidelity.json is refused and left as it is', () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(jobDir(root), 'fidelity.json'), '{ not json');
  const result = review(root);
  assert.equal(result.error, 'fidelity-unreadable');
  assert.equal(fs.readFileSync(path.join(jobDir(root), 'fidelity.json'), 'utf8'), '{ not json');
});

test('the CLI records a review and prints attempt and next, exit 0', () => {
  const root = makeRoot();
  const res = spawnSync(process.execPath, [
    CLI, root, '--job', JOB, '--verdict', 'retry', '--details', '3', '--pose', '4', '--style', '3',
    '--note', 'Pose is right.',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^attempt: 1$/m);
  assert.match(res.stdout, /^next: retry$/m);
  assert.match(res.stdout, /^exit: 0$/m);
  assert.equal(readFidelity(root).attempts[0].note, 'Pose is right.');
});

test('the CLI reports job-missing with exit 1', () => {
  const root = makeRoot();
  const res = spawnSync(process.execPath, [
    CLI, root, '--job', 'job-nope', '--verdict', 'retry', '--details', '3', '--pose', '3', '--style', '3',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /^error: job-missing$/m);
  assert.match(res.stdout, /^exit: 1$/m);
});

test('the CLI refuses an accept with a low score with exit 1 and records nothing', () => {
  const root = makeRoot();
  const res = spawnSync(process.execPath, [
    CLI, root, '--job', JOB, '--verdict', 'accept', '--details', '5', '--pose', '2', '--style', '4',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /^error: accept-with-low-score$/m);
  assert.equal(fs.existsSync(path.join(jobDir(root), 'fidelity.json')), false);
});

test('the CLI with a score out of range or a bad verdict is a usage error: exit 2', () => {
  const root = makeRoot();
  const bad = [
    ['--verdict', 'retry', '--details', '6', '--pose', '3', '--style', '3'],
    ['--verdict', 'retry', '--details', '0', '--pose', '3', '--style', '3'],
    ['--verdict', 'retry', '--details', '3.5', '--pose', '3', '--style', '3'],
    ['--verdict', 'maybe', '--details', '3', '--pose', '3', '--style', '3'],
    ['--verdict', 'retry', '--details', '3', '--pose', '3'],
    ['--verdict', 'retry', '--details', '3', '--pose', '3', '--style', '3', '--attempt', '0'],
  ];
  for (const extra of bad) {
    const res = spawnSync(process.execPath, [CLI, root, '--job', JOB, ...extra], { encoding: 'utf8' });
    assert.equal(res.status, 2, `expected usage error for ${extra.join(' ')}`);
  }
});

test('the CLI with no arguments is a usage error: exit 2', () => {
  const res = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(res.status, 2);
});

test('a refine below the cap gives next ask and is written with verdict refine', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'refine', details: 3, pose: 4, style: 3, maxAttempts: 4 });
  assert.deepEqual(result, { result: 'ok', attempt: 1, next: 'ask' });
  assert.equal(readFidelity(root).attempts[0].verdict, 'refine');
});

test('a refine at the cap gives next give-up', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'refine', details: 3, pose: 3, style: 3, attempt: 4, maxAttempts: 4 });
  assert.deepEqual(result, { result: 'ok', attempt: 4, next: 'give-up' });
});

test('a refine with a score of 2 is refused with refine-with-low-score and writes nothing', () => {
  const root = makeRoot();
  const result = review(root, { verdict: 'refine', details: 2, pose: 4, style: 4 });
  assert.equal(result.result, 'refused');
  assert.equal(result.error, 'refine-with-low-score');
  assert.match(result.message, /^refine /);
  assert.equal(fs.existsSync(path.join(jobDir(root), 'fidelity.json')), false);
});

test('the CLI with --verdict refine prints next: ask, exit 0', () => {
  const root = makeRoot();
  const res = spawnSync(process.execPath, [
    CLI, root, '--job', JOB, '--verdict', 'refine', '--details', '3', '--pose', '4', '--style', '3',
  ], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^next: ask$/m);
  assert.match(res.stdout, /^exit: 0$/m);
});
