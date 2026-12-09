import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMesh } from './mesh-check.mjs';
import { box, merge, openBox, flippedBox, cylinder, alongX, tShape, thinPlate } from './test-meshes.mjs';

const PROFILE = {
  printer: { volume_mm: [220, 220, 250], min_wall_mm: 0.8, max_overhang_deg: 45 },
  size_mb: { target: 20, max: 40 },
};

/**
 * Closed prism (y 0..10) whose underside is a slope: the underside face is `deg` degrees from
 * straight down. XZ profile (0,0), (20,s), (20,s+10), (0,s+10) with s = 20 tan(deg).
 */
function ramp(deg) {
  const s = 20 * Math.tan((deg * Math.PI) / 180);
  const poly = [[0, 0], [20, s], [20, s + 10], [0, s + 10]];
  const depth = 10;
  const N = poly.length;
  const cx = poly.reduce((a, p) => a + p[0], 0) / N;
  const cz = poly.reduce((a, p) => a + p[1], 0) / N;
  const positions = [];
  for (const [x, z] of poly) positions.push(x, 0, z);
  for (const [x, z] of poly) positions.push(x, depth, z);
  const triangles = [];
  const addTri = (a, b, c, out) => {
    const P = (i) => positions.slice(i * 3, i * 3 + 3);
    const [p, q, r] = [P(a), P(b), P(c)];
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    if (n[0] * out[0] + n[1] * out[1] + n[2] * out[2] >= 0) triangles.push(a, b, c);
    else triangles.push(a, c, b);
  };
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const out = [(poly[i][0] + poly[j][0]) / 2 - cx, 0, (poly[i][1] + poly[j][1]) / 2 - cz];
    addTri(i, j, j + N, out);
    addTri(i, j + N, i + N, out);
  }
  for (let i = 1; i < N - 1; i++) {
    addTri(0, i, i + 1, [0, -1, 0]);
    addTri(N, N + i, N + i + 1, [0, 1, 0]);
  }
  return { positions, triangles };
}

test('max_overhang_deg is measured from vertical: a face 20 degrees from down overhangs at 30, one 70 degrees from down does not', () => {
  const profile30 = { ...PROFILE, printer: { ...PROFILE.printer, max_overhang_deg: 30 } };
  const steep = checkMesh(ramp(20), profile30);
  const shallow = checkMesh(ramp(70), profile30);
  assert.equal(steep.closed, true);
  assert.equal(shallow.closed, true);
  assert.ok(steep.overhang.area_mm2 > 0, '20-degree face must count');
  assert.equal(shallow.overhang.area_mm2, 0, '70-degree face must not count');
  const middle = checkMesh(ramp(50), profile30);
  assert.ok(middle.overhang.area_mm2 > 0, '50-degree face must count at 30');
});

test('closed box 20x20x30 passes with one part and a flat base', () => {
  const report = checkMesh(box(0, 0, 0, 20, 20, 30), PROFILE);
  assert.equal(report.outcome, 'pass');
  assert.equal(report.closed, true);
  assert.equal(report.orientation_consistent, true);
  assert.equal(report.parts, 1);
  assert.equal(report.flat_base.ok, true);
  assert.deepEqual(report.failures, []);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.dimensions_mm, [20, 20, 30]);
  assert.equal(report.thickness.min_mm, 0.8);
});

test('open box fails with open-edges', () => {
  const report = checkMesh(openBox(0, 0, 0, 20, 20, 30), PROFILE);
  assert.equal(report.outcome, 'fail');
  assert.equal(report.closed, false);
  assert.ok(report.failures.includes('open-edges'));
});

test('box with one flipped triangle fails with orientation', () => {
  const report = checkMesh(flippedBox(0, 0, 0, 20, 20, 30), PROFILE);
  assert.equal(report.outcome, 'fail');
  assert.equal(report.closed, true);
  assert.equal(report.orientation_consistent, false);
  assert.ok(report.failures.includes('orientation'));
});

test('two separate boxes fail with parts', () => {
  const report = checkMesh(merge(box(0, 0, 0, 10, 10, 10), box(30, 0, 0, 40, 10, 10)), PROFILE);
  assert.equal(report.outcome, 'fail');
  assert.equal(report.parts, 2);
  assert.ok(report.failures.includes('parts'));
});

test('a cylinder lying on its side fails with no-flat-base', () => {
  const report = checkMesh(alongX(cylinder(0, 0, 0, 30, 5, 64)), PROFILE);
  assert.equal(report.flat_base.ok, false);
  assert.ok(report.failures.includes('no-flat-base'));
});

test('a box 300 mm long fails with too-large', () => {
  const report = checkMesh(box(0, 0, 0, 300, 10, 10), PROFILE);
  assert.equal(report.fits_volume, false);
  assert.ok(report.failures.includes('too-large'));
});

test('a T-shaped overhang warns with overhang', () => {
  const report = checkMesh(tShape(), PROFILE);
  assert.ok(report.warnings.includes('overhang'));
  assert.ok(report.overhang.share > 0.10);
});

test('a thin plate warns with thin', () => {
  const report = checkMesh(thinPlate(), PROFILE);
  assert.ok(report.warnings.includes('thin'));
  assert.ok(report.thickness.thin_area_mm2 > 0);
});

test('a measured thin area below 1 mm2 does not warn with thin', () => {
  // A solid box with a 0.3 mm tab attached: the tab's thin area is measured above 0 but below 1 mm2.
  const mesh = merge(box(0, 0, 0, 20, 20, 30), box(20, 8, 10, 20.3, 8.3, 10.3));
  const report = checkMesh(mesh, PROFILE);
  assert.ok(report.thickness.thin_area_mm2 > 0, 'the tab must be measured as thin');
  assert.ok(report.thickness.thin_area_mm2 < 1, 'the tab must stay under 1 mm2');
  assert.equal(report.warnings.includes('thin'), false);
});

test('file size warns between target and max, fails above max', () => {
  const warn = checkMesh(box(0, 0, 0, 20, 20, 30), PROFILE, { fileBytes: 25e6 });
  assert.ok(warn.warnings.includes('size-warning'));
  assert.equal(warn.within_target, false);
  assert.equal(warn.within_max, true);
  const fail = checkMesh(box(0, 0, 0, 20, 20, 30), PROFILE, { fileBytes: 45e6 });
  assert.equal(fail.outcome, 'fail');
  assert.ok(fail.failures.includes('over-size-limit'));
});

test('a mesh of about 400000 triangles checks in under 60 seconds', (t) => {
  const mesh = cylinder(0, 0, 0, 20, 10, 100000);
  assert.equal(mesh.triangles.length / 3, 400000);
  const started = Date.now();
  const report = checkMesh(mesh, PROFILE);
  const elapsed = Date.now() - started;
  t.diagnostic(`checked 400000 triangles in ${elapsed} ms`);
  assert.equal(report.closed, true);
  assert.ok(elapsed < 60000, `took ${elapsed} ms`);
});
