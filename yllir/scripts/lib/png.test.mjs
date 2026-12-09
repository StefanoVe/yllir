import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { encodePng, pngSize, decodePng } from './png.mjs';

// Builds a PNG file by hand: 8-bit, non-interlaced, given colour type, filter 0 on every row.
function buildPng(width, height, colorType, channels, pixels) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(typeAndData), 0);
    return Buffer.concat([length, typeAndData, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  const stride = width * channels;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('decodePng reads an RGB PNG written by encodePng as opaque RGBA', () => {
  const rgb = Uint8Array.from([
    255, 0, 0, 0, 255, 0, 0, 0, 255,
    10, 20, 30, 40, 50, 60, 70, 80, 90,
  ]);
  const image = decodePng(encodePng(3, 2, rgb));
  assert.equal(image.width, 3);
  assert.equal(image.height, 2);
  assert.ok(image.data instanceof Uint8ClampedArray);
  assert.deepEqual([...image.data], [
    255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255,
    10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255,
  ]);
});

test('decodePng reads an RGBA PNG (colour type 6) with its alpha channel', () => {
  const pixels = Uint8Array.from([1, 2, 3, 4, 200, 201, 202, 0]);
  const image = decodePng(buildPng(2, 1, 6, 4, pixels));
  assert.equal(image.width, 2);
  assert.equal(image.height, 1);
  assert.deepEqual([...image.data], [1, 2, 3, 4, 200, 201, 202, 0]);
});

test('decodePng rejects a buffer that is not a PNG', () => {
  assert.throws(() => decodePng(Buffer.from('this is plain text, not a png file')), /unsupported PNG: bad signature/);
});

test('encodePng writes a signature, an IHDR of the right size and the same pixels back', () => {
  const rgb = Uint8Array.from([
    255, 0, 0, 0, 255, 0, 0, 0, 255,
    10, 20, 30, 40, 50, 60, 70, 80, 90,
  ]);
  const png = encodePng(3, 2, rgb);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(pngSize(png), { width: 3, height: 2 });

  const idatLength = png.readUInt32BE(33);
  assert.equal(png.toString('ascii', 37, 41), 'IDAT');
  const raw = zlib.inflateSync(png.subarray(41, 41 + idatLength));
  const rowBytes = 9;
  const pixels = Buffer.concat([
    raw.subarray(1, 1 + rowBytes),
    raw.subarray(2 + rowBytes, 2 + 2 * rowBytes),
  ]);
  assert.equal(raw.length, 2 * (rowBytes + 1));
  assert.deepEqual([...pixels], [...rgb]);
  assert.equal(raw[0], 0);
  assert.equal(raw[1 + rowBytes], 0);
});

test('pngSize returns null without the PNG signature', () => {
  assert.equal(pngSize(Buffer.from('not a png file at all, just text here')), null);
  assert.equal(pngSize(Buffer.alloc(4)), null);
});

test('encodePng refuses a pixel buffer of the wrong length', () => {
  assert.throws(() => encodePng(2, 2, new Uint8Array(5)), /png-data/);
});
