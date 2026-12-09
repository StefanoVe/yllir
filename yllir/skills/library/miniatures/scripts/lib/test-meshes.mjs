// Test helpers: build meshes in memory (outward, counter-clockwise, millimetres).
// Used by the tests only. Not part of the check or the generator.
import { writeBinaryStl } from './stl.mjs';

/** Axis-aligned box as a closed mesh of 8 vertices and 12 triangles. */
export function box(x0, y0, z0, x1, y1, z1) {
  const positions = [
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ];
  const triangles = [
    0, 2, 1, 0, 3, 2, // bottom (-z)
    4, 5, 6, 4, 6, 7, // top (+z)
    0, 1, 5, 0, 5, 4, // front (-y)
    2, 3, 7, 2, 7, 6, // back (+y)
    0, 4, 7, 0, 7, 3, // left (-x)
    1, 2, 6, 1, 6, 5, // right (+x)
  ];
  return { positions, triangles };
}

/** Concatenates two meshes; no vertices are welded between them. */
export function merge(a, b) {
  const offset = a.positions.length / 3;
  const positions = [...a.positions, ...b.positions];
  const triangles = [...a.triangles, ...Array.from(b.triangles, (i) => i + offset)];
  return { positions, triangles };
}

/** A box with one top triangle removed, so its edges are open. */
export function openBox(x0, y0, z0, x1, y1, z1) {
  const mesh = box(x0, y0, z0, x1, y1, z1);
  mesh.triangles.splice(2 * 3, 3); // triangle 2 is the first top triangle
  return mesh;
}

/** A box with one triangle's winding reversed (its normal points inward). */
export function flippedBox(x0, y0, z0, x1, y1, z1) {
  const mesh = box(x0, y0, z0, x1, y1, z1);
  const [a, b, c] = mesh.triangles.slice(0, 3);
  mesh.triangles[0] = a;
  mesh.triangles[1] = c;
  mesh.triangles[2] = b;
  return mesh;
}

/**
 * Closed cylinder along Z with flat caps. Vertices: bottom ring, top ring,
 * then the two cap centres. Side quads and caps are outward, counter-clockwise.
 */
export function cylinder(cx, cy, z0, z1, r, segments) {
  const n = segments;
  const positions = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    positions.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z0);
  }
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    positions.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z1);
  }
  const bottomCentre = 2 * n;
  const topCentre = 2 * n + 1;
  positions.push(cx, cy, z0, cx, cy, z1);
  const triangles = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const bi = i, bj = j, ti = n + i, tj = n + j;
    triangles.push(bi, bj, tj, bi, tj, ti);
    triangles.push(bottomCentre, bj, bi);
    triangles.push(topCentre, n + i, n + j);
  }
  return { positions, triangles };
}

/**
 * Swaps X and Z so an axis-aligned mesh lies on its side (axis along X).
 * A swap is a mirror, so the winding is reversed to keep the normals outward.
 */
export function alongX(mesh) {
  const p = mesh.positions;
  const positions = [];
  for (let i = 0; i < p.length; i += 3) positions.push(p[i + 2], p[i + 1], p[i]);
  const triangles = [];
  for (let t = 0; t < mesh.triangles.length; t += 3) {
    triangles.push(mesh.triangles[t], mesh.triangles[t + 2], mesh.triangles[t + 1]);
  }
  return { positions, triangles };
}

/** A 4x4x20 column standing on z=0 with a 20x4x2 bar on top at z=20..22 (two closed shells). */
export function tShape() {
  return merge(box(0, 0, 0, 4, 4, 20), box(-8, 0, 20, 12, 4, 22));
}

/** A 20 x 0.4 x 10 plate standing on z=0. */
export function thinPlate() {
  return box(0, 0, 0, 20, 0.4, 10);
}

/** Binary STL bytes of a mesh; a thin wrapper over writeBinaryStl for tests that need a file. */
export function toBinaryStl(mesh) {
  return writeBinaryStl(mesh);
}
