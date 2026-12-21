// Tests for the miniature-views command line: the four views and the sheet of a cube,
// with and without a reference PNG, and the error paths.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { box } from './lib/test-meshes.mjs';
import { writeBinaryStl } from './lib/stl.mjs';
import { encodePng, pngSize } from '../../../../scripts/lib/png.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-views.mjs');

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'miniature-views-'));
}

function runCli(args) {
  const res = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

function makeJob(root, id, mesh) {
  const dir = path.join(root, '.campaign', 'state', 'miniatures', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'prepared.stl'), writeBinaryStl(mesh));
  return dir;
}

/** A 40x80 RGB reference: left half red, right half blue. */
function referenceBytes(width, height) {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = 3 * (y * width + x);
      if (x < width / 2) rgb[i] = 255; else rgb[i + 2] = 255;
    }
  }
  return encodePng(width, height, rgb);
}

test('a cube job writes four 512 views and a sheet of four views', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = makeJob(root, 'job-cube', box(0, 0, 0, 20, 20, 20));

  const res = runCli([root, '--job', 'job-cube']);

  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^result: ok$/m);
  assert.match(res.stdout, /^sheet: \.campaign\/state\/miniatures\/job-cube\/views\/sheet\.png$/m);
  assert.match(res.stdout, /^views: \.campaign\/state\/miniatures\/job-cube\/views$/m);
  assert.match(res.stdout, /^exit: 0$/m);
  for (const view of ['front', 'back', 'left', 'right']) {
    const size = pngSize(fs.readFileSync(path.join(dir, 'views', `${view}.png`)));
    assert.deepEqual(size, { width: 512, height: 512 }, view);
  }
  assert.deepEqual(pngSize(fs.readFileSync(path.join(dir, 'views', 'sheet.png'))), { width: 2048, height: 512 });
});

test('with a reference the sheet starts with the reference scaled to 512 high', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = makeJob(root, 'job-ref', box(0, 0, 0, 20, 20, 20));
  fs.writeFileSync(path.join(root, 'reference.png'), referenceBytes(40, 80));

  const res = runCli([root, '--job', 'job-ref', '--reference', 'reference.png']);

  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /^result: ok$/m);
  // 40x80 scaled to 512 high keeps the aspect: 256 wide, then four 512 views.
  assert.deepEqual(pngSize(fs.readFileSync(path.join(dir, 'views', 'sheet.png'))), { width: 2304, height: 512 });
});

test('a missing job is an error with exit 1', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const res = runCli([root, '--job', 'nope']);

  assert.equal(res.status, 1, res.stdout);
  assert.match(res.stdout, /^result: error$/m);
  assert.match(res.stdout, /^message: no prepared model at /m);
});

test('a reference that is not a PNG is an error with exit 1, not a crash', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  makeJob(root, 'job-bad', box(0, 0, 0, 20, 20, 20));
  fs.writeFileSync(path.join(root, 'reference.png'), 'not a picture');

  const res = runCli([root, '--job', 'job-bad', '--reference', 'reference.png']);

  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stdout, /^result: error$/m);
  assert.match(res.stdout, /^message: reference image cannot be read/m);
});

test('a missing argument is a usage error with exit 2', (t) => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const res = runCli([root]);

  assert.equal(res.status, 2);
  assert.match(res.stderr, /usage: node miniature-views\.mjs/);
});
