#!/usr/bin/env node
// Runs one miniature: scale, route choice, job folder, generation, mesh preparation and preview.
// Usage: node miniature-run.mjs <campaignRoot> --document "<rel path>" --image "<rel png>"
//        [--data-dir <path>] [--route <id>] [--exclude <id,id>]
// Exit codes: 0 ok, 1 failed or unavailable, 2 usage error.
// Python only ever receives paths, numbers and the up axis: never campaign text (FR-025).

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultRunner,
  installDir,
  loadManifest,
  readReady,
  resolveDataDir,
} from '../../../../scripts/lib/third-party/install.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import { loadProviders, selectRoute } from './lib/route-select.mjs';
import { loadProfile } from './lib/defaults.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILL_DIR = path.resolve(HERE, '..');
const DEFAULT_PLUGIN_ROOT = path.resolve(HERE, '..', '..', '..', '..');
const GIB = 1024 ** 3;
const MB = 1e6;
const MESH_HEADER_BYTES = 84;
const BYTES_PER_TRIANGLE = 50;
const USAGE = 'usage: node miniature-run.mjs <campaignRoot> --document "<rel path>" --image "<rel png>" '
  + '[--data-dir <path>] [--route <id>] [--exclude <id,id>]';

function parseArgs(argv) {
  const opts = { root: null, document: null, image: null, dataDir: undefined, route: null, exclude: [] };
  const valued = { '--document': 'document', '--image': 'image', '--data-dir': 'dataDir', '--route': 'route', '--exclude': 'exclude' };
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
  return opts.root !== null && opts.document !== null && opts.image !== null ? opts : null;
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
async function runReal({ skillDir, runner, dataDir, manifest, route, ready, jobDir, input, scale, profile, budget }) {
  const python = ready.python;
  const env = { ...process.env, ...(ready.env ?? {}) };
  const readyJson = path.join(installDir(dataDir, manifest), 'ready.json');
  const gen = await runner(
    python,
    [path.join(skillDir, 'providers', route, 'scripts', 'generate.py'), '--image', input, '--out-dir', jobDir, '--ready', readyJson],
    { cwd: jobDir, env },
  );
  if (gen.code !== 0) {
    return { ok: false, stage: 'generate', error: errorCode(gen) ?? 'generate-failed', message: `the ${route} route failed` };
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
    return { ok: false, stage: 'prepare', error: errorCode(prep) ?? 'prepare-failed', message: 'the mesh could not be prepared' };
  }
  const pv = await runner(
    python,
    [path.join(skillDir, 'scripts', 'py', 'preview.py'), '--mesh', prepared, '--out', path.join(jobDir, 'preview.png')],
    { cwd: jobDir, env },
  );
  if (pv.code !== 0) {
    return { ok: false, stage: 'prepare', error: 'preview-failed', message: 'the preview could not be made' };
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
}) {
  const providers = loadProviders(skillDir);
  const readyOf = (id) => (id === 'stub' ? {} : readyFor(id));
  const pick = (excluded) => selectRoute({ skillDir, platform, arch, memoryGb, isReady: (id) => readyOf(id) !== null, route, exclude: excluded });

  // 1. Scale of the sheet, from the scale command.
  const scaleRun = await runner(
    process.execPath,
    [path.join(skillDir, 'scripts', 'miniature-scale.mjs'), root, '--document', document],
    { cwd: root },
  );
  const scaleOut = parseKeyValues(scaleRun.stdout);
  if (scaleRun.code !== 0) {
    return failed(scaleOut.error ?? 'scale-failed', scaleOut.message ?? 'the scale of the sheet cannot be read');
  }
  const scale = {
    size: scaleOut.size,
    height_mm: Number(scaleOut.height_mm),
    base_mm: Number(scaleOut.base_mm),
    source: scaleOut.source,
  };

  // 2. Route choice.
  let sel = pick(exclude);
  if (sel.route === null) {
    return { result: 'unavailable', reason: sel.reason, disk_mb: sel.disk_mb, candidates: sel.candidates };
  }
  if (readyOf(sel.route) === null) {
    return { result: 'unavailable', reason: 'not-installed', disk_mb: sel.disk_mb, candidates: sel.candidates ?? [sel.route] };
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

  // 4 and 5. Generate; on a technical failure and no route chosen by hand, retry once per route.
  let current = sel.route;
  let fallbackFrom = null;
  let excluded = [...exclude];
  for (;;) {
    const manifest = current === 'stub' ? null : loadManifest(providers[current].manifest, pluginRoot);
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
      created: created.toISOString(),
    });

    const out = current === 'stub'
      ? await runStub({ skillDir, runner, jobDir, input })
      : await runReal({
        skillDir, runner, dataDir: resolveDataDir(dataDir), manifest, route: current, ready: readyOf(current),
        jobDir, input, scale, profile, budget,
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
    if (sel.route === null || readyOf(sel.route) === null) return failed(out.error, out.message);
    current = sel.route;
  }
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
    if (!provider?.manifest) return null;
    return readReady(dataDir, loadManifest(provider.manifest, DEFAULT_PLUGIN_ROOT));
  };

  const result = await runMiniature({
    root: path.resolve(args.root),
    document: args.document,
    image: args.image,
    dataDir,
    // YLLIR_MINIATURE_ROUTE exists for the testbench only, like YLLIR_CODEX_BIN for images.
    route: args.route ?? (process.env.YLLIR_MINIATURE_ROUTE || null),
    exclude: args.exclude,
    memoryGb: os.totalmem() / GIB,
    readyFor,
  });
  process.stdout.write(`${linesOf(result).join('\n')}\n`);
  exitWith(result.result === 'ok' ? 0 : 1);
}

// Runs only when executed directly, so tests can import runMiniature without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli(main);
