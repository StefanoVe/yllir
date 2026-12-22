// Tests for py/prepare.py: hole filling, internal shells (off the axis and on the seam ray),
// a small external fragment, a large external part that breaks the base merge, and a plain
// figure that passes the miniature check.
// Needs a miniature Python environment: YLLIR_TEST_PYTHON, else the first ready route; else skipped.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { box, cylinder, merge, toBinaryStl } from './lib/test-meshes.mjs';
import { loadManifest, readReady, resolveDataDir } from '../../../../scripts/lib/third-party/install.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PREPARE = path.join(HERE, 'py', 'prepare.py');
const CHECK = path.join(HERE, 'miniature-check.mjs');

/** The Python of the first ready miniature route, or null when none is installed. */
function findPython() {
  if (process.env.YLLIR_TEST_PYTHON) return process.env.YLLIR_TEST_PYTHON;
  const dataDir = resolveDataDir(undefined);
  for (const name of ['triposr', 'hunyuan3d-mlx']) {
    try {
      const ready = readReady(dataDir, loadManifest(name));
      if (ready) return ready.python;
    } catch {
      // a missing or unreadable manifest is not a ready route
    }
  }
  return null;
}

const PYTHON = findPython();
const SKIP = PYTHON ? false : 'no miniature Python environment installed';
// A plain python3 from PATH, for the checks that need no third-party package to be importable.
const PLAIN_PYTHON = spawnSync('python3', ['-c', 'pass']).status === 0 ? 'python3' : null;
const FAST_SIMPLIFICATION = PYTHON !== null && spawnSync(PYTHON, ['-c', 'import fast_simplification']).status === 0;

function makeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prepare-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Writes the raw mesh as binary STL and runs prepare.py on it; returns the parsed prepare.json. */
function prepareMesh(dir, mesh, extraArgs = []) {
  const raw = path.join(dir, 'raw.stl');
  const outDir = path.join(dir, 'job');
  fs.writeFileSync(raw, toBinaryStl(mesh));
  const res = spawnSync(PYTHON, [
    PREPARE,
    '--raw', raw,
    '--out-dir', outDir,
    '--up-axis', 'z',
    '--height-mm', '32',
    '--base-mm', '25',
    '--base-thickness-mm', '3',
    '--budget-triangles', '399998',
    ...extraArgs,
  ], { encoding: 'utf8' });
  assert.equal(res.status, 0, `prepare.py failed:\n${res.stdout}\n${res.stderr}`);
  const record = JSON.parse(fs.readFileSync(path.join(outDir, 'prepare.json'), 'utf8'));
  return { record, prepared: path.join(outDir, 'prepared.stl') };
}

/** The cylinder of the cases: radius 6, height 25, 48 segments, standing on z=0. */
function figure() {
  return cylinder(0, 0, 0, 25, 6, 48);
}

/** A folder with one module that cannot be imported: it raises ImportError with the given message. */
function blockingModule(t, name, message) {
  const dir = makeDir(t);
  fs.writeFileSync(path.join(dir, `${name}.py`), `raise ImportError(${JSON.stringify(message)})\n`);
  return dir;
}

/** Runs prepare.py on a mesh with the given budget and environment; returns the result and the job folder. */
function runPrepare(dir, mesh, budget, env = process.env) {
  const raw = path.join(dir, 'raw.stl');
  const outDir = path.join(dir, 'job');
  fs.writeFileSync(raw, toBinaryStl(mesh));
  const res = spawnSync(PYTHON, [
    PREPARE,
    '--raw', raw,
    '--out-dir', outDir,
    '--up-axis', 'z',
    '--height-mm', '32',
    '--base-mm', '25',
    '--base-thickness-mm', '3',
    '--budget-triangles', String(budget),
  ], { encoding: 'utf8', env });
  return { res, outDir };
}

/** Removes triangles by index (triangle numbers, three indices each). */
function removeTriangles(mesh, indices) {
  const drop = new Set(indices);
  const triangles = [];
  for (let t = 0; t < mesh.triangles.length / 3; t++) {
    if (!drop.has(t)) triangles.push(...mesh.triangles.slice(3 * t, 3 * t + 3));
  }
  return { positions: mesh.positions, triangles };
}

test('a small hole in the side wall is filled and the base merges', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  // Triangles 0 and 1 are the two side faces of the first segment: adjacent, so one open quad.
  const holed = removeTriangles(figure(), [0, 1]);

  const { record } = prepareMesh(dir, holed);

  assert.ok(record.holes_filled >= 1, `holes_filled ${record.holes_filled}`);
  assert.equal(record.base_merge, 'ok', record.base_merge_message);
});

test('a box fully inside the figure, off the axis, is removed as an internal shell', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  const mesh = merge(figure(), box(0.3, 0.2, 10, 2.3, 2.2, 15));

  const { record } = prepareMesh(dir, mesh);

  assert.ok(record.removed.some((r) => r.kind === 'internal-shell'), JSON.stringify(record.removed));
});

