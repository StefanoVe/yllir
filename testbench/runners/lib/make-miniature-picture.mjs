// Procedural picture for the miniature testbench: a 512 by 512 RGBA image with one mid-grey upright figure (an
// ellipse body and a circle head, one connected region, not touching the border) on full transparency. It
// passes miniature-image-check.mjs. writeFakeMiniatureCodex writes an executable stand-in for the Codex CLI:
// for an exec job it copies the picture to the path the job asks for, and it appends every argument it
// receives to codex.log beside itself, so the secret check can read what the image service was told.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const MINIATURE_SIZE = 512;
const CLEAR = [0, 0, 0, 0];
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

/** An 8-bit RGBA PNG (colour type 6) of the given size; pixel(x, y) returns [r, g, b, a]. */
export function encodeRgbaPng(width, height, pixel) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = row + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// The golem: a squat humanoid seen from the front, one connected region. Parts are ellipses (head, thick torso,
// two arms hanging close to the body, two short legs, two feet). The shading is luminance only: each part is a
// dome whose height gives a normal, lit from the top-left, so the edges fall off to darker grey, and a few crack
// lines are drawn darker across the torso. Every inside pixel is opaque and grey (hue spread 0).
const PARTS = [
  { cx: 256, cy: 118, rx: 50, ry: 52 }, // head
  { cx: 256, cy: 250, rx: 92, ry: 95 }, // torso
  { cx: 150, cy: 262, rx: 28, ry: 90 }, // left arm
  { cx: 362, cy: 262, rx: 28, ry: 90 }, // right arm
  { cx: 215, cy: 395, rx: 34, ry: 72 }, // left leg
  { cx: 297, cy: 395, rx: 34, ry: 72 }, // right leg
  { cx: 211, cy: 462, rx: 44, ry: 18 }, // left foot
  { cx: 301, cy: 462, rx: 44, ry: 18 }, // right foot
];
const CRACKS = [
  [[215, 190], [228, 225], [220, 262], [236, 300]],
  [[292, 205], [282, 240], [296, 275]],
];
const DOME_HEIGHT = 60;
const LIGHT = normalise([-0.45, -0.55, 0.7]);

function normalise([x, y, z]) {
  const n = Math.hypot(x, y, z);
  return [x / n, y / n, z / n];
}

/** Height of the dome surface at (x, y): the highest of the parts, 0 outside all of them. */
function heightAt(x, y) {
  let best = 0;
  for (const p of PARTS) {
    const d2 = ((x - p.cx) / p.rx) ** 2 + ((y - p.cy) / p.ry) ** 2;
    if (d2 < 1) best = Math.max(best, Math.sqrt(1 - d2) * DOME_HEIGHT);
  }
  return best;
}

function distanceToSegment(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

function onCrack(x, y) {
  for (const line of CRACKS) {
    for (let i = 0; i + 1 < line.length; i++) {
      if (distanceToSegment(x, y, line[i], line[i + 1]) < 2.5) return true;
    }
  }
  return false;
}

/** The golem pixel: transparent outside, grey lit by the dome normal inside, darker on the cracks. */
export function miniaturePixel(x, y) {
  const h = heightAt(x, y);
  if (h <= 0) return CLEAR;
  const dhdx = (heightAt(x + 1, y) - heightAt(x - 1, y)) / 2;
  const dhdy = (heightAt(x, y + 1) - heightAt(x, y - 1)) / 2;
  const [nx, ny, nz] = normalise([-dhdx, -dhdy, 1]);
  const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
  let grey = Math.round(60 + 170 * lambert);
  if (onCrack(x, y)) grey = Math.round(grey * 0.5);
  return [grey, grey, grey, 255];
}

/** The miniature picture as PNG bytes. */
export function encodeMiniaturePng() {
  return encodeRgbaPng(MINIATURE_SIZE, MINIATURE_SIZE, miniaturePixel);
}

/** Writes miniature.png into dir (created when missing). Returns its absolute path. */
export function writeMiniaturePicture(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'miniature.png');
  fs.writeFileSync(file, encodeMiniaturePng());
  return file;
}

/**
 * Writes an executable `codex` script into dir. It answers `--version` with exit 0. For `exec`, it finds the
 * path named in the instruction («Save the final image as a PNG file at exactly this path: <path>. If the tool»)
 * and copies pngPath there; without that phrase it writes result.png in the folder of -C. Every argument is
 * appended to codex.log beside the script. Written as CommonJS so it runs without a package.json beside it.
 * Returns the script path.
 */
export function writeFakeMiniatureCodex(dir, pngPath) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'codex');
  const source = `#!/usr/bin/env node
// Fake Codex CLI for the miniature testbench: it never calls an image service.
const fs = require('node:fs');
const path = require('node:path');
const PICTURE = ${JSON.stringify(path.resolve(pngPath))};
const LOG = path.join(__dirname, 'codex.log');
const args = process.argv.slice(2);
fs.appendFileSync(LOG, args.join('\\n') + '\\n---\\n');
if (args[0] === '--version') {
  console.log('fake-codex 0.0.0');
  process.exit(0);
}
if (args[0] !== 'exec') {
  console.error('fake-codex: only exec and --version are supported');
  process.exit(2);
}
const at = args.indexOf('-C');
const jobDir = at >= 0 ? args[at + 1] : process.cwd();
const instruction = args[args.length - 1] || '';
const match = /exactly this path: (.+?)\\. If the tool/.exec(instruction);
const out = match ? match[1] : path.join(jobDir, 'result.png');
fs.copyFileSync(PICTURE, out);
console.log('fake-codex: picture written');
process.exit(0);
`;
  fs.writeFileSync(file, source);
  fs.chmodSync(file, 0o755);
  return file;
}
