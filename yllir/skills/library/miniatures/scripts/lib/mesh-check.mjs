// Printability check of a triangle mesh (research R11). Pure Node, deterministic.
import { buildBvh, raycast } from './bvh.mjs';

const BASE_BAND_MM = 0.2;
const BASE_NORMAL_NZ = -0.99;
const FLAT_BASE_MIN_SHARE = 0.6;
const OVERHANG_WARN_SHARE = 0.10;
const THICKNESS_SAMPLES = 20000;
// Thin area below this (mm2) is sampling noise, not a real thin wall, so it does not warn.
const THIN_AREA_TOLERANCE_MM2 = 1;
const SAMPLE_OFFSET_MM = 1e-4;
const SEED = 1;

/** Deterministic generator in [0,1): a 32-bit linear congruential generator. */
function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** Unit normal and area of every triangle. */
function triangleGeometry(pos, tri) {
  const n = tri.length / 3;
  const normals = new Float64Array(n * 3);
  const areas = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const a = tri[3 * t] * 3, b = tri[3 * t + 1] * 3, c = tri[3 * t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    const len = Math.hypot(cx, cy, cz);
    areas[t] = len / 2;
    if (len > 0) {
      normals[3 * t] = cx / len;
      normals[3 * t + 1] = cy / len;
      normals[3 * t + 2] = cz / len;
    }
  }
  return { normals, areas };
}

/**
 * Closed surface and orientation. Every undirected edge must be used by exactly two
 * triangles, in opposite directions, and the signed volume must be positive.
 */
function topology(pos, tri) {
  const n = tri.length / 3;
  const v = pos.length / 3;
  const keys = new Float64Array(n * 3);
  let volume = 0;
  for (let t = 0; t < n; t++) {
    const a = tri[3 * t], b = tri[3 * t + 1], c = tri[3 * t + 2];
    for (let e = 0; e < 3; e++) {
      const p = tri[3 * t + e], q = tri[3 * t + ((e + 1) % 3)];
      const lo = Math.min(p, q), hi = Math.max(p, q);
      keys[3 * t + e] = (lo * v + hi) * 2 + (p < q ? 0 : 1);
    }
    const A = a * 3, B = b * 3, C = c * 3;
    volume += (pos[A] * (pos[B + 1] * pos[C + 2] - pos[B + 2] * pos[C + 1])
      - pos[A + 1] * (pos[B] * pos[C + 2] - pos[B + 2] * pos[C])
      + pos[A + 2] * (pos[B] * pos[C + 1] - pos[B + 1] * pos[C])) / 6;
  }
  keys.sort();
  let closed = true;
  let opposite = true;
  for (let i = 0; i < keys.length; ) {
    const edge = Math.floor(keys[i] / 2);
    let j = i;
    while (j < keys.length && Math.floor(keys[j] / 2) === edge) j++;
    if (j - i !== 2) {
      closed = false;
    } else if (keys[i] % 2 === keys[i + 1] % 2) {
      opposite = false;
    }
    i = j;
  }
  return { closed, orientation_consistent: closed && opposite && volume > 0 };
}

/** Number of connected parts: triangles joined through a shared vertex index. */
function countParts(vcount, tri) {
  const n = tri.length / 3;
  const parent = new Int32Array(n);
  for (let t = 0; t < n; t++) parent[t] = t;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const owner = new Int32Array(vcount).fill(-1);
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 3; e++) {
      const v = tri[3 * t + e];
      if (owner[v] === -1) owner[v] = t;
      else {
        const ra = find(t), rb = find(owner[v]);
        if (ra !== rb) parent[ra] = rb;
      }
    }
  }
  let roots = 0;
  for (let t = 0; t < n; t++) if (find(t) === t) roots++;
  return roots;
}

