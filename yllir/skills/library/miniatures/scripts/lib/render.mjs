// Deterministic software renderer for a triangle mesh: orthographic projection, z-buffer,
// flat Lambert shading. Z is up in every view. Pure Node, no dependencies.
// Views: front (camera at -Y looking +Y), back (+Y), left (-X), right (+X).

export const VIEWS = ['front', 'back', 'left', 'right'];

const BACKGROUND = 0.18;
const MESH_GREY = 0.78;
const AMBIENT = 0.25;
const FILL = 0.9; // the largest extent of the model covers this share of the image
const UP = [0, 0, 1];

// right: screen +x in world coordinates; toward: from the model to the camera.
const CAMERAS = {
  front: { right: [1, 0, 0], toward: [0, -1, 0] },
  back: { right: [-1, 0, 0], toward: [0, 1, 0] },
  left: { right: [0, -1, 0], toward: [-1, 0, 0] },
  right: { right: [0, 1, 0], toward: [1, 0, 0] },
};

/**
 * Light direction in world coordinates for one view (unit vector). The light comes from the
 * upper front-left of the camera: left = -right, upper = +up, front = +toward.
 */
function lightFor(camera) {
  const r = camera.right;
  const v = [
    -0.5 * r[0] + 0.6 * UP[0] + 0.7 * camera.toward[0],
    -0.5 * r[1] + 0.6 * UP[1] + 0.7 * camera.toward[1],
    -0.5 * r[2] + 0.6 * UP[2] + 0.7 * camera.toward[2],
  ];
  const len = Math.hypot(v[0], v[1], v[2]);
  return v.map((x) => x / len);
}

/**
 * Bounding box of a mesh.
 * @returns {{ min: number[], max: number[], centre: number[] }}
 */
export function boundsOf(mesh) {
  const p = mesh.positions;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (p[i + k] < min[k]) min[k] = p[i + k];
      if (p[i + k] > max[k]) max[k] = p[i + k];
    }
  }
  if (p.length === 0) return { min: [0, 0, 0], max: [0, 0, 0], centre: [0, 0, 0] };
  return { min, max, centre: min.map((v, k) => (v + max[k]) / 2) };
}

/**
 * Size that the image must fit: the largest extent of the bounding box. For the four axis
 * views this is the largest of the width and the height of any view, so one value gives the
 * same scale to all four views of a mesh.
 */
export function fitOf(mesh) {
  const { min, max } = boundsOf(mesh);
  const fit = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  return fit > 0 ? fit : 1;
}

/**
 * Renders one view of a mesh.
 * @param {{ positions: ArrayLike<number>, triangles: ArrayLike<number> }} mesh
 * @param {'front'|'back'|'left'|'right'} view
 * @param {number} [size=512] image side in pixels
 * @param {number} [fit] value from fitOf(); pass the same one for all views of a mesh
 * @returns {{ width: number, height: number, rgb: Uint8Array }}
 */
export function renderMesh(mesh, view, size = 512, fit = fitOf(mesh)) {
  const camera = CAMERAS[view];
  if (!camera) throw new Error(`unknown view: ${view}`);
  if (!Number.isInteger(size) || size < 1) throw new Error('invalid image size');

  const { positions, triangles } = mesh;
  const vertexCount = positions.length / 3;
  const triangleCount = triangles.length / 3;
  const { centre } = boundsOf(mesh);
  const scale = (size * FILL) / fit;
  const [rx, ry, rz] = camera.right;
  const [tx, ty, tz] = camera.toward;
  const L = lightFor(camera);
  const [lx, ly, lz] = L;

  // Project every vertex once: screen x, screen y (down), depth (larger = nearer the camera).
  const sx = new Float64Array(vertexCount);
  const sy = new Float64Array(vertexCount);
  const sz = new Float64Array(vertexCount);
  for (let v = 0; v < vertexCount; v++) {
    const dx = positions[3 * v] - centre[0];
    const dy = positions[3 * v + 1] - centre[1];
    const dz = positions[3 * v + 2] - centre[2];
    sx[v] = size / 2 + (dx * rx + dy * ry + dz * rz) * scale;
    sy[v] = size / 2 - (dx * UP[0] + dy * UP[1] + dz * UP[2]) * scale;
    sz[v] = dx * tx + dy * ty + dz * tz;
  }

  const backgroundByte = Math.round(BACKGROUND * 255);
  const rgb = new Uint8Array(size * size * 3).fill(backgroundByte);
  const zbuf = new Float64Array(size * size).fill(-Infinity);

  for (let t = 0; t < triangleCount; t++) {
    const ia = triangles[3 * t];
    const ib = triangles[3 * t + 1];
    const ic = triangles[3 * t + 2];

    // Face normal in world coordinates, oriented towards the camera (two-sided lighting).
    const ax = positions[3 * ia], ay = positions[3 * ia + 1], az = positions[3 * ia + 2];
    const ux = positions[3 * ib] - ax, uy = positions[3 * ib + 1] - ay, uz = positions[3 * ib + 2] - az;
    const wx = positions[3 * ic] - ax, wy = positions[3 * ic + 1] - ay, wz = positions[3 * ic + 2] - az;
    let nx = uy * wz - uz * wy;
    let ny = uz * wx - ux * wz;
    let nz = ux * wy - uy * wx;
    const nlen = Math.hypot(nx, ny, nz);
    if (nlen === 0) continue; // zero-area triangle
    nx /= nlen; ny /= nlen; nz /= nlen;
    if (nx * tx + ny * ty + nz * tz < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const diffuse = Math.max(0, nx * lx + ny * ly + nz * lz);
    const shade = MESH_GREY * (AMBIENT + (1 - AMBIENT) * diffuse);
    const colour = Math.round(shade * 255);

    const x0 = sx[ia], y0 = sy[ia], d0 = sz[ia];
    const x1 = sx[ib], y1 = sy[ib], d1 = sz[ib];
    const x2 = sx[ic], y2 = sy[ic], d2 = sz[ic];
    const area2 = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area2) < 1e-12) continue; // zero-area on screen

    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1, y2)));

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) / area2;
        const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) / area2;
        const w2 = 1 - w0 - w1;
        if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
        const depth = w0 * d0 + w1 * d1 + w2 * d2;
        const index = py * size + px;
        if (depth > zbuf[index]) {
          zbuf[index] = depth;
          rgb[3 * index] = colour;
          rgb[3 * index + 1] = colour;
          rgb[3 * index + 2] = colour;
        }
      }
    }
  }
  return { width: size, height: size, rgb };
}
