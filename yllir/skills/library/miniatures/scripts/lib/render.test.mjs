// Tests for the software renderer: the cube and L shapes, view symmetry and determinism.

import test from 'node:test';
import assert from 'node:assert/strict';
import { box, merge } from './test-meshes.mjs';
import { fitOf, renderMesh, VIEWS } from './render.mjs';

const SIZE = 128;
const BACKGROUND = Math.round(0.18 * 255);

/** True for pixels that are not background. */
function litMask(image) {
  const mask = new Uint8Array(image.width * image.height);
  for (let i = 0; i < mask.length; i++) {
    const r = image.rgb[3 * i];
    mask[i] = r !== BACKGROUND ? 1 : 0;
  }
  return mask;
}

function countLit(mask) {
  let n = 0;
  for (const v of mask) n += v;
  return n;
}

function pixel(image, x, y) {
  const i = 3 * (y * image.width + x);
  return [image.rgb[i], image.rgb[i + 1], image.rgb[i + 2]];
}

// L profile in the XZ plane (column at x = 0, foot along x), extruded along Y.
const L_SHAPE = merge(box(0, 0, 0, 3, 1, 1), box(0, 0, 1, 1, 1, 3));

test('a cube lights its centre and leaves the corners in the background', () => {
  const cube = box(0, 0, 0, 20, 20, 20);
  const image = renderMesh(cube, 'front', SIZE);
  assert.equal(image.width, SIZE);
  assert.equal(image.height, SIZE);
  assert.equal(image.rgb.length, SIZE * SIZE * 3);
  const [r] = pixel(image, SIZE / 2, SIZE / 2);
  assert.notEqual(r, BACKGROUND, 'centre is lit');
  for (const [x, y] of [[0, 0], [SIZE - 1, 0], [0, SIZE - 1], [SIZE - 1, SIZE - 1]]) {
    assert.deepEqual(pixel(image, x, y), [BACKGROUND, BACKGROUND, BACKGROUND], `corner ${x},${y}`);
  }
});

test('the four views of a cube cover the same area within 1 percent', () => {
  const cube = box(0, 0, 0, 20, 20, 20);
  const fit = fitOf(cube);
  const counts = VIEWS.map((view) => countLit(litMask(renderMesh(cube, view, SIZE, fit))));
  const reference = counts[0];
  assert.ok(reference > 0);
  for (const n of counts) {
    assert.ok(Math.abs(n - reference) / reference <= 0.01, `counts ${counts.join(',')}`);
  }
});

test('an L shape looks different from the back and is mirrored in the silhouette', () => {
  const fit = fitOf(L_SHAPE);
  const front = renderMesh(L_SHAPE, 'front', SIZE, fit);
  const back = renderMesh(L_SHAPE, 'back', SIZE, fit);
  assert.notDeepEqual(Buffer.from(front.rgb), Buffer.from(back.rgb));

  const frontMask = litMask(front);
  const backMask = litMask(back);
  let mismatches = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const mirrored = frontMask[y * SIZE + (SIZE - 1 - x)];
      if (mirrored !== backMask[y * SIZE + x]) mismatches++;
    }
  }
  assert.ok(mismatches / (SIZE * SIZE) < 0.02, `mismatched pixels: ${mismatches}`);

  // Upper part of the image holds only the column: left in the front view, right in the back view.
  const at = (mask, fx, fy) => mask[Math.floor(SIZE * fy) * SIZE + Math.floor(SIZE * fx)];
  assert.notEqual(at(frontMask, 0.2, 0.3), 0, 'front column on the left');
  assert.equal(at(frontMask, 0.8, 0.3), 0, 'front has no column on the right');
  assert.equal(at(backMask, 0.2, 0.3), 0, 'back has no column on the left');
  assert.notEqual(at(backMask, 0.8, 0.3), 0, 'back column on the right');
});

test('the same mesh and view give the same bytes', () => {
  const a = renderMesh(L_SHAPE, 'left', SIZE);
  const b = renderMesh(L_SHAPE, 'left', SIZE);
  assert.deepEqual(Buffer.from(a.rgb), Buffer.from(b.rgb));
});

test('a shared fit keeps the scale of a smaller mesh', () => {
  const big = box(0, 0, 0, 40, 40, 40);
  const small = box(0, 0, 0, 20, 20, 20);
  const fit = fitOf(big);
  const shared = countLit(litMask(renderMesh(small, 'front', SIZE, fit)));
  const own = countLit(litMask(renderMesh(small, 'front', SIZE)));
  assert.ok(shared < own, 'the smaller cube is drawn smaller with the shared fit');
});

test('an unknown view is refused', () => {
  assert.throws(() => renderMesh(box(0, 0, 0, 1, 1, 1), 'top', SIZE), /unknown view/);
});
