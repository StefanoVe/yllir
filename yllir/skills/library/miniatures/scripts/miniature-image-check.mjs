#!/usr/bin/env node
// Image gate of a prepared miniature picture (research R4). Pure Node, deterministic.
// Usage: node miniature-image-check.mjs <campaignRoot> --image "<png path relative to root>"
// Output: result, transparent_share, partial_share, border_opaque, hue_spread, regions,
// main_region_share, composite, then one problem line per failure, then one note line per failure.
// Exit codes: 0 measured (ok or fail), 1 unreadable or unsupported image, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from '../../../../scripts/lib/png.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import {
  compositeOver,
  hasAlphaChannel,
  measureAlpha,
  measureHue,
  measureRegions,
} from './lib/alpha.mjs';

const USAGE = 'usage: node miniature-image-check.mjs <campaignRoot> --image "<png path>"';
const TRANSPARENT_MIN = 0.1;
const HUE_SPREAD_MAX = 20;
const MAIN_REGION_MIN = 0.98;

/** One plain English sentence per problem code, printed as `note:` lines after the problems. */
const NOTES = {
  'no-alpha': 'the picture has no transparent background yet',
  background: 'the picture still has a background around the figure',
  colour:
    'the picture has more than one clear colour: a coloured glow, light halo or shadow around the figure also counts, so keep it plain grey',
  fragments: 'the figure breaks into several separate pieces',
  'cut-off': 'the figure touches the edge of the picture and may be cut off',
};

function parseArgs(argv) {
  const opts = { root: null, image: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--image') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value === '') return null;
      opts.image = value;
      i++;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null || opts.image === null) return null;
  return opts;
}

function refuse(code, message) {
  process.stdout.write(`result: error\n`);
  process.stdout.write(`message: ${code}: ${message}\n`);
  exitWith(1);
}

/** The problem codes of a set of measurements, in the order the contract lists them. */
function problemsOf(m) {
  const problems = [];
  if (!m.hasAlpha) problems.push('no-alpha');
  const background = m.hasAlpha && m.transparentShare < TRANSPARENT_MIN;
  if (background) problems.push('background');
  if (m.hueSpread > HUE_SPREAD_MAX) problems.push('colour');
  if (m.mainRegionShare < MAIN_REGION_MIN) problems.push('fragments');
  if (m.hasAlpha && !background && m.borderOpaque) problems.push('cut-off');
  return problems;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const root = path.resolve(args.root);
  const imageFile = path.resolve(root, args.image);
  const imageRel = path.relative(root, imageFile).split(path.sep).join('/');

  let bytes;
  let image;
  try {
    bytes = fs.readFileSync(imageFile);
    image = decodePng(bytes);
  } catch (err) {
    refuse('unreadable-image', `${imageRel}: ${err.message}`);
    return;
  }

  const alpha = measureAlpha(image);
  const hue = measureHue(image);
  const regions = measureRegions(image);
  const m = {
    hasAlpha: hasAlphaChannel(bytes),
    transparentShare: alpha.transparentShare,
    borderOpaque: alpha.borderOpaque,
    hueSpread: hue.hueSpread,
    regions: regions.regions,
    mainRegionShare: regions.mainRegionShare,
  };

  const compositeDir = path.join(root, '.campaign', 'state', 'miniatures', 'checks');
  const compositeName = `${path.basename(imageFile).replace(/\.png$/i, '')}-composite.png`;
  const compositeFile = path.join(compositeDir, compositeName);
  fs.mkdirSync(compositeDir, { recursive: true });
  fs.writeFileSync(compositeFile, encodePng(image.width, image.height, compositeOver(image)));

  const problems = problemsOf(m);
  const share = (value) => value.toFixed(3);
  process.stdout.write(`result: ${problems.length === 0 ? 'ok' : 'fail'}\n`);
  process.stdout.write(`transparent_share: ${share(m.transparentShare)}\n`);
  process.stdout.write(`partial_share: ${share(alpha.partialShare)}\n`);
  process.stdout.write(`border_opaque: ${m.borderOpaque ? 'yes' : 'no'}\n`);
  process.stdout.write(`hue_spread: ${m.hueSpread.toFixed(1)}\n`);
  process.stdout.write(`regions: ${m.regions}\n`);
  process.stdout.write(`main_region_share: ${share(m.mainRegionShare)}\n`);
  process.stdout.write(`composite: ${path.relative(root, compositeFile).split(path.sep).join('/')}\n`);
  for (const code of problems) process.stdout.write(`problem: ${code}\n`);
  for (const code of problems) process.stdout.write(`note: ${code}: ${NOTES[code]}\n`);
  exitWith(0);
}

runCli(main);
