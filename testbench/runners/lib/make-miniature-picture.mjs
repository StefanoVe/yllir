// Procedural picture for the miniature testbench: a 512 by 512 RGBA image with one mid-grey upright figure (an
// ellipse body and a circle head, one connected region, not touching the border) on full transparency. It
// passes miniature-image-check.mjs. writeFakeMiniatureCodex writes an executable stand-in for the Codex CLI:
// for an exec job it copies the picture to the path the job asks for, and it appends every argument it
// receives to codex.log beside itself, so the secret check can read what the image service was told.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const MINIATURE_SIZE = 512;
const GREY = [128, 128, 128, 255];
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

/** The figure: a body ellipse under a head circle, overlapping, so they form one connected grey region. */
export function miniaturePixel(x, y) {
  const body = ((x + 0.5 - 256) / 110) ** 2 + ((y + 0.5 - 330) / 150) ** 2 <= 1;
  const head = (x + 0.5 - 256) ** 2 + (y + 0.5 - 170) ** 2 <= 60 ** 2;
  return body || head ? GREY : CLEAR;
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