test('a box fully inside the figure, on the seam ray, is removed as an internal shell', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  // Centroid on the axis: the +X ray from it passes the seam vertex at angle 0.
  const mesh = merge(figure(), box(-1, -1, 10, 1, 1, 15));

  const { record } = prepareMesh(dir, mesh);

  assert.ok(record.removed.some((r) => r.kind === 'internal-shell'), JSON.stringify(record.removed));
});

test('a tiny fragment 8 mm away from the figure is removed as a small fragment', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  // 0.3 mm cube at 8 mm from the wall (wall at x=6): about 0.38 mm after the 1.28 scale.
  const mesh = merge(figure(), box(13.85, -0.15, 12.35, 14.15, 0.15, 12.65));

  const { record } = prepareMesh(dir, mesh);

  assert.ok(record.removed.some((r) => r.kind === 'small-fragment'), JSON.stringify(record.removed));
});

test('a 6 mm part 15 mm away is flagged as an external shell and the base merge fails', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  // 6 mm cube whose near face is 15 mm from the wall (wall at x=6): x from 21 to 27.
  const mesh = merge(figure(), box(21, -3, 9.5, 27, 3, 15.5));

  const { record } = prepareMesh(dir, mesh);

  assert.ok(record.flagged.some((f) => f.kind === 'external-shell'), JSON.stringify(record.flagged));
  assert.equal(record.base_merge, 'failed');
});

test('a model facing +X is turned so the front faces -Y and the turn is recorded', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  // Marker box on the +X side, 0.5 mm off the wall (x=6): 2.5 mm along X, 2 mm along Y, 5 mm high.
  const mesh = merge(figure(), box(6.5, -1, 10, 9, 1, 15));

  const { record } = prepareMesh(dir, mesh, ['--front-axis=+x']);

  assert.equal(record.front_axis, '+x');
  const marker = record.flagged.find((f) => f.kind === 'external-shell');
  assert.ok(marker, JSON.stringify(record.flagged));
  // After the turn the marker's X length (2.5 mm x 1.28 scale) lies along Y: 3.2 mm, and its Y length 2.56 mm along X.
  assert.deepEqual(marker.extents_mm.slice(0, 2), [2.56, 3.2]);
});

test('a plain figure merges its base and passes the miniature check', { skip: SKIP }, (t) => {
  const dir = makeDir(t);

  const { record, prepared } = prepareMesh(dir, figure());

  assert.equal(record.base_merge, 'ok', record.base_merge_message);
  const res = spawnSync(process.execPath, [CHECK, '.', '--stl', prepared], { cwd: dir, encoding: 'utf8' });
  assert.doesNotMatch(res.stdout, /^failure: /m, res.stdout + res.stderr);
});

test('without manifold3d the script prints the three failure lines and exits 1 before anything else', { skip: PLAIN_PYTHON ? false : 'no python3 on PATH' }, (t) => {
  const block = blockingModule(t, 'manifold3d', "No module named 'manifold3d'");

  const res = spawnSync(PLAIN_PYTHON, [PREPARE], { encoding: 'utf8', env: { ...process.env, PYTHONPATH: block } });

  assert.equal(res.status, 1, res.stderr);
  assert.equal(res.stdout, "result: failed\nerror: missing-package\nmessage: No module named 'manifold3d'\n");
});

test('without fast_simplification a mesh over the budget fails as missing-package, not as a traceback', { skip: SKIP }, (t) => {
  const dir = makeDir(t);
  const block = blockingModule(t, 'fast_simplification', "No module named 'fast_simplification'");
  // 300 segments: about 900 triangles, over the budget of 2500 less the reserve of 2000.
  const { res } = runPrepare(dir, cylinder(0, 0, 0, 25, 6, 300), 2500, { ...process.env, PYTHONPATH: block });

  assert.equal(res.status, 1, res.stdout + res.stderr);
  assert.match(res.stdout, /^error: missing-package$/m);
  assert.match(res.stdout, /^message: .*fast_simplification/m);
  assert.doesNotMatch(res.stderr, /Traceback/);
});

test('a mesh over the budget is decimated and stays within it', { skip: FAST_SIMPLIFICATION ? false : 'fast_simplification is not installed' }, (t) => {
  const dir = makeDir(t);
  const { res, outDir } = runPrepare(dir, cylinder(0, 0, 0, 25, 6, 300), 2500);

  assert.equal(res.status, 0, res.stdout + res.stderr);
  const record = JSON.parse(fs.readFileSync(path.join(outDir, 'prepare.json'), 'utf8'));
  assert.equal(record.decimated, true);
  assert.equal(record.base_merge, 'ok', record.base_merge_message);
  assert.ok(record.prepared_triangles <= 2500, `prepared_triangles ${record.prepared_triangles}`);
});
