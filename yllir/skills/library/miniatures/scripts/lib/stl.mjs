// STL reader and writer. Binary and ASCII input; vertices are welded with a 1e-5 mm key.

const WELD = 1e-5;
const HEADER = 80;
const RECORD = 50;

/** True when the buffer length matches a binary STL header count. */
function isBinaryStl(buf) {
  if (buf.length < HEADER + 4) return false;
  return buf.length === HEADER + 4 + RECORD * buf.readUInt32LE(HEADER);
}

/** Reads the raw corners of a binary STL: 3 vertices per triangle, as flat numbers. */
function readBinaryCorners(buf) {
  const count = buf.readUInt32LE(HEADER);
  const corners = new Array(count * 9);
  for (let t = 0; t < count; t++) {
    const base = HEADER + 4 + t * RECORD + 12; // skip the normal
    for (let k = 0; k < 9; k++) corners[t * 9 + k] = buf.readFloatLE(base + 4 * k);
  }
  return corners;
}

/** Reads the raw corners of an ASCII STL from its vertex lines. */
function readAsciiCorners(buf) {
  const corners = [];
  const pattern = /^\s*vertex\s+(\S+)\s+(\S+)\s+(\S+)\s*$/i;
  for (const line of buf.toString('utf8').split(/\r?\n/)) {
    const m = pattern.exec(line);
    if (m) corners.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  return corners;
}

/**
 * Parses an STL buffer into welded positions and triangles.
 * @returns {{positions: Float64Array, triangles: Uint32Array}}
 */
export function parseStl(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const corners = isBinaryStl(buf) ? readBinaryCorners(buf) : readAsciiCorners(buf);
  if (corners.length === 0 || corners.length % 9 !== 0) throw new Error('not an STL file');
  const index = new Map();
  const positions = [];
  const triangles = [];
  const vertexOf = (o) => {
    const key = `${Math.round(corners[o] / WELD)},${Math.round(corners[o + 1] / WELD)},${Math.round(corners[o + 2] / WELD)}`;
    let id = index.get(key);
    if (id === undefined) {
      id = positions.length / 3;
      index.set(key, id);
      positions.push(corners[o], corners[o + 1], corners[o + 2]);
    }
    return id;
  };
  for (let t = 0; t < corners.length; t += 9) {
    const a = vertexOf(t), b = vertexOf(t + 3), c = vertexOf(t + 6);
    if (a === b || b === c || a === c) continue;
    triangles.push(a, b, c);
  }
  return { positions: Float64Array.from(positions), triangles: Uint32Array.from(triangles) };
}

/**
 * Writes a binary STL. Normals are computed from the winding (cross product).
 * @returns {Buffer}
 */
export function writeBinaryStl({ positions, triangles }) {
  const count = triangles.length / 3;
  const buf = Buffer.alloc(HEADER + 4 + RECORD * count);
  buf.writeUInt32LE(count, HEADER);
  for (let t = 0; t < count; t++) {
    const v = [0, 1, 2].map((k) => triangles[3 * t + k] * 3);
    const [a, b, c] = v.map((o) => [positions[o], positions[o + 1], positions[o + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(n[0], n[1], n[2]);
    n = len > 0 ? n.map((x) => x / len) : [0, 0, 0];
    const base = HEADER + 4 + t * RECORD;
    const floats = [...n, ...a, ...b, ...c];
    for (let k = 0; k < 12; k++) buf.writeFloatLE(floats[k], base + 4 * k);
    buf.writeUInt16LE(0, base + 48);
  }
  return buf;
}
