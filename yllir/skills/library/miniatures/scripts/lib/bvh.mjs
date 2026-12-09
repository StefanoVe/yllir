// Bounding volume hierarchy over triangles, stored in flat typed arrays.
// Median split on the longest axis of the node bounds; leaves hold up to LEAF triangles.

const LEAF = 8;

/** Quickselect on triIndex[lo..hi) so that position k holds the element of rank k by centroid on one axis. */
function select(order, cent, axis, lo, hi, k) {
  let l = lo, r = hi - 1;
  while (r > l) {
    const pivot = cent[order[(l + r) >> 1] * 3 + axis];
    let i = l, j = r;
    while (i <= j) {
      while (cent[order[i] * 3 + axis] < pivot) i++;
      while (cent[order[j] * 3 + axis] > pivot) j--;
      if (i <= j) {
        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
        i++; j--;
      }
    }
    if (k <= j) r = j;
    else if (k >= i) l = i;
    else break;
  }
}

/**
 * Builds the hierarchy.
 * @returns {{positions: Float64Array, triangles: Uint32Array, triIndex: Uint32Array,
 *   nodeBounds: Float64Array, nodeLeft: Int32Array, nodeRight: Int32Array,
 *   nodeStart: Uint32Array, nodeCount: Uint32Array, nodeTotal: number}}
 */
export function buildBvh(positions, triangles) {
  const pos = Float64Array.from(positions);
  const tri = Uint32Array.from(triangles);
  const n = tri.length / 3;
  const cent = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      cent[t * 3 + k] = (pos[tri[3 * t] * 3 + k] + pos[tri[3 * t + 1] * 3 + k] + pos[tri[3 * t + 2] * 3 + k]) / 3;
    }
  }
  const cap = Math.max(1, 2 * n);
  const nodeBounds = new Float64Array(cap * 6);
  const nodeLeft = new Int32Array(cap).fill(-1);
  const nodeRight = new Int32Array(cap).fill(-1);
  const nodeStart = new Uint32Array(cap);
  const nodeCount = new Uint32Array(cap);
  const triIndex = new Uint32Array(n);
  for (let i = 0; i < n; i++) triIndex[i] = i;
  let total = 0;

  /** Builds the node for triIndex[lo..hi) and returns its id; children are built depth first. */
  function build(lo, hi) {
    const id = total++;
    const b = id * 6;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = lo; i < hi; i++) {
      const t = triIndex[i];
      for (let k = 0; k < 3; k++) {
        const v = tri[3 * t + k] * 3;
        const x = pos[v], y = pos[v + 1], z = pos[v + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    nodeBounds[b] = minX; nodeBounds[b + 1] = minY; nodeBounds[b + 2] = minZ;
    nodeBounds[b + 3] = maxX; nodeBounds[b + 4] = maxY; nodeBounds[b + 5] = maxZ;
    const count = hi - lo;
    if (count <= LEAF) {
      nodeStart[id] = lo;
      nodeCount[id] = count;
      return id;
    }
    const ext = [maxX - minX, maxY - minY, maxZ - minZ];
    const axis = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const mid = lo + (count >> 1);
    select(triIndex, cent, axis, lo, hi, mid);
    nodeLeft[id] = build(lo, mid);
    nodeRight[id] = build(mid, hi);
    return id;
  }

  if (n > 0) build(0, n);
  return { positions: pos, triangles: tri, triIndex, nodeBounds, nodeLeft, nodeRight, nodeStart, nodeCount, nodeTotal: total };
}

/** Slab test of one node box against the ray, for t in [t0, t1]. */
function boxHit(bounds, b, ox, oy, oz, ix, iy, iz, dx, dy, dz, t0, t1) {
  const x0 = bounds[b], y0 = bounds[b + 1], z0 = bounds[b + 2];
  const x1 = bounds[b + 3], y1 = bounds[b + 4], z1 = bounds[b + 5];
  let ta, tb;
  if (dx === 0) { if (ox < x0 || ox > x1) return false; }
  else {
    ta = (x0 - ox) * ix; tb = (x1 - ox) * ix;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  if (dy === 0) { if (oy < y0 || oy > y1) return false; }
  else {
    ta = (y0 - oy) * iy; tb = (y1 - oy) * iy;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  if (dz === 0) { if (oz < z0 || oz > z1) return false; }
  else {
    ta = (z0 - oz) * iz; tb = (z1 - oz) * iz;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * Nearest hit along origin + t * dir with t > tMin.
 * @returns {number} the hit distance, or Infinity when nothing is hit
 */
export function raycast(bvh, origin, dir, tMin = 0) {
  const { positions: pos, triangles: tri, triIndex, nodeBounds, nodeLeft, nodeRight, nodeStart, nodeCount } = bvh;
  if (bvh.nodeTotal === 0) return Infinity;
  const ox = origin[0], oy = origin[1], oz = origin[2];
  const dx = dir[0], dy = dir[1], dz = dir[2];
  const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  let best = Infinity;
  const stack = new Int32Array(128);
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const id = stack[--sp];
    if (!boxHit(nodeBounds, id * 6, ox, oy, oz, ix, iy, iz, dx, dy, dz, tMin, best)) continue;
    const count = nodeCount[id];
    if (count === 0) {
      stack[sp++] = nodeRight[id];
      stack[sp++] = nodeLeft[id];
      continue;
    }
    const start = nodeStart[id];
    for (let i = start; i < start + count; i++) {
      const t = triIndex[i];
      const a = tri[3 * t] * 3, bb = tri[3 * t + 1] * 3, c = tri[3 * t + 2] * 3;
      const e1x = pos[bb] - pos[a], e1y = pos[bb + 1] - pos[a + 1], e1z = pos[bb + 2] - pos[a + 2];
      const e2x = pos[c] - pos[a], e2y = pos[c + 1] - pos[a + 1], e2z = pos[c + 2] - pos[a + 2];
      const hx = dy * e2z - dz * e2y, hy = dz * e2x - dx * e2z, hz = dx * e2y - dy * e2x;
      const det = e1x * hx + e1y * hy + e1z * hz;
      if (Math.abs(det) < 1e-12) continue;
      const f = 1 / det;
      const sx = ox - pos[a], sy = oy - pos[a + 1], sz = oz - pos[a + 2];
      const u = f * (sx * hx + sy * hy + sz * hz);
      if (u < 0 || u > 1) continue;
      const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
      const v = f * (dx * qx + dy * qy + dz * qz);
      if (v < 0 || u + v > 1) continue;
      const hit = f * (e2x * qx + e2y * qy + e2z * qz);
      if (hit > tMin && hit < best) best = hit;
    }
  }
  return best;
}
