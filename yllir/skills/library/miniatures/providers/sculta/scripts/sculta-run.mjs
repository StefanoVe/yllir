#!/usr/bin/env node
// Runs one Sculta script in a miniature job folder: evaluates model.sculta to prepared.stl and
// preview.png, checks the mesh against the sheet's scale, and writes prepare.json and generate.json.
// Two modes, exactly one of them:
//   creature: --height-mm <n> --base-mm <n> --base-thickness-mm <n>
//   prop:     --length-mm <n>  (the longest side must match; no base is checked)
// Usage: node sculta-run.mjs --job-dir <abs> --binary <abs> (creature options | --length-mm <n>)
// Exit codes: 0 ok, 1 failed, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultRunner } from '../../../../../../scripts/lib/third-party/install.mjs';

const SCRIPT_NAME = 'model.sculta';
const MESH_NAME = 'prepared.stl';
const PREVIEW_NAME = 'preview.png';
const MAX_MESSAGE = 200;
const HEIGHT_TOLERANCE = 0.05; // relative, for the height of the figure
const BASE_MAX_FACTOR = 1.05; // the footprint may be at most 5% larger than the base
const BASE_MIN_FACTOR = 0.7; // and at least 30% smaller
const GROUND_TOLERANCE_MM = 0.05; // the lowest point must stand on z = 0
const LENGTH_TOLERANCE = 0.05; // relative, for the longest side of a prop
const CREATURE_KEYS = ['heightMm', 'baseMm', 'baseThicknessMm'];
const USAGE = 'usage: node sculta-run.mjs --job-dir <abs> --binary <abs> '
  + '(--height-mm <n> --base-mm <n> --base-thickness-mm <n> | --length-mm <n>)';

const round2 = (n) => Math.round(n * 100) / 100;

function requirePositive(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
}

