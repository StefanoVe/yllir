// Tests for the miniature-check command line: a closed box, an open box, a failed base merge,
// the --stl mode, a missing job and missing arguments.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { box, openBox } from './lib/test-meshes.mjs';
import { writeBinaryStl } from './lib/stl.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-check.mjs');

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'miniature-check-'));
}

function runCli(args) {
  const res = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function makeJob(root, id, mesh, prepare) {
  const dir = path.join(root, '.campaign', 'state', 'miniatures', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prepared.stl'), writeBinaryStl(mesh));
  if (prepare) fs.writeFileSync(path.join(dir, 'prepare.json'), JSON.stringify(prepare));
  return dir;
}

test('a closed 20x20x30 box passes and writes check.json in the job folder', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = makeJob(root, 'job-a', box(0, 0, 0, 20, 20, 30));

  const res = runCli([root, '--job', 'job-a']);

  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^outcome: pass$/m);
  assert.match(res.stdout, /^report: \.campaign\/state\/miniatures\/job-a\/check\.json$/m);
  const text = fs.readFileSync(path.join(dir, 'check.json'), 'utf8');
  assert.ok(text.endsWith('}\n'));
  const report = JSON.parse(text);
  assert.equal(report.outcome, 'pass');
  assert.equal(report.closed, true);
  assert.deepEqual(report.failures, []);
});

test('an open box fails with open-edges and exit 1', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  makeJob(root, 'job-open', openBox(0, 0, 0, 20, 20, 30));

  const res = runCli([root, '--job', 'job-open']);

  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stdout, /^outcome: fail$/m);
  assert.match(res.stdout, /^failure: open-edges$/m);
});

test('a failed base merge adds base-merge-failed after the other failures', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  makeJob(root, 'job-base', openBox(0, 0, 0, 20, 20, 30), { base_merge: 'failed' });

  const res = runCli([root, '--job', 'job-base']);

  assert.equal(res.status, 1, res.stdout);
  const failureLines = res.stdout.split('\n').filter((l) => l.startsWith('failure: '));
  assert.deepEqual(failureLines, ['failure: open-edges', 'failure: base-merge-failed']);
  const report = JSON.parse(fs.readFileSync(
    path.join(root, '.campaign', 'state', 'miniatures', 'job-base', 'check.json'), 'utf8'));
  assert.equal(report.outcome, 'fail');
  assert.deepEqual(report.failures, ['open-edges', 'base-merge-failed']);
});

test('a failed base merge on a closed box still fails the job', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  makeJob(root, 'job-merged', box(0, 0, 0, 20, 20, 30), { base_merge: 'failed' });

  const res = runCli([root, '--job', 'job-merged']);

  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stdout, /^outcome: fail$/m);
  assert.match(res.stdout, /^failure: base-merge-failed$/m);
});

test('--stl writes check.json beside the file', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'out');
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'model.stl'), writeBinaryStl(box(0, 0, 0, 20, 20, 30)));

  const res = runCli([root, '--stl', 'out/model.stl']);

  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /^outcome: pass$/m);
  assert.match(res.stdout, /^report: out\/check\.json$/m);
  assert.ok(fs.existsSync(path.join(folder, 'check.json')));
});

test('a missing job reports error not-found and exits 1', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const res = runCli([root, '--job', 'no-such-job']);

  assert.equal(res.status, 1);
  assert.match(res.stdout, /^error: not-found$/m);
  assert.match(res.stdout, /^message: /m);
});

test('no arguments prints usage on stderr and exits 2', () => {
  const res = runCli([]);

  assert.equal(res.status, 2);
  assert.match(res.stderr, /usage: node miniature-check\.mjs/);
});
