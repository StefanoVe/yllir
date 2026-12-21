#!/usr/bin/env node
// Renders the four views of a prepared miniature and the side-by-side sheet used by the
// fidelity review (contract #162). Pure Node, deterministic.
// Usage: node miniature-views.mjs <campaignRoot> --job <id> [--reference <rel png>]
// Writes <root>/.campaign/state/miniatures/<id>/views/{front,back,left,right,sheet}.png.
// The sheet is the reference (if given, scaled to the view height) followed by the four views.
// Output: result, message on error, sheet and views paths.
// Exit codes: 0 ok, 1 error (missing job, unreadable model or reference), 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { parseStl } from './lib/stl.mjs';
import { VIEWS, fitOf, renderMesh } from './lib/render.mjs';
import { decodePng, encodePng } from '../../../../scripts/lib/png.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';

const USAGE = 'usage: node miniature-views.mjs <campaignRoot> --job <id> [--reference <rel png>]';
const VIEW_SIZE = 512;
const BACKGROUND = Math.round(0.18 * 255); // same dark grey as the renderer

function parseArgs(argv) {
  const opts = { root: null, job: null, reference: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--job' || arg === '--reference') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value === '') return null;
      opts[arg.slice(2)] = value;
      i++;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null || opts.job === null) return null;
  return opts;
}

function fail(message) {
  process.stdout.write('result: error\n');
  process.stdout.write(`message: ${message}\n`);
  exitWith(1);
}

/** Campaign-relative path with forward slashes. */
function relativeToRoot(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/**
 * Composites an RGBA image over the background and scales it to the view height, keeping the
 * aspect ratio (bilinear). Returns RGB bytes.
 */
function referenceToRgb(image) {
  const { width, height, data } = image;
  const flat = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const a = data[4 * i + 3] / 255;
    for (let k = 0; k < 3; k++) {
      flat[3 * i + k] = Math.round(data[4 * i + k] * a + BACKGROUND * (1 - a));
    }
  }
  const outH = VIEW_SIZE;
  const outW = Math.max(1, Math.round((width * outH) / height));
  const rgb = new Uint8Array(outW * outH * 3);
  for (let y = 0; y < outH; y++) {
    const fy = Math.max(0, Math.min(height - 1, ((y + 0.5) * height) / outH - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(height - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < outW; x++) {
      const fx = Math.max(0, Math.min(width - 1, ((x + 0.5) * width) / outW - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(width - 1, x0 + 1);
      const wx = fx - x0;
      for (let k = 0; k < 3; k++) {
        const top = flat[3 * (y0 * width + x0) + k] * (1 - wx) + flat[3 * (y0 * width + x1) + k] * wx;
        const bottom = flat[3 * (y1 * width + x0) + k] * (1 - wx) + flat[3 * (y1 * width + x1) + k] * wx;
        rgb[3 * (y * outW + x) + k] = Math.round(top * (1 - wy) + bottom * wy);
      }
    }
  }
  return { width: outW, height: outH, rgb };
}

/** Copies a tile into a sheet at a horizontal offset. */
function blit(sheet, sheetWidth, tile, offsetX) {
  for (let y = 0; y < tile.height; y++) {
    const from = y * tile.width * 3;
    sheet.set(tile.rgb.subarray(from, from + tile.width * 3), (y * sheetWidth + offsetX) * 3);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const root = path.resolve(args.root);
  const jobDir = path.join(root, '.campaign', 'state', 'miniatures', args.job);
  const stlFile = path.join(jobDir, 'prepared.stl');
  const viewsDir = path.join(jobDir, 'views');

  if (!fs.existsSync(stlFile)) {
    fail(`no prepared model at ${relativeToRoot(root, stlFile)}`);
    return;
  }

  let mesh;
  try {
    mesh = parseStl(fs.readFileSync(stlFile));
  } catch (err) {
    fail(`cannot read the model: ${err.message}`);
    return;
  }

  let reference = null;
  if (args.reference !== null) {
    const refFile = path.resolve(root, args.reference);
    const rel = path.relative(root, refFile);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      fail(`reference must be inside the campaign: ${args.reference}`);
      return;
    }
    if (!fs.existsSync(refFile)) {
      fail(`no reference image at ${args.reference}`);
      return;
    }
    try {
      reference = referenceToRgb(decodePng(fs.readFileSync(refFile)));
    } catch (err) {
      fail(`reference image cannot be read (${err.message}); use a PNG saved as 8-bit RGB, RGBA or grey`);
      return;
    }
  }

  const fit = fitOf(mesh);
  const views = VIEWS.map((view) => ({ view, image: renderMesh(mesh, view, VIEW_SIZE, fit) }));

  const referenceWidth = reference ? reference.width : 0;
  const sheetWidth = referenceWidth + VIEW_SIZE * views.length;
  const sheet = new Uint8Array(sheetWidth * VIEW_SIZE * 3).fill(BACKGROUND);
  let offset = 0;
  if (reference) {
    blit(sheet, sheetWidth, reference, 0);
    offset = referenceWidth;
  }
  fs.mkdirSync(viewsDir, { recursive: true });
  for (const { view, image } of views) {
    fs.writeFileSync(path.join(viewsDir, `${view}.png`), encodePng(image.width, image.height, image.rgb));
    blit(sheet, sheetWidth, image, offset);
    offset += VIEW_SIZE;
  }
  fs.writeFileSync(path.join(viewsDir, 'sheet.png'), encodePng(sheetWidth, VIEW_SIZE, sheet));

  process.stdout.write('result: ok\n');
  process.stdout.write(`sheet: ${relativeToRoot(root, path.join(viewsDir, 'sheet.png'))}\n`);
  process.stdout.write(`views: ${relativeToRoot(root, viewsDir)}\n`);
  exitWith(0);
}

runCli(main);
