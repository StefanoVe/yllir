// Image measurements of a prepared miniature picture (research R4): alpha distribution,
// border, single colour (saturation-weighted hue spread), connected opaque regions and the
// light-background composite. Pure functions on decoded RGBA images, deterministic.

const SIGNATURE_LENGTH = 8;
const COLOR_TYPE_OFFSET = 25;
const OPAQUE_MIN_ALPHA = 128;
const LIGHT_BACKGROUND = [240, 240, 240];
const SATURATION_MIN = 0.1;
const SATURATED_SHARE_MIN = 0.01;
const BORDER_RING = 2;

/**
 * True when the PNG has an alpha channel: colour type 4 or 6, or a tRNS chunk for any type.
 * @param {Buffer} buffer
 * @returns {boolean}
 */
export function hasAlphaChannel(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < COLOR_TYPE_OFFSET + 1) return false;
  const colorType = buffer[COLOR_TYPE_OFFSET];
  if (colorType === 4 || colorType === 6) return true;
  let pos = SIGNATURE_LENGTH;
  while (pos + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    if (type === 'tRNS') return true;
    if (type === 'IEND') break;
    pos += 12 + length;
  }
  return false;
}

/**
 * Shares of transparent and partly transparent pixels, and whether an opaque pixel lies on the
 * outer border ring.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} image RGBA
 * @returns {{ transparentShare: number, partialShare: number, borderOpaque: boolean }}
 */
export function measureAlpha(image) {
  const { width, height, data } = image;
  const total = width * height;
  let transparent = 0;
  let partial = 0;
  let borderOpaque = false;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha === 0) transparent++;
      else if (alpha < 255) partial++;
      if (alpha >= OPAQUE_MIN_ALPHA && isOnBorder(x, y, width, height)) borderOpaque = true;
    }
  }
  return { transparentShare: transparent / total, partialShare: partial / total, borderOpaque };
}

function isOnBorder(x, y, width, height) {
  return x < BORDER_RING || y < BORDER_RING || x >= width - BORDER_RING || y >= height - BORDER_RING;
}

/** HSV of an RGB triple: hue in degrees [0, 360), saturation and value in [0, 1]. */
function toHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const saturation = max === 0 ? 0 : delta / max;
  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = 60 * (((g - b) / delta) % 6);
    else if (max === g) hue = 60 * ((b - r) / delta + 2);
    else hue = 60 * ((r - g) / delta + 4);
  }
  return { hue: (hue + 360) % 360, saturation };
}

/**
 * Saturation-weighted circular spread of the hue of the opaque, saturated pixels, in degrees,
 * rounded to one decimal. Zero when fewer than 1% of the opaque pixels are saturated.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} image RGBA
 * @returns {{ hueSpread: number, meanSaturation: number }}
 */
export function measureHue(image) {
  const { width, height, data } = image;
  let opaque = 0;
  let saturatedCount = 0;
  let saturationSum = 0;
  let weightSum = 0;
  let cosSum = 0;
  let sinSum = 0;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (data[o + 3] < OPAQUE_MIN_ALPHA) continue;
    opaque++;
    const { hue, saturation } = toHsv(data[o], data[o + 1], data[o + 2]);
    saturationSum += saturation;
    if (saturation < SATURATION_MIN) continue;
    saturatedCount++;
    const rad = (hue * Math.PI) / 180;
    weightSum += saturation;
    cosSum += saturation * Math.cos(rad);
    sinSum += saturation * Math.sin(rad);
  }
  const meanSaturation = opaque === 0 ? 0 : saturationSum / opaque;
  if (opaque === 0 || saturatedCount < SATURATED_SHARE_MIN * opaque) {
    return { hueSpread: 0, meanSaturation };
  }
  const resultant = Math.min(1, Math.hypot(cosSum, sinSum) / weightSum);
  const clamped = Math.max(resultant, 1e-12);
  const spreadRad = Math.sqrt(-2 * Math.log(clamped));
  return { hueSpread: Math.round(((spreadRad * 180) / Math.PI) * 10) / 10, meanSaturation };
}

/**
 * Connected components (4-neighbour) of opaque pixels, by iterative flood fill.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} image RGBA
 * @returns {{ regions: number, mainRegionShare: number }} share of the largest region among
 *   all opaque pixels; both are zero when the image has no opaque pixel
 */
export function measureRegions(image) {
  const { width, height, data } = image;
  const opaque = new Uint8Array(width * height);
  let opaqueCount = 0;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] >= OPAQUE_MIN_ALPHA) {
      opaque[i] = 1;
      opaqueCount++;
    }
  }
  if (opaqueCount === 0) return { regions: 0, mainRegionShare: 0 };

  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  let regions = 0;
  let largest = 0;
  for (let start = 0; start < opaque.length; start++) {
    if (!opaque[start] || seen[start]) continue;
    regions++;
    let size = 0;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const index = stack[--top];
      size++;
      const x = index % width;
      const y = (index - x) / width;
      if (x > 0) pushIfOpaque(index - 1);
      if (x < width - 1) pushIfOpaque(index + 1);
      if (y > 0) pushIfOpaque(index - width);
      if (y < height - 1) pushIfOpaque(index + width);
      function pushIfOpaque(next) {
        if (opaque[next] && !seen[next]) {
          seen[next] = 1;
          stack[top++] = next;
        }
      }
    }
    if (size > largest) largest = size;
  }
  return { regions, mainRegionShare: largest / opaqueCount };
}

/**
 * The image composited over a light grey background, as RGB bytes.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} image RGBA
 * @returns {Uint8Array} width*height*3 bytes
 */
export function compositeOver(image) {
  const { width, height, data } = image;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const alpha = data[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) {
      const value = alpha * data[i * 4 + c] + (1 - alpha) * LIGHT_BACKGROUND[c];
      rgb[i * 3 + c] = Math.round(value);
    }
  }
  return rgb;
}
