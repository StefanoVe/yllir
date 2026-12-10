// Builds a closed, one-part mesh from the silhouette of a picture: the figure is cut into a grid of
// cells, the cells are extruded along depth into voxels, and the outer faces become triangles.
// Used by the stub test route only. Pure Node, deterministic, millimetres, outward counter-clockwise.

const ALPHA_MIN = 128;

/** Bounding box of the opaque pixels, or null when there are none. */
function opaqueBox(image) {
  const { width, height, data } = image;
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < ALPHA_MIN) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Grid of cells (rows of Uint8Array, row 0 at the top): a cell is filled when half its pixels are opaque. */
function cellGrid(image, box, cell) {
  const { width, data } = image;
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const gw = Math.ceil(bw / cell);
  const gh = Math.ceil(bh / cell);
  const cells = Array.from({ length: gh }, () => new Uint8Array(gw));
  for (let r = 0; r < gh; r++) {
    for (let c = 0; c < gw; c++) {
      const xa = box.x0 + c * cell;
      const xb = Math.min(xa + cell, box.x1 + 1);
      const ya = box.y0 + r * cell;
      const yb = Math.min(ya + cell, box.y1 + 1);
      let opaque = 0;
      for (let y = ya; y < yb; y++) {
        for (let x = xa; x < xb; x++) {
          if (data[(y * width + x) * 4 + 3] >= ALPHA_MIN) opaque++;
        }
      }
      const total = (xb - xa) * (yb - ya);
      if (opaque * 2 >= total) cells[r][c] = 1;
    }
  }
  return cells;
}

/** Keeps only the largest 4-connected group of filled cells. Returns the number of cells kept. */
function keepLargestComponent(cells) {
  const gh = cells.length;
  const gw = cells[0].length;
  const label = Array.from({ length: gh }, () => new Int32Array(gw).fill(-1));
  const sizes = [];
  const starts = [];
  for (let r = 0; r < gh; r++) {
    for (let c = 0; c < gw; c++) {
      if (!cells[r][c] || label[r][c] >= 0) continue;
      const id = sizes.length;
      let size = 0;
      const queue = [[r, c]];
      label[r][c] = id;
      while (queue.length > 0) {
        const [qr, qc] = queue.pop();
        size++;
        for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nr = qr + dr, nc = qc + dc;
          if (nr < 0 || nr >= gh || nc < 0 || nc >= gw) continue;
          if (!cells[nr][nc] || label[nr][nc] >= 0) continue;
          label[nr][nc] = id;
          queue.push([nr, nc]);
        }
      }
      sizes.push(size);
      starts.push([r, c]);
    }
  }
  if (sizes.length === 0) return 0;
  let best = 0;
  for (let id = 1; id < sizes.length; id++) if (sizes[id] > sizes[best]) best = id;
  let kept = 0;
  for (let r = 0; r < gh; r++) {
    for (let c = 0; c < gw; c++) {
      cells[r][c] = label[r][c] === best ? 1 : 0;
      kept += cells[r][c];
    }
  }
  return kept;
}

/**
 * Removes diagonal-only contacts: in a 2x2 block where exactly two diagonal cells are filled,
 * the lower empty cell (larger row index) is filled. Repeated until nothing changes.
 */
function closeDiagonalContacts(cells) {
  const gh = cells.length;
  const gw = cells[0].length;
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = 0; r + 1 < gh; r++) {
      for (let c = 0; c + 1 < gw; c++) {
        const tl = cells[r][c], tr = cells[r][c + 1];
        const bl = cells[r + 1][c], br = cells[r + 1][c + 1];
        if (tl && br && !tr && !bl) {
          cells[r + 1][c] = 1;
          changed = true;
        } else if (tr && bl && !tl && !br) {
          cells[r + 1][c + 1] = 1;
          changed = true;
        }
      }
    }
  }
}

/**
 * Silhouette mesh of an RGBA picture.
 * @param {{ width: number, height: number, data: ArrayLike<number> }} image RGBA, row by row
 * @param {{ heightMm?: number, depthMm?: number, rows?: number }} [options]
 * @returns {{ positions: number[], triangles: number[] }}
 */
export function silhouetteMesh(image, { heightMm = 30, depthMm = 8, rows = 48 } = {}) {
  const box = opaqueBox(image);
  if (!box) throw new Error('the picture has no figure');

  const bh = box.y1 - box.y0 + 1;
  const cell = Math.ceil(bh / rows);
  const cells = cellGrid(image, box, cell);
  if (keepLargestComponent(cells) === 0) throw new Error('the picture has no figure');
  closeDiagonalContacts(cells);

  const gh = cells.length;
  const gw = cells[0].length;
  const cellMm = heightMm / gh;
  const nd = Math.max(2, Math.round(depthMm / cellMm));
  const solid = (i, j, k) => i >= 0 && i < gw && j >= 0 && j < nd && k >= 0 && k < gh
    && cells[gh - 1 - k][i] === 1;

  // Lattice vertices (integer coordinates), welded by key.
  const index = new Map();
  const lattice = [];
  const vertex = (i, j, k) => {
    const key = `${i},${j},${k}`;
    let id = index.get(key);
    if (id === undefined) {
      id = lattice.length / 3;
      index.set(key, id);
      lattice.push(i, j, k);
    }
    return id;
  };

  const triangles = [];
  for (let i = 0; i < gw; i++) {
    for (let j = 0; j < nd; j++) {
      for (let k = 0; k < gh; k++) {
        if (!solid(i, j, k)) continue;
        const v = [i, j, k];
        for (let a = 0; a < 3; a++) {
          for (const s of [1, -1]) {
            const n = [i, j, k];
            n[a] += s;
            if (solid(n[0], n[1], n[2])) continue;
            // u x v points along the outward normal s * e_a.
            const u = s > 0 ? (a + 1) % 3 : (a + 2) % 3;
            const w = s > 0 ? (a + 2) % 3 : (a + 1) % 3;
            const plane = v[a] + (s > 0 ? 1 : 0);
            const corner = (du, dw) => {
              const q = [0, 0, 0];
              q[a] = plane;
              q[u] = v[u] + du;
              q[w] = v[w] + dw;
              return vertex(q[0], q[1], q[2]);
            };
            const p00 = corner(0, 0), p10 = corner(1, 0), p11 = corner(1, 1), p01 = corner(0, 1);
            triangles.push(p00, p10, p11, p00, p11, p01);
          }
        }
      }
    }
  }

  // Centre x and y on 0; the lowest z is 0.
  let kMin = Infinity;
  for (let t = 2; t < lattice.length; t += 3) if (lattice[t] < kMin) kMin = lattice[t];
  const positions = [];
  for (let t = 0; t < lattice.length; t += 3) {
    positions.push(
      (lattice[t] - gw / 2) * cellMm,
      (lattice[t + 1] - nd / 2) * cellMm,
      (lattice[t + 2] - kMin) * cellMm,
    );
  }
  return { positions, triangles };
}
