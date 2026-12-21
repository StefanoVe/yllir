// Tests for the miniature-image-check command line: real alpha, opaque background, no alpha,
// colour, fragments, cut-off, the composite file and usage. Fixtures are built in a temp dir.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from '../../../../scripts/lib/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'miniature-image-check.mjs');
const SIZE = 64;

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

/** Builds an 8-bit RGBA PNG (colour type 6) from a pixel function returning [r, g, b, a]. */
function rgbaPng(width, height, pixel) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    raw[row] = 0; // filter type None
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = row + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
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

/** Grey disc of radius 20 centred in the image on a transparent background. */
function discOn(outside, inside = () => [128, 128, 128, 255]) {
  return (x, y) => ((x - 32) ** 2 + (y - 32) ** 2 <= 400 ? inside(x, y) : outside);
}

const TRANSPARENT = [0, 0, 0, 0];

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-image-check-'));
  fs.mkdirSync(path.join(root, 'images'), { recursive: true });
  return root;
}

function writeImage(root, name, buffer) {
  const rel = `images/${name}.png`;
  fs.writeFileSync(path.join(root, rel), buffer);
  return rel;
}

function runCheck(root, rel) {
  const result = spawnSync(process.execPath, [CLI, root, '--image', rel], {
    cwd: root,
    encoding: 'utf8',
  });
  const lines = result.stdout.split('\n').filter(Boolean);
  const fields = {};
  const problems = [];
  const notes = [];
  for (const line of lines) {
    const match = /^([a-z_]+): (.*)$/.exec(line);
    if (!match) continue;
    if (match[1] === 'problem') problems.push(match[2]);
    else if (match[1] === 'note') notes.push(match[2]);
    else fields[match[1]] = match[2];
  }
  return { status: result.status, stdout: result.stdout, fields, problems, notes };
}

function withRoot(fn) {
  const root = makeRoot();
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('a grey disc with real alpha passes', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'disc', rgbaPng(SIZE, SIZE, discOn(TRANSPARENT)));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'ok');
    assert.deepEqual(out.problems, []);
    assert.equal(out.fields.border_opaque, 'no');
    assert.equal(out.fields.hue_spread, '0.0');
    assert.equal(out.fields.regions, '1');
    assert.equal(out.fields.main_region_share, '1.000');
    assert.equal(out.fields.exit, '0');
  });
});

test('an opaque white background is reported as background', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'white', rgbaPng(SIZE, SIZE, discOn([255, 255, 255, 255])));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['background']);
  });
});

test('an RGB image without alpha is reported as no-alpha', () => {
  withRoot((root) => {
    const rgb = new Uint8Array(SIZE * SIZE * 3).fill(255);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if ((x - 32) ** 2 + (y - 32) ** 2 <= 400) {
          const o = (y * SIZE + x) * 3;
          rgb[o] = 128; rgb[o + 1] = 128; rgb[o + 2] = 128;
        }
      }
    }
    const rel = writeImage(root, 'rgb', encodePng(SIZE, SIZE, rgb));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['no-alpha']);
  });
});

test('a disc split into red and blue halves is reported as colour', () => {
  withRoot((root) => {
    const pixel = discOn(TRANSPARENT, (x) => (x < 32 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const rel = writeImage(root, 'red-blue', rgbaPng(SIZE, SIZE, pixel));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['colour']);
    assert.ok(Number(out.fields.hue_spread) > 20);
  });
});

test('a disc of one saturated orange is not reported as colour', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'orange', rgbaPng(SIZE, SIZE, discOn(TRANSPARENT, () => [255, 128, 0, 255])));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'ok');
    assert.deepEqual(out.problems, []);
    assert.equal(out.fields.hue_spread, '0.0');
  });
});

test('two separate equal discs are reported as fragments', () => {
  withRoot((root) => {
    const pixel = (x, y) => {
      const left = (x - 16) ** 2 + (y - 32) ** 2 <= 100;
      const right = (x - 48) ** 2 + (y - 32) ** 2 <= 100;
      return left || right ? [128, 128, 128, 255] : TRANSPARENT;
    };
    const rel = writeImage(root, 'two', rgbaPng(SIZE, SIZE, pixel));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['fragments']);
    assert.equal(out.fields.regions, '2');
    assert.ok(Number(out.fields.main_region_share) < 0.98);
  });
});

