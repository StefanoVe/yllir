#!/usr/bin/env node
// Runs one miniature: scale, route choice, job folder, generation, mesh preparation and preview.
// A binary route (sculta) takes two calls: the first one prepares the job and returns
// 'needs-script' (the main agent writes model.sculta), the second one, with --job <id>,
// evaluates that script and finishes the job. No route falls back to another inside a sculta job.
// Usage: node miniature-run.mjs <campaignRoot> --document "<rel path>" --image "<rel png>"
//        [--data-dir <path>] [--route <id>] [--exclude <id,id>] [--resolution <128..768>]
//        [--length-mm <n> [--prop "<name>"]] [--seed <integer>]
//        node miniature-run.mjs <campaignRoot> --job <id> [--data-dir <path>]
// --length-mm makes a prop job: the length comes from the master, the scale command is not run,
// and only the sculta route is possible (no other route, no fallback).
// --seed and --resolution go to the generate.py of any Python route (hunyuan3d, triposr); both are stored in job.json.
// Exit codes: 0 ok or needs-script, 1 failed or unavailable, 2 usage error.
// Python only ever receives paths, numbers and the up axis: never campaign text (FR-025).

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultRunner,
  ensureInstalled,
  installDir,
  loadManifest,
  packagesCurrent,
  readReady,
  resolveDataDir,
} from '../../../../scripts/lib/third-party/install.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import { loadProviders, selectRoute } from './lib/route-select.mjs';
import { loadProfile } from './lib/defaults.mjs';
import { readSculta } from '../providers/sculta/scripts/sculta-install.mjs';
import { runSculta as defaultRunSculta } from '../providers/sculta/scripts/sculta-run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILL_DIR = path.resolve(HERE, '..');
const DEFAULT_PLUGIN_ROOT = path.resolve(HERE, '..', '..', '..', '..');
const GIB = 1024 ** 3;
const MB = 1e6;
const MESH_HEADER_BYTES = 84;
const BYTES_PER_TRIANGLE = 50;
const SCRIPT_NAME = 'model.sculta';
const JOB_ID_PATTERN = /^job-\d{8}-\d{6}-[0-9a-f]{4}$/;
const RESOLUTION_MIN = 128;
const RESOLUTION_MAX = 768;
const DETAIL_MAX = 200;
const USAGE = 'usage: node miniature-run.mjs <campaignRoot> --document "<rel path>" --image "<rel png>" '
  + '[--data-dir <path>] [--route <id>] [--exclude <id,id>] [--resolution <n>] [--length-mm <n> [--prop "<name>"]] [--seed <integer>]\n'
  + '       node miniature-run.mjs <campaignRoot> --job <id> [--data-dir <path>]';

function parseArgs(argv) {
  const opts = {
    root: null, document: null, image: null, dataDir: undefined, route: null, exclude: [], job: null,
    lengthMm: null, prop: null, resolution: null, seed: null,
  };
  const valued = {
    '--document': 'document', '--image': 'image', '--data-dir': 'dataDir', '--route': 'route', '--exclude': 'exclude', '--job': 'job',
    '--length-mm': 'lengthMm', '--prop': 'prop', '--resolution': 'resolution', '--seed': 'seed',
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (Object.hasOwn(valued, arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return null;
      if (arg === '--exclude') opts.exclude = value.split(',').filter((id) => id !== '');
      else opts[valued[arg]] = value;
      i++;
    } else if (arg.startsWith('--') || arg === '' || opts.root !== null) {
      return null;
    } else {
      opts.root = arg;
    }
  }
  if (opts.root === null) return null;
  // The second call of a sculta job needs only the job id.
  if (opts.job !== null) return opts;

  if (opts.lengthMm !== null) {
    const length = Number(opts.lengthMm);
    if (!Number.isFinite(length) || length <= 0) return null;
    opts.lengthMm = length;
  }
  // A prop name only makes sense for a prop job, which is the one given by --length-mm.
  if (opts.prop !== null && (opts.prop === '' || opts.lengthMm === null)) return null;
  if (opts.seed !== null) {
    if (!/^-?\d+$/.test(opts.seed) || !Number.isSafeInteger(Number(opts.seed))) return null;
    opts.seed = Number(opts.seed);
  }
  if (opts.resolution !== null) {
    const resolution = Number(opts.resolution);
    if (!/^\d+$/.test(opts.resolution) || resolution < RESOLUTION_MIN || resolution > RESOLUTION_MAX) return null;
    opts.resolution = resolution;
  }
  return opts.document !== null && opts.image !== null ? opts : null;
}

/** Reads the `key: value` lines of a tool's stdout. */
function parseKeyValues(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const match = /^([a-z_]+): (.*)$/.exec(line.trim());
    if (match) out[match[1]] = match[2];
  }
  return out;
}

