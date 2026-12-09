// Minimal PNG writer, header reader and decoder: 8-bit RGB (colour type 2) written, 8-bit
// non-interlaced PNGs read as RGBA (colour types 0, 2, 3, 4, 6), no dependencies.

import zlib from 'node:zlib';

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

/**
 * Encodes raw RGB pixels as a PNG file.
 * @param {number} width positive integer
 * @param {number} height positive integer
 * @param {Uint8Array} rgb width*height*3 bytes, row by row, left to right
 * @returns {Buffer}
 */
export function encodePng(width, height, rgb) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('png-size');
  }
  if (rgb.length !== width * height * 3) throw new Error('png-data');
  const rowBytes = width * 3;
  const raw = Buffer.alloc(height * (rowBytes + 1));
  for (let y = 0; y < height; y++) {
    const offset = y * (rowBytes + 1);
    raw[offset] = 0; // filter type None
    raw.set(rgb.subarray(y * rowBytes, (y + 1) * rowBytes), offset + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // colour type RGB
  header[10] = 0; // compression
  header[11] = 0; // filter method
  header[12] = 0; // interlace: none
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Width and height from the IHDR chunk of a PNG.
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number } | null} null when it is not a PNG
 */
export function pngSize(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24) return null;
  if (!buffer.subarray(0, 8).equals(SIGNATURE)) return null;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

// Samples per pixel for each PNG colour type (all at bit depth 8).
const CHANNELS_BY_COLOR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function unsupported(reason) {
  return new Error(`unsupported PNG: ${reason}`);
}

function assertSize(width, height) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new Error('invalid image size');
  }
}
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

// Reverses the scanline filters. Input: filtered bytes with one filter byte per row.
function unfilter(raw, width, height, channels) {
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw unsupported('truncated image data');
  const out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    const prev = row - stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[src + i];
      const a = i >= channels ? out[row + i - channels] : 0;
      const b = y > 0 ? out[prev + i] : 0;
      const c = i >= channels && y > 0 ? out[prev + i - channels] : 0;
      let predictor;
      switch (filter) {
        case 0: predictor = 0; break;
        case 1: predictor = a; break;
        case 2: predictor = b; break;
        case 3: predictor = (a + b) >> 1; break;
        case 4: predictor = paeth(a, b, c); break;
        default: throw unsupported(`filter type ${filter}`);
      }
      out[row + i] = (x + predictor) & 0xff;
    }
  }
  return out;
}

/**
 * Decodes a PNG: 8-bit, non-interlaced, colour types 0, 2, 3, 4, 6. Output is RGBA.
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number, data: Uint8ClampedArray }}
 */
export function decodePng(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length < 8 || !bytes.subarray(0, 8).equals(SIGNATURE)) throw unsupported('bad signature');

  let pos = 8;
  let header = null;
  let palette = null;
  let transparency = null;
  let sawEnd = false;
  const idat = [];
  while (pos < bytes.length && !sawEnd) {
    if (pos + 8 > bytes.length) throw unsupported('truncated');
    const length = bytes.readUInt32BE(pos);
    const type = bytes.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + length;
    if (end + 4 > bytes.length) throw unsupported('truncated');
    const data = bytes.subarray(start, end);
    pos = end + 4;
    if (type === 'IHDR') {
      if (length < 13) throw unsupported('bad IHDR');
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawEnd = true;
    }
  }
  if (!sawEnd) throw unsupported('truncated');
  if (!header) throw unsupported('no IHDR chunk');
  if (idat.length === 0) throw unsupported('no image data');
  if (header.interlace !== 0) throw unsupported('interlaced');
  if (header.bitDepth !== 8) throw unsupported(`bit depth ${header.bitDepth}`);
  const channels = CHANNELS_BY_COLOR_TYPE[header.colorType];
  if (channels === undefined) throw unsupported(`colour type ${header.colorType}`);
  if (header.colorType === 3 && !palette) throw unsupported('palette missing');
  assertSize(header.width, header.height);

  let raw;
  try {
    raw = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    throw unsupported('truncated or corrupt image data');
  }
  const pixels = unfilter(raw, header.width, header.height, channels);

  const { width, height } = header;
  const data = new Uint8ClampedArray(width * height * 4);
  const grayKey = header.colorType === 0 && transparency && transparency.length >= 2
    ? transparency.readUInt16BE(0) : null;
  const rgbKey = header.colorType === 2 && transparency && transparency.length >= 6
    ? [transparency.readUInt16BE(0), transparency.readUInt16BE(2), transparency.readUInt16BE(4)] : null;

  for (let i = 0, n = width * height; i < n; i++) {
    const s = i * channels;
    const d = i * 4;
    switch (header.colorType) {
      case 0: {
        const g = pixels[s];
        data[d] = g; data[d + 1] = g; data[d + 2] = g;
        data[d + 3] = grayKey === g ? 0 : 255;
        break;
      }
      case 2: {
        const r = pixels[s]; const g = pixels[s + 1]; const b = pixels[s + 2];
        data[d] = r; data[d + 1] = g; data[d + 2] = b;
        const keyed = rgbKey && rgbKey[0] === r && rgbKey[1] === g && rgbKey[2] === b;
        data[d + 3] = keyed ? 0 : 255;
        break;
      }
      case 3: {
        const index = pixels[s];
        if (index * 3 + 2 >= palette.length) throw unsupported('palette index out of range');
        data[d] = palette[index * 3];
        data[d + 1] = palette[index * 3 + 1];
        data[d + 2] = palette[index * 3 + 2];
        data[d + 3] = transparency && index < transparency.length ? transparency[index] : 255;
        break;
      }
      case 4: {
        const g = pixels[s];
        data[d] = g; data[d + 1] = g; data[d + 2] = g;
        data[d + 3] = pixels[s + 1];
        break;
      }
      default: { // 6: RGBA
        data[d] = pixels[s]; data[d + 1] = pixels[s + 1];
        data[d + 2] = pixels[s + 2]; data[d + 3] = pixels[s + 3];
      }
    }
  }
  return { width, height, data };
}