test('a subject touching the border is reported as cut-off', () => {
  withRoot((root) => {
    const pixel = (x, y) => ((x - 4) ** 2 + (y - 32) ** 2 <= 100 ? [128, 128, 128, 255] : TRANSPARENT);
    const rel = writeImage(root, 'edge', rgbaPng(SIZE, SIZE, pixel));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['cut-off']);
    assert.equal(out.fields.border_opaque, 'yes');
  });
});

test('a fully transparent image has no subject and fails with fragments', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'empty', rgbaPng(SIZE, SIZE, () => TRANSPARENT));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.equal(out.fields.result, 'fail');
    assert.deepEqual(out.problems, ['fragments']);
    assert.equal(out.fields.regions, '0');
    assert.equal(out.fields.main_region_share, '0.000');
  });
});

test('the composite is written over a light background and decodes to the same size', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'comp', rgbaPng(SIZE, SIZE, discOn(TRANSPARENT)));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    const composite = out.fields.composite;
    assert.ok(composite, 'composite line is printed');
    const file = path.join(root, composite);
    assert.ok(fs.existsSync(file), 'composite file exists');
    assert.ok(composite.startsWith('.campaign/state/miniatures/checks/'));
    const decoded = decodePng(fs.readFileSync(file));
    assert.equal(decoded.width, SIZE);
    assert.equal(decoded.height, SIZE);
    // A corner of the composite is the light grey background, not transparent.
    assert.deepEqual([...decoded.data.subarray(0, 4)], [240, 240, 240, 255]);
  });
});

test('a passing picture prints no note lines', () => {
  withRoot((root) => {
    const rel = writeImage(root, 'clean', rgbaPng(SIZE, SIZE, discOn(TRANSPARENT)));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.deepEqual(out.notes, []);
  });
});

test('each problem code gets one plain English note line, after the problem lines', () => {
  withRoot((root) => {
    const pixel = discOn([255, 255, 255, 255], (x) => (x < 32 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
    const rel = writeImage(root, 'bad', rgbaPng(SIZE, SIZE, pixel));
    const out = runCheck(root, rel);
    assert.equal(out.status, 0);
    assert.deepEqual(out.problems, ['background', 'colour']);
    assert.deepEqual(out.notes, [
      'background: the picture still has a background around the figure',
      'colour: the picture has more than one clear colour: a coloured glow, light halo or shadow around the figure also counts, so keep it plain grey',
    ]);
    const lines = out.stdout.split('\n');
    assert.ok(lines.indexOf('problem: colour') < lines.indexOf('note: background: the picture still has a background around the figure'));
  });
});

test('the other problem codes have their notes: no-alpha, fragments and cut-off', () => {
  withRoot((root) => {
    const rgb = new Uint8Array(SIZE * SIZE * 3).fill(255);
    const noAlpha = runCheck(root, writeImage(root, 'rgb-note', encodePng(SIZE, SIZE, rgb)));
    assert.deepEqual(noAlpha.notes, ['no-alpha: the picture has no transparent background yet']);

    const two = (x, y) => {
      const left = (x - 16) ** 2 + (y - 32) ** 2 <= 100;
      const right = (x - 48) ** 2 + (y - 32) ** 2 <= 100;
      return left || right ? [128, 128, 128, 255] : TRANSPARENT;
    };
    const fragments = runCheck(root, writeImage(root, 'two-note', rgbaPng(SIZE, SIZE, two)));
    assert.deepEqual(fragments.notes, ['fragments: the figure breaks into several separate pieces']);

    const edge = (x, y) => ((x - 4) ** 2 + (y - 32) ** 2 <= 100 ? [128, 128, 128, 255] : TRANSPARENT);
    const cut = runCheck(root, writeImage(root, 'edge-note', rgbaPng(SIZE, SIZE, edge)));
    assert.deepEqual(cut.notes, ['cut-off: the figure touches the edge of the picture and may be cut off']);
  });
});

test('no arguments is a usage error with exit 2', () => {
  const result = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /exit: 2/);
});
