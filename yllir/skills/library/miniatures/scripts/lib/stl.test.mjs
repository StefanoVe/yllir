import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStl, writeBinaryStl } from './stl.mjs';
import { box } from './test-meshes.mjs';

/** Builds an ASCII STL text of a mesh, one facet per triangle. */
function asciiStl(mesh) {
  const lines = ['solid cube'];
  const { positions, triangles } = mesh;
  for (let t = 0; t < triangles.length; t += 3) {
    lines.push('  facet normal 0 0 0', '    outer loop');
    for (let k = 0; k < 3; k++) {
      const v = triangles[t + k] * 3;
      lines.push(`      vertex ${positions[v]} ${positions[v + 1]} ${positions[v + 2]}`);
    }
    lines.push('    endloop', '  endfacet');
  }
  lines.push('endsolid cube');
  return Buffer.from(lines.join('\n'), 'utf8');
}

test('binary STL cube parses to 8 vertices and 12 triangles', () => {
  const cube = box(0, 0, 0, 1, 1, 1);
  const parsed = parseStl(writeBinaryStl(cube));
  assert.equal(parsed.positions.length / 3, 8);
  assert.equal(parsed.triangles.length / 3, 12);
  assert.ok(parsed.positions instanceof Float64Array);
  assert.ok(parsed.triangles instanceof Uint32Array);
});

test('ASCII STL cube parses to 8 vertices and 12 triangles', () => {
  const parsed = parseStl(asciiStl(box(0, 0, 0, 2, 3, 4)));
  assert.equal(parsed.positions.length / 3, 8);
  assert.equal(parsed.triangles.length / 3, 12);
});

test('write then parse keeps the counts and the coordinates', () => {
  const cube = box(-1, -2, 0, 3, 4, 5);
  const back = parseStl(writeBinaryStl(cube));
  assert.equal(back.positions.length / 3, 8);
  assert.equal(back.triangles.length / 3, 12);
  const xs = Array.from(back.positions).filter((_, i) => i % 3 === 0);
  assert.equal(Math.min(...xs), -1);
  assert.equal(Math.max(...xs), 3);
});

test('welding merges coincident vertices and drops degenerate triangles', () => {
  const mesh = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0.000001, 0, 0], triangles: [0, 1, 2, 0, 1, 3] };
  const parsed = parseStl(writeBinaryStl(mesh));
  assert.equal(parsed.positions.length / 3, 3);
  assert.equal(parsed.triangles.length / 3, 1);
  const degenerate = writeBinaryStl({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], triangles: [0, 0, 1, 0, 1, 2] });
  assert.equal(parseStl(degenerate).triangles.length / 3, 1);
});

test('a non-STL buffer throws', () => {
  assert.throws(() => parseStl(Buffer.from('this is not a model file at all, just words and more words here', 'utf8')));
  assert.throws(() => parseStl(Buffer.alloc(10)));
});
