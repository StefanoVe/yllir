#!/usr/bin/env node
// Installs one miniature 3D route on first use, outside every campaign. Idempotent.
// Usage: node miniature-setup.mjs <campaignRoot> --route <id> [--data-dir <path>] [--check-only]
// Exit codes: 0 ok or not-installed, 1 unavailable, 2 usage error.

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultDownload,
  defaultRunner,
  ensureInstalled,
  loadManifest,
  packagesCurrent,
  readReady,
  resolveDataDir,
} from '../../../../scripts/lib/third-party/install.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import { loadProviders } from './lib/route-select.mjs';
import { installSculta, readSculta } from '../providers/sculta/scripts/sculta-install.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SKILL_DIR = path.resolve(HERE, '..');
const DEFAULT_PLUGIN_ROOT = path.resolve(HERE, '..', '..', '..', '..');
const GIB = 1024 ** 3;
const USAGE = 'usage: node miniature-setup.mjs <campaignRoot> --route <id> [--data-dir <path>] [--check-only]';

function parseArgs(argv) {
  const opts = { root: null, route: null, dataDir: undefined, checkOnly: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--check-only') {
      opts.checkOnly = true;
    } else if (arg === '--route' || arg === '--data-dir') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return null;
      if (arg === '--route') opts.route = value;
      else opts.dataDir = value;
      i++;
    } else if (arg.startsWith('--') || arg === '' || opts.root !== null) {
      return null;
    } else {
      opts.root = arg;
    }
  }
  return opts.root !== null && opts.route !== null ? opts : null;
}

/**
 * Makes one route ready. Resolves to { result, route, disk_mb?, reason?, message? }.
 * @returns {Promise<{result: string, route: string, disk_mb?: number, reason?: string, message?: string}>}
 */
export async function setupRoute({
  root,
  route,
  dataDir,
  checkOnly = false,
  skillDir = DEFAULT_SKILL_DIR,
  pluginRoot = DEFAULT_PLUGIN_ROOT,
  platform = process.platform,
  arch = process.arch,
  memoryGb = os.totalmem() / GIB,
  runner = defaultRunner,
  download = defaultDownload,
  fetchJson,
  env = process.env,
}) {
  const providers = loadProviders(skillDir);
  const provider = providers[route];
  if (!provider || route === 'stub' || (!provider.manifest && provider.kind !== 'binary')) {
    return { result: 'unavailable', route, reason: 'unsupported', message: `${route} cannot be installed` };
  }

  // A binary route (kind: binary, no Python manifest) is a program downloaded from its release.
  if (provider.kind === 'binary') {
    return setupBinaryRoute({
      route, provider, dataDir, checkOnly, platform, arch, runner, download, fetchJson,
    });
  }

  const manifest = loadManifest(provider.manifest, pluginRoot);
  const target = `${platform}-${arch}`;
  const disk_mb = provider.disk_mb;
  const minMemory = Math.max(manifest.requirements?.min_memory_gb ?? 0, provider.min_memory_gb ?? 0);
  const supported = Array.isArray(provider.platforms) && provider.platforms.includes(target)
    && !(manifest.unsupported ?? []).includes(target);
  if (!supported || memoryGb < minMemory) {
    return { result: 'unavailable', route, disk_mb, reason: 'unsupported', message: `${route} does not run on ${target} with this memory` };
  }

  const dir = resolveDataDir(dataDir);
  const ready = readReady(dir, manifest);
  // An install that lacks the packages of a newer packages_revision is still ready: the run tops it up.
  if (checkOnly) return ready !== null ? { result: 'ok', route, disk_mb } : { result: 'not-installed', route, disk_mb };
  if (ready !== null && packagesCurrent(ready, manifest)) return { result: 'ok', route, disk_mb };

  const installed = await ensureInstalled({
    dataDir: dir,
    manifest,
    runner,
    download,
    platform,
    arch,
    memoryGb,
  });
  if (installed.ok) return { result: 'ok', route, disk_mb };
  return { result: 'unavailable', route, disk_mb, reason: installed.reason, message: installed.message };
}

/** Makes a binary route ready: a release download, checked and extracted by its installer. */
async function setupBinaryRoute({ route, provider, dataDir, checkOnly, platform, arch, runner, download, fetchJson }) {
  const target = `${platform}-${arch}`;
  const disk_mb = provider.disk_mb;
  if (!Array.isArray(provider.platforms) || !provider.platforms.includes(target)) {
    return { result: 'unavailable', route, disk_mb, reason: 'unsupported', message: `${route} does not run on ${target}` };
  }

  // Only sculta is a binary route for now: its installer and its readiness check.
  const dir = resolveDataDir(dataDir);
  if (readSculta(dir) !== null) return { result: 'ok', route, disk_mb };
  if (checkOnly) return { result: 'not-installed', route, disk_mb };

  const installed = await installSculta({ dataDir: dir, platform, arch, fetchJson, download, runner });
  if (installed.ok) return { result: 'ok', route, disk_mb };
  return { result: 'unavailable', route, disk_mb, reason: installed.reason, message: installed.message };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);

  const result = await setupRoute({
    root: path.resolve(args.root),
    route: args.route,
    dataDir: args.dataDir,
    checkOnly: args.checkOnly,
  });

  const lines = [`result: ${result.result}`, `route: ${result.route}`];
  if (result.disk_mb !== undefined) lines.push(`disk_mb: ${result.disk_mb}`);
  if (result.result === 'unavailable') {
    lines.push(`reason: ${result.reason}`);
    if (result.message) lines.push(`message: ${result.message}`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
  exitWith(result.result === 'unavailable' ? 1 : 0);
}

// Runs only when executed directly, so tests can import setupRoute without side effects.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runCli(main);