/** Bounding box extents and minimum corner. */
function bounds(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (pos[i + k] < lo[k]) lo[k] = pos[i + k];
      if (pos[i + k] > hi[k]) hi[k] = pos[i + k];
    }
  }
  return { lo, extents: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

/** Area of the downward faces on the lowest band, projected on XY, against the base disc. */
function flatBase(pos, tri, geo, zmin, extents) {
  let footprint = 0;
  for (let t = 0; t < tri.length / 3; t++) {
    const nz = geo.normals[3 * t + 2];
    if (nz >= BASE_NORMAL_NZ) continue;
    let onBand = true;
    for (let e = 0; e < 3 && onBand; e++) onBand = pos[tri[3 * t + e] * 3 + 2] <= zmin + BASE_BAND_MM;
    if (onBand) footprint += geo.areas[t] * -nz;
  }
  const disc = Math.PI * (Math.min(extents[0], extents[1]) / 2) ** 2;
  const share = disc > 0 ? footprint / disc : 0;
  return { ok: share >= FLAT_BASE_MIN_SHARE, footprint_share: share };
}

/** Downward faces steeper than the printer allows, above the base band. */
function overhang(pos, tri, geo, zmin, maxDeg) {
  // Slicer convention: max_overhang_deg is measured from vertical, so a face overhangs when its
  // angle from straight down is below (90 - max_overhang_deg), i.e. nz < -sin(max_overhang_deg).
  const limit = -Math.sin((maxDeg * Math.PI) / 180);
  let area = 0;
  let total = 0;
  for (let t = 0; t < tri.length / 3; t++) {
    total += geo.areas[t];
    const nz = geo.normals[3 * t + 2];
    if (nz >= limit) continue;
    const cz = (pos[tri[3 * t] * 3 + 2] + pos[tri[3 * t + 1] * 3 + 2] + pos[tri[3 * t + 2] * 3 + 2]) / 3;
    if (cz > zmin + BASE_BAND_MM) area += geo.areas[t];
  }
  return { max_deg: maxDeg, area_mm2: area, share: total > 0 ? area / total : 0, total };
}

/** Thickness by area-weighted surface samples, each ray cast inward along the inverted normal. */
function thickness(pos, tri, geo, totalArea, minWall) {
  const n = tri.length / 3;
  const cum = new Float64Array(n);
  let acc = 0;
  for (let t = 0; t < n; t++) { acc += geo.areas[t]; cum[t] = acc; }
  const bvh = buildBvh(pos, tri);
  const rand = lcg(SEED);
  const hits = new Float64Array(THICKNESS_SAMPLES);
  let count = 0;
  for (let s = 0; s < THICKNESS_SAMPLES; s++) {
    const u = rand() * acc;
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] >= u) hi = mid; else lo = mid + 1;
    }
    const t = lo;
    const r1 = rand(), r2 = rand();
    const sq = Math.sqrt(r1);
    const wa = 1 - sq, wb = sq * (1 - r2), wc = sq * r2;
    const a = tri[3 * t] * 3, b = tri[3 * t + 1] * 3, c = tri[3 * t + 2] * 3;
    const nx = geo.normals[3 * t], ny = geo.normals[3 * t + 1], nz = geo.normals[3 * t + 2];
    const px = wa * pos[a] + wb * pos[b] + wc * pos[c];
    const py = wa * pos[a + 1] + wb * pos[b + 1] + wc * pos[c + 1];
    const pz = wa * pos[a + 2] + wb * pos[b + 2] + wc * pos[c + 2];
    const origin = [px - SAMPLE_OFFSET_MM * nx, py - SAMPLE_OFFSET_MM * ny, pz - SAMPLE_OFFSET_MM * nz];
    const d = raycast(bvh, origin, [-nx, -ny, -nz], 0);
    if (Number.isFinite(d)) hits[count++] = d;
  }
  const sorted = hits.subarray(0, count).sort();
  let thin = 0;
  for (let i = 0; i < count; i++) if (sorted[i] < minWall) thin++;
  const p5 = count > 0 ? sorted[Math.floor(0.05 * (count - 1))] : null;
  return { min_mm: minWall, p5_mm: p5, thin_area_mm2: (thin / THICKNESS_SAMPLES) * totalArea };
}

/**
 * Checks a mesh against the printer profile.
 * @param {{positions: ArrayLike<number>, triangles: ArrayLike<number>}} mesh
 * @param {{printer: {volume_mm: number[], min_wall_mm: number, max_overhang_deg: number}, size_mb: {target: number, max: number}}} profile
 * @param {{fileBytes?: number}} [options]
 * @returns {object} the printability report (data-model.md)
 */
export function checkMesh(mesh, profile, options = {}) {
  const pos = Float64Array.from(mesh.positions);
  const tri = Uint32Array.from(mesh.triangles);
  const { printer, size_mb: size } = profile;
  const { closed, orientation_consistent } = topology(pos, tri);
  const parts = countParts(pos.length / 3, tri);
  const { lo, extents } = bounds(pos);
  const volumeDesc = [...printer.volume_mm].sort((a, b) => b - a);
  const extentsDesc = [...extents].sort((a, b) => b - a);
  const fits_volume = extentsDesc.every((e, i) => e <= volumeDesc[i]);
  const geo = triangleGeometry(pos, tri);
  const base = flatBase(pos, tri, geo, lo[2], extents);
  const over = overhang(pos, tri, geo, lo[2], printer.max_overhang_deg);
  const thick = thickness(pos, tri, geo, over.total, printer.min_wall_mm);
  const fileBytes = options.fileBytes ?? 84 + 50 * (tri.length / 3);
  const file_mb = fileBytes / 1e6;
  const within_target = file_mb <= size.target;
  const within_max = file_mb <= size.max;
  const { total: _total, ...overhangOut } = over;

  const failures = [];
  if (!closed) failures.push('open-edges');
  if (closed && !orientation_consistent) failures.push('orientation');
  if (parts > 1) failures.push('parts');
  if (!base.ok) failures.push('no-flat-base');
  if (!fits_volume) failures.push('too-large');
  if (!within_max) failures.push('over-size-limit');

  const warnings = [];
  if (overhangOut.share > OVERHANG_WARN_SHARE) warnings.push('overhang');
  if (thick.thin_area_mm2 >= THIN_AREA_TOLERANCE_MM2) warnings.push('thin');
  if (!within_target && within_max) warnings.push('size-warning');

  const outcome = failures.length ? 'fail' : warnings.length ? 'warn' : 'pass';
  return {
    outcome,
    closed,
    orientation_consistent,
    parts,
    flat_base: base,
    dimensions_mm: extents,
    fits_volume,
    overhang: overhangOut,
    thickness: thick,
    file_mb,
    within_target,
    within_max,
    failures,
    warnings,
  };
}