/** The line the program printed as its error, or the first non-empty line, at most 200 characters. */
function errorLine(run) {
  const lines = `${run.stdout ?? ''}\n${run.stderr ?? ''}`.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const err = lines.find((line) => line.startsWith('ERR'));
  const message = err ?? lines[0] ?? `sculta eval exited with code ${run.code}`;
  return message.slice(0, MAX_MESSAGE);
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/**
 * Checks the measured mesh against the sheet. `mode` is either { heightMm, baseMm } (creature)
 * or { lengthMm } (prop). Returns null when it passes, else { error, message }.
 */
function checkMesh(inv, mode) {
  if (inv.watertight !== true || inv.components !== 1) {
    return {
      error: 'not-closed',
      message: `the mesh must be one closed solid: watertight is ${inv.watertight}, components is ${inv.components}`,
    };
  }
  const bboxMinZ = inv.bbox_min[2];
  if (Math.abs(bboxMinZ) > GROUND_TOLERANCE_MM) {
    return {
      error: 'not-on-ground',
      message: `the lowest point is at z = ${round2(bboxMinZ)} mm, expected 0: the model must stand on z = 0`,
    };
  }
  const [sx, sy, sz] = inv.size;
  if (mode.lengthMm !== undefined) {
    const longest = Math.max(sx, sy, sz);
    if (Math.abs(longest - mode.lengthMm) > LENGTH_TOLERANCE * mode.lengthMm) {
      return {
        error: 'wrong-length',
        message: `longest side is ${round2(longest)} mm, expected ${mode.lengthMm} mm`,
      };
    }
    return null;
  }
  const { heightMm, baseMm } = mode;
  if (Math.abs(sz - heightMm) > HEIGHT_TOLERANCE * heightMm) {
    return {
      error: 'wrong-height',
      message: `height is ${round2(sz)} mm, expected ${heightMm} mm`,
    };
  }
  const footprint = Math.max(sx, sy);
  if (footprint > baseMm * BASE_MAX_FACTOR || footprint < baseMm * BASE_MIN_FACTOR) {
    return {
      error: 'wrong-base',
      message: `base is ${round2(footprint)} mm, expected ${baseMm} mm (accepted ${round2(baseMm * BASE_MIN_FACTOR)} to ${round2(baseMm * BASE_MAX_FACTOR)} mm)`,
    };
  }
  return null;
}

/** The version of the program: the last token of `--version`, or null when it fails. */
async function toolVersion(runner, binary, jobDir) {
  const run = await runner(binary, ['--version'], { cwd: jobDir });
  if (run.code !== 0) return null;
  const tokens = String(run.stdout ?? '').trim().split(/\s+/).filter((t) => t !== '');
  return tokens.length > 0 ? tokens[tokens.length - 1] : null;
}

/**
 * Evaluates, checks and records one Sculta job.
 * Resolves to { ok: true, size: [x, y, z] } or { ok: false, error, message }.
 */
export async function runSculta({
  jobDir,
  binary,
  heightMm,
  baseMm,
  baseThicknessMm,
  lengthMm,
  runner = defaultRunner,
}) {
  // Exactly one mode: a prop gives only lengthMm; a creature gives all three creature values.
  const propMode = lengthMm !== undefined;
  const creatureGiven = heightMm !== undefined || baseMm !== undefined || baseThicknessMm !== undefined;
  if (propMode && creatureGiven) {
    throw new Error('give either lengthMm (prop) or heightMm, baseMm and baseThicknessMm (creature), not both');
  }
  if (propMode) {
    requirePositive('lengthMm', lengthMm);
  } else {
    requirePositive('heightMm', heightMm);
    requirePositive('baseMm', baseMm);
    requirePositive('baseThicknessMm', baseThicknessMm);
  }

  // 1. The script must exist.
  if (!fs.existsSync(path.join(jobDir, SCRIPT_NAME))) {
    return { ok: false, error: 'script-missing', message: `${SCRIPT_NAME} was not written` };
  }

  // 2. Evaluate the script: it exports the last part, as a mm STL and a preview picture.
  const evalRun = await runner(binary, [
    'eval', '-u', 'mm', '--profile', 'print', '--strict', '--no-fs',
    '-o', MESH_NAME, '--render', PREVIEW_NAME, '--size', '768', '--view', 'iso',
    SCRIPT_NAME,
  ], { cwd: jobDir });
  if (evalRun.code !== 0 || !fs.existsSync(path.join(jobDir, MESH_NAME))) {
    return { ok: false, error: 'script-error', message: errorLine(evalRun) };
  }
  if (!fs.existsSync(path.join(jobDir, PREVIEW_NAME))) {
    return { ok: false, error: 'preview-failed', message: 'the preview could not be made' };
  }

  // 3. Measure the mesh and check it against the sheet.
  const inspectRun = await runner(binary, ['inspect', '--json', MESH_NAME], { cwd: jobDir });
  let inv;
  try {
    if (inspectRun.code !== 0) throw new Error('inspect exited with an error');
    inv = JSON.parse(String(inspectRun.stdout ?? '')).invariants;
    if (!inv || !Array.isArray(inv.size) || !Array.isArray(inv.bbox_min)) throw new Error('no invariants');
  } catch {
    return { ok: false, error: 'inspect-failed', message: 'the mesh could not be measured' };
  }
  const failure = checkMesh(inv, propMode ? { lengthMm } : { heightMm, baseMm });
  if (failure) return { ok: false, error: failure.error, message: failure.message };

  // 4. Record what the job made.
  writeJson(path.join(jobDir, 'prepare.json'), {
    route: 'sculta', base_merge: 'ok', removed: [], flagged: [], holes_filled: 0,
  });
  writeJson(path.join(jobDir, 'generate.json'), {
    tool_version: await toolVersion(runner, binary, jobDir), unit: 'mm',
  });
  return { ok: true, size: inv.size };
}

function parseArgs(argv) {
  const valued = {
    '--job-dir': 'jobDir', '--binary': 'binary', '--height-mm': 'heightMm',
    '--base-mm': 'baseMm', '--base-thickness-mm': 'baseThicknessMm', '--length-mm': 'lengthMm',
  };
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!Object.hasOwn(valued, arg)) return null;
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return null;
    opts[valued[arg]] = value;
    i++;
  }
  if (!opts.jobDir || !opts.binary) return null;
  // Exactly one mode: the prop length alone, or all three creature values.
  const propMode = opts.lengthMm !== undefined;
  const creatureGiven = CREATURE_KEYS.some((k) => opts[k] !== undefined);
  if (propMode === creatureGiven) return null;
  const numbers = propMode ? ['lengthMm'] : CREATURE_KEYS;
  for (const k of numbers) {
    opts[k] = Number(opts[k]);
    if (!Number.isFinite(opts[k]) || opts[k] <= 0) return null;
  }
  return opts;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) {
    process.stderr.write(`${USAGE}\n`);
    process.exitCode = 2;
    return;
  }
  const result = await runSculta(args);
  if (result.ok) {
    process.stdout.write(`result: ok\nsize: ${result.size.join(',')}\n`);
    process.exitCode = 0;
  } else {
    process.stdout.write(`result: failed\nerror: ${result.error}\nmessage: ${result.message}\n`);
    process.exitCode = 1;
  }
}

// Runs only when executed directly, so tests can import runSculta without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 2;
  });
}