/** The `error: <code>` value a tool printed on stdout or stderr, or null. */
function errorCode(run) {
  const match = /^error:\s*(\S+)/m.exec(`${run.stdout ?? ''}\n${run.stderr ?? ''}`);
  return match ? match[1] : null;
}

/**
 * The detail of a failed tool step: its own `message:` line, else the last non-empty stderr line,
 * collapsed to one line and cut at DETAIL_MAX characters. Empty when the tool said nothing.
 */
function failureDetail(run) {
  const collapse = (text) => String(text ?? '').split(/\s+/).filter((word) => word !== '').join(' ');
  const stderrLines = String(run.stderr ?? '').split('\n').filter((line) => line.trim() !== '');
  const text = collapse(parseKeyValues(run.stdout).message) || collapse(stderrLines.at(-1));
  return text.slice(0, DETAIL_MAX);
}

/** The message of a failed tool step: the base text, then the tool's detail when it gave one. */
function stepMessage(base, run) {
  const detail = failureDetail(run);
  return detail === '' ? base : `${base}: ${detail}`;
}

function readJsonOrNull(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** YYYYMMDD-HHMMSS in UTC. */
function stampOf(date) {
  const iso = date.toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}-${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
}

const failed = (error, message) => ({ result: 'failed', error, message });

/** Folder of a job, relative to the campaign root, with forward slashes. */
const jobFolderOf = (root, jobId) => path.relative(root, path.join(root, '.campaign', 'state', 'miniatures', jobId)).split(path.sep).join('/');

/** The stub route: copies the fixture mesh and uses the input picture as the preview, so an agent that looks at the preview sees the figure. No Python. */
async function runStub({ skillDir, runner, jobDir, input }) {
  const raw = path.join(jobDir, 'raw.stl');
  const gen = await runner(
    process.execPath,
    [path.join(skillDir, 'providers', 'stub', 'scripts', 'stub.mjs'), '--image', input, '--output', raw],
    { cwd: jobDir },
  );
  if (gen.code !== 0 || !fs.existsSync(raw)) {
    return { ok: false, stage: 'generate', error: 'generate-failed', message: 'the stub route made no mesh' };
  }
  fs.copyFileSync(raw, path.join(jobDir, 'prepared.stl'));
  writeJson(path.join(jobDir, 'prepare.json'), { route: 'stub', base_merge: 'ok', removed: [], flagged: [], holes_filled: 0 });
  fs.copyFileSync(input, path.join(jobDir, 'preview.png'));
  return { ok: true, base_merge: 'ok' };
}

/** A real route: generate, then prepare the mesh, then preview, all with the route's Python. */
async function runReal({ skillDir, runner, dataDir, manifest, route, ready, jobDir, input, scale, profile, budget, resolution, seed }) {
  const python = ready.python;
  const env = { ...process.env, ...(ready.env ?? {}) };
  const readyJson = path.join(installDir(dataDir, manifest), 'ready.json');
  const gen = await runner(
    python,
    [
      path.join(skillDir, 'providers', route, 'scripts', 'generate.py'), '--image', input, '--out-dir', jobDir, '--ready', readyJson,
      ...(resolution !== null ? ['--resolution', String(resolution)] : []),
      ...(seed !== null ? ['--seed', String(seed)] : []),
    ],
    { cwd: jobDir, env },
  );
  if (gen.code !== 0) {
    return { ok: false, stage: 'generate', error: errorCode(gen) ?? 'generate-failed', message: stepMessage(`the ${route} route failed`, gen) };
  }
  const info = readJsonOrNull(path.join(jobDir, 'generate.json'));
  if (!info || typeof info.up_axis !== 'string') {
    return { ok: false, stage: 'generate', error: 'generate-failed', message: `the ${route} route wrote no up axis` };
  }

  const raw = path.join(jobDir, 'raw.obj');
  const prepared = path.join(jobDir, 'prepared.stl');
  const prep = await runner(
    python,
    [
      path.join(skillDir, 'scripts', 'py', 'prepare.py'),
      '--raw', raw, '--out-dir', jobDir, '--up-axis', info.up_axis,
      // One argument, so argparse never reads a value like '-y' as an option.
      ...(typeof info.front_axis === 'string' ? [`--front-axis=${info.front_axis}`] : []),
      '--height-mm', String(scale.height_mm), '--base-mm', String(scale.base_mm),
      '--base-thickness-mm', String(profile.base_thickness_mm), '--budget-triangles', String(budget),
    ],
    { cwd: jobDir, env },
  );
  if (prep.code !== 0) {
    return { ok: false, stage: 'prepare', error: errorCode(prep) ?? 'prepare-failed', message: stepMessage('the mesh could not be prepared', prep) };
  }
  const pv = await runner(
    python,
    [path.join(skillDir, 'scripts', 'py', 'preview.py'), '--mesh', prepared, '--out', path.join(jobDir, 'preview.png')],
    { cwd: jobDir, env },
  );
  if (pv.code !== 0) {
    return { ok: false, stage: 'prepare', error: 'preview-failed', message: stepMessage('the preview could not be made', pv) };
  }
  const prepareInfo = readJsonOrNull(path.join(jobDir, 'prepare.json'));
  return { ok: true, base_merge: prepareInfo?.base_merge ?? null };
}

/**
 * Runs one miniature. Resolves to the result object printed by the command line:
 * { result: 'ok', job, folder, route, fallback_from?, prepared, preview, prepare, base_merge }
 * { result: 'failed', error, message } or { result: 'unavailable', reason, disk_mb?, candidates? }.
 */
export async function runMiniature({
  root,
  document,
  image,
  dataDir,
  route = null,
  exclude = [],
  skillDir = DEFAULT_SKILL_DIR,
  pluginRoot = DEFAULT_PLUGIN_ROOT,
  platform = process.platform,
  arch = process.arch,
  memoryGb = os.totalmem() / GIB,
  runner = defaultRunner,
  now = () => new Date(),
  readyFor = () => null,
  ensureTools = ensureInstalled,
  lengthMm = null,
  prop = null,
  resolution = null,
  seed = null,
}) {
  // A prop is made only by the sculta route, so the route is fixed and nothing falls back.
  const isProp = lengthMm !== null;
  if (isProp && route !== null && route !== 'sculta') {
    return failed('route-not-allowed', `a prop is made only by the sculta route, not by ${route}`);
  }
  if (isProp && exclude.includes('sculta')) {
    return failed('route-excluded', 'the sculta route is the only route for a prop and it was excluded');
  }
  const providers = loadProviders(skillDir);
  const readyOf = (id) => (id === 'stub' ? {} : readyFor(id));
  const pick = (excluded) => selectRoute({
    skillDir, platform, arch, memoryGb, isReady: (id) => readyOf(id) !== null, route: isProp ? 'sculta' : route, exclude: excluded,
  });

  // 1. Scale: a sheet is measured by the scale command; a prop takes its length from the master.
  let scale;
  if (isProp) {
    scale = { subject: 'prop', name: prop, length_mm: lengthMm, source: 'prop' };
  } else {
    const scaleRun = await runner(
      process.execPath,
      [path.join(skillDir, 'scripts', 'miniature-scale.mjs'), root, '--document', document],
      { cwd: root },
    );
    const scaleOut = parseKeyValues(scaleRun.stdout);
    if (scaleRun.code !== 0) {
      return failed(scaleOut.error ?? 'scale-failed', scaleOut.message ?? 'the scale of the sheet cannot be read');
    }
    scale = {
      size: scaleOut.size,
      height_mm: Number(scaleOut.height_mm),
      base_mm: Number(scaleOut.base_mm),
      source: scaleOut.source,
    };
  }

  // 2. Route choice.
  let sel = pick(exclude);
  if (sel.route === null) {
    return { result: 'unavailable', reason: sel.reason, disk_mb: sel.disk_mb, candidates: sel.candidates };
  }
  if (readyOf(sel.route) === null) {
    return {
      result: 'unavailable',
      reason: 'not-installed',
      disk_mb: sel.disk_mb,
      candidates: isProp ? [sel.route] : (sel.candidates ?? [sel.route]),
    };
  }
  if (!fs.existsSync(path.join(root, image))) return failed('image-missing', `${image} cannot be read`);

  // 3. Job folder and the input picture.
  const created = now();
  // Neutral id: the sheet's name never reaches Python through the job folder (FR-025).
  const jobId = `job-${stampOf(created)}-${randomBytes(2).toString('hex')}`;
  const jobDir = path.join(root, '.campaign', 'state', 'miniatures', jobId);
  fs.mkdirSync(jobDir, { recursive: true });
  const input = path.join(jobDir, 'input.png');
  fs.copyFileSync(path.join(root, image), input);
  const profile = loadProfile();
  const budget = Math.floor((profile.size_mb.target * MB - MESH_HEADER_BYTES) / BYTES_PER_TRIANGLE);
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');

  // A binary route (sculta): write the job and hand the script step to the main agent.
  if (providers[sel.route].kind === 'binary') {
    writeJson(path.join(jobDir, 'job.json'), {
      document,
      image,
      route: sel.route,
      fallback_from: null,
      code_commit: `${sel.route} ${readyOf(sel.route).version}`,
      weights_revision: null,
      scale,
      print: profile,
      resolution,
      ...(seed !== null ? { seed } : {}),
      created: created.toISOString(),
    });
    return {
      result: 'needs-script',
      job: jobId,
      folder: rel(jobDir),
      route: sel.route,
      script: rel(path.join(jobDir, SCRIPT_NAME)),
      reference: rel(input),
      // A prop has no height, base or base thickness: its length is the only measure.
      ...(isProp
        ? { subject: 'prop', length_mm: scale.length_mm, name: scale.name }
        : { height_mm: scale.height_mm, base_mm: scale.base_mm, base_thickness_mm: profile.base_thickness_mm }),
    };
  }

  // 4 and 5. Generate; on a technical failure and no route chosen by hand, retry once per route.
  let current = sel.route;
  let fallbackFrom = null;
  let excluded = [...exclude];
  for (;;) {
    const manifest = current === 'stub' || providers[current].kind === 'binary'
      ? null
      : loadManifest(providers[current].manifest, pluginRoot);
    let ready = manifest === null ? null : readyOf(current);
    // An install from an older release lacks packages that a newer manifest needs: add only those now.
    // The master already agreed to this tool, so no new consent is asked.
    if (manifest !== null && !packagesCurrent(ready, manifest)) {
      const topped = await ensureTools({
        dataDir: resolveDataDir(dataDir), manifest, runner, platform, arch, memoryGb,
      });
      if (!topped.ok) return failed(topped.reason, topped.message);
      ready = topped.ready;
    }
    writeJson(path.join(jobDir, 'job.json'), {
      document,
      image,
      route: current,
      fallback_from: fallbackFrom,
      code_commit: manifest?.commit ?? null,
      weights_revision: manifest?.weights?.[0]?.revision ?? null,
      scale,
      print: profile,
      budget_triangles: budget,
      resolution,
      ...(seed !== null ? { seed } : {}),
      created: created.toISOString(),
    });

    const out = current === 'stub'
      ? await runStub({ skillDir, runner, jobDir, input })
      : await runReal({
        skillDir, runner, dataDir: resolveDataDir(dataDir), manifest, route: current, ready,
        jobDir, input, scale, profile, budget,
        // Every Python route (hunyuan3d, triposr) takes the options; the stub and binary routes never get here.
        resolution,
        seed,
      });

    if (out.ok) {
      return {
        result: 'ok',
        job: jobId,
        folder: rel(jobDir),
        route: current,
        fallback_from: fallbackFrom,
        prepared: rel(path.join(jobDir, 'prepared.stl')),
        preview: rel(path.join(jobDir, 'preview.png')),
        prepare: rel(path.join(jobDir, 'prepare.json')),
        base_merge: out.base_merge,
      };
    }
    if (out.stage !== 'generate' || out.error === 'no-alpha' || route) {
      return failed(out.error, out.message);
    }
    excluded = [...excluded, current];
    fallbackFrom = current;
    sel = pick(excluded);
    // A binary route is never a fallback: it needs its own script step, chosen by the agent.
    if (sel.route === null || readyOf(sel.route) === null || providers[sel.route].kind === 'binary') {
      return failed(out.error, out.message);
    }
    current = sel.route;
  }
}

/**
 * Second call of a sculta job: evaluates the job's model.sculta and finishes the job.
 * Resolves to the same ok shape as runMiniature, or { result: 'failed', error, message }.
 */
export async function finishScultaJob({
  root,
  job,
  readyFor = () => null,
  runSculta = defaultRunSculta,
}) {
  if (!JOB_ID_PATTERN.test(String(job))) return failed('job-missing', `${job} is not a job of this campaign`);
  const jobDir = path.join(root, '.campaign', 'state', 'miniatures', job);
  const jobData = readJsonOrNull(path.join(jobDir, 'job.json'));
  if (!jobData) return failed('job-missing', `job ${job} has no job.json`);
  if (jobData.route !== 'sculta') return failed('not-a-sculta-job', `job ${job} was made by ${jobData.route}`);

  const ready = readyFor('sculta');
  if (!ready) return failed('not-installed', 'the Sculta program is not installed');

  const run = await runSculta(jobData.scale?.subject === 'prop'
    ? { jobDir, binary: ready.binary, lengthMm: jobData.scale.length_mm }
    : {
      jobDir,
      binary: ready.binary,
      heightMm: jobData.scale?.height_mm,
      baseMm: jobData.scale?.base_mm,
      baseThicknessMm: jobData.print?.base_thickness_mm,
    });
  if (!run.ok) return failed(run.error, run.message);
  return {
    result: 'ok',
    job,
    folder: jobFolderOf(root, job),
    route: 'sculta',
    fallback_from: null,
    prepared: `${jobFolderOf(root, job)}/prepared.stl`,
    preview: `${jobFolderOf(root, job)}/preview.png`,
    prepare: `${jobFolderOf(root, job)}/prepare.json`,
    base_merge: 'ok',
  };
}

function linesOf(result) {
  return Object.entries(result)
    .filter(([, value]) => value !== undefined && value !== null)
    .filter(([, value]) => !(Array.isArray(value) && value.length === 0))
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(',') : value}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const providers = loadProviders(DEFAULT_SKILL_DIR);
  const dataDir = resolveDataDir(args.dataDir);
  const readyFor = (id) => {
    const provider = providers[id];
    // Binary routes have no manifest: only sculta is one so far.
    if (provider?.kind === 'binary') return id === 'sculta' ? readSculta(dataDir) : null;
    if (!provider?.manifest) return null;
    return readReady(dataDir, loadManifest(provider.manifest, DEFAULT_PLUGIN_ROOT));
  };

  const result = args.job !== null
    ? await finishScultaJob({ root: path.resolve(args.root), job: args.job, readyFor })
    : await runMiniature({
      root: path.resolve(args.root),
      document: args.document,
      image: args.image,
      dataDir,
      // YLLIR_MINIATURE_ROUTE exists for the testbench only, like YLLIR_CODEX_BIN for images.
      route: args.route ?? (process.env.YLLIR_MINIATURE_ROUTE || null),
      exclude: args.exclude,
      lengthMm: args.lengthMm,
      prop: args.prop,
      resolution: args.resolution,
      seed: args.seed,
      memoryGb: os.totalmem() / GIB,
      readyFor,
    });
  process.stdout.write(`${linesOf(result).join('\n')}\n`);
  exitWith(result.result === 'ok' || result.result === 'needs-script' ? 0 : 1);
}

// Runs only when executed directly, so tests can import runMiniature without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli(main);
