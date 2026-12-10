// Tests for the stub route's silhouette mesh: printability of a figure, a closed mesh with a
// diagonal-only contact, largest-blob choice, the no-figure error, and the stub script end to end.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { silhouetteMesh } from './silhouette-mesh.mjs';
import { checkMesh } from '../../../scripts/lib/mesh-check.mjs';
import { loadProfile } from '../../../scripts/lib/defaults.mjs';
import { parseStl } from '../../../scripts/lib/stl.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STUB = path.join(HERE, 'stub.mjs');

/** An RGBA image of the given size; `opaque(x, y)` says which pixels are opaque (grey) and the rest are clear. */
function image(width, height, opaque) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const on = opaque(x, y);
      data[o] = on ? 128 : 0;
      data[o + 1] = on ? 128 : 0;
      data[o + 2] = on ? 128 : 0;
      data[o + 3] = on ? 255 : 0;
    }
  }
  return { width, height, data };
}

/** Inclusive rectangles [x0, y0, x1, y1] as an opaque test. */
function inRects(rects) {
  return (x, y) => rects.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1);
}

/** A 100 x 100 picture of a simple humanoid: head, body and two legs; its bounding box is 40 x 96 px. */
const HUMANOID = [
  [32, 2, 47, 19], // head
  [20, 20, 59, 59], // body
  [20, 60, 37, 97], // left leg
  [42, 60, 59, 97], // right leg
];

/** Extent of the positions along each axis, and the minimum z. */
function extents(positions) {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  }
  return { lo, size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/** Counts directed edges and checks that every undirected edge is used once in each direction. */
function assertClosedManifold(triangles) {
  const directed = new Map();
  for (let t = 0; t < triangles.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = triangles[t + e];
      const b = triangles[t + ((e + 1) % 3)];
      const key = `${a}>${b}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of directed) {
    const [a, b] = key.split('>');
    assert.equal(count, 1, `edge ${key} used ${count} times`);
    assert.equal(directed.get(`${b}>${a}`), 1, `edge ${key} has no partner in the opposite direction`);
  }
}

/** Minimal RGBA PNG writer (8-bit, colour type 6, no filters), for the end-to-end test only. */
function encodeRgba(width, height, data) {
  const CRC = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = CRC[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length, 0);
    const typeAndBody = Buffer.concat([Buffer.from(type, 'ascii'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(typeAndBody), 0);
    return Buffer.concat([len, typeAndBody, crc]);
  };
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4)
      .copy(raw, y * (width * 4 + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('a humanoid silhouette is printable: closed, one part, flat base, 30 mm tall from z = 0', () => {
  const mesh = silhouetteMesh(image(100, 100, inRects(HUMANOID)));
  const report = checkMesh(mesh, loadProfile());
  assert.equal(report.closed, true);
  assert.equal(report.orientation_consistent, true);
  assert.equal(report.parts, 1);
  assert.equal(report.flat_base.ok, true, `flat base share ${report.flat_base.footprint_share}`);
  for (const code of ['open-edges', 'orientation', 'parts', 'no-flat-base']) {
    assert.ok(!report.failures.includes(code), `unexpected failure ${code}`);
  }
  const { lo, size } = extents(mesh.positions);
  assert.ok(Math.abs(size[2] - 30) <= 0.01, `height ${size[2]}`);
  assert.ok(Math.abs(lo[2]) <= 1e-9, `min z ${lo[2]}`);
});

test('a diagonal-only contact still gives a closed mesh (every edge used by two opposite triangles)', () => {
  // Cells (x, y): the two blobs touch only at (1,1)-(2,2); the 2x2 block at x 1..2, y 1..2 is diagonal.
  // The rest is one 4-connected path around them, so the mask is a single figure.
  const rows = [
    '.XXX',
    '.X.X',
    '..XX',
  ];
  const img = image(4, 3, (x, y) => rows[y][x] === 'X');
  const mesh = silhouetteMesh(img);
  assert.ok(mesh.triangles.length > 0);
  assertClosedManifold(mesh.triangles);
});

test('of two separate blobs only the larger is kept', () => {
  // Both blobs are full height (40 px), so both give the same grid rows; the left one is 10 px wide, the right one 30 px.
  const both = image(60, 40, inRects([[0, 0, 9, 39], [30, 0, 59, 39]]));
  const onlyLarge = image(30, 40, inRects([[0, 0, 29, 39]]));
  const onlySmall = image(10, 40, inRects([[0, 0, 9, 39]]));
  const meshBoth = silhouetteMesh(both);
  const meshLarge = silhouetteMesh(onlyLarge);
  const meshSmall = silhouetteMesh(onlySmall);
  const xBoth = extents(meshBoth.positions).size[0];
  const xLarge = extents(meshLarge.positions).size[0];
  const xSmall = extents(meshSmall.positions).size[0];
  assert.ok(Math.abs(xBoth - xLarge) <= 1e-9, `x extent ${xBoth} vs larger blob ${xLarge}`);
  assert.ok(Math.abs(xBoth - xSmall) > 1, 'the smaller blob must not set the extent');
  assert.equal(meshBoth.triangles.length, meshLarge.triangles.length);
});

test('a picture with no opaque pixel throws', () => {
  const clear = image(4, 4, () => false);
  assert.throws(() => silhouetteMesh(clear), /the picture has no figure/);
});

test('stub.mjs turns a PNG into a readable STL with triangles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-silhouette-'));
  try {
    const picture = image(100, 100, inRects(HUMANOID));
    const png = path.join(dir, 'figure.png');
    const stl = path.join(dir, 'figure.stl');
    fs.writeFileSync(png, encodeRgba(picture.width, picture.height, picture.data));
    const run = spawnSync(process.execPath, [STUB, '--image', png, '--output', stl], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^result: ok$/m);
    const parsed = parseStl(fs.readFileSync(stl));
    assert.ok(parsed.triangles.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
