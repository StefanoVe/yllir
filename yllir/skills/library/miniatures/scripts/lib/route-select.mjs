// Chooses the 3D route for a miniature: the providers in providers/<id>/provider.yaml,
// filtered by target, memory and exclusions, in their declared order. A route is
// "ready" when its third-party installation is complete (see readReady). Stub is
// never chosen automatically: it has no order.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYamlLite } from '../../../../../scripts/lib/yaml-lite.mjs';
import { readReady, resolveDataDir, loadManifest } from '../../../../../scripts/lib/third-party/install.mjs';

const DEFAULT_SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Loads every provider of the skill, keyed by id.
 * @param {string} skillDir the miniatures skill folder
 * @returns {Record<string, object>} the parsed provider.yaml of each provider
 */
export function loadProviders(skillDir = DEFAULT_SKILL_DIR) {
  const root = path.join(skillDir, 'providers');
  const providers = {};
  const problems = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(root, entry.name, 'provider.yaml');
    if (!fs.existsSync(file)) continue;
    const { data, errors } = parseYamlLite(fs.readFileSync(file, 'utf8'));
    if (errors.length > 0) {
      problems.push(`${file} line ${errors[0].line}: ${errors[0].message}`);
      continue;
    }
    providers[data.id] = data;
  }
  if (problems.length > 0) throw new Error(`invalid provider file: ${problems.join('; ')}`);
  return providers;
}

const supports = (provider, target) => Array.isArray(provider.platforms) && provider.platforms.includes(target);

/**
 * Chooses the route for a target.
 * @param {object} opts
 * @param {string} opts.skillDir the miniatures skill folder
 * @param {string} opts.platform process platform, e.g. 'darwin'
 * @param {string} opts.arch process arch, e.g. 'arm64'
 * @param {number} opts.memoryGb unified or system memory in GB
 * @param {(id: string) => boolean} opts.isReady whether the route is installed
 * @param {string} [opts.route] an explicit route id, used as is when it supports the target
 * @param {string[]} [opts.exclude] route ids to skip in the automatic order
 * @returns {{route: string|null, reason: string, disk_mb?: number, candidates?: string[]}}
 */
export function selectRoute({ skillDir = DEFAULT_SKILL_DIR, platform, arch, memoryGb, isReady, route, exclude = [] }) {
  const target = `${platform}-${arch}`;
  const providers = loadProviders(skillDir);

  if (route !== undefined && route !== null) {
    const provider = providers[route];
    if (!provider) return { route: null, reason: 'unknown-route' };
    if (!supports(provider, target)) return { route: null, reason: 'unsupported' };
    return { route, reason: 'requested', disk_mb: provider.disk_mb, candidates: [] };
  }

  const memory = Number(memoryGb) || 0;
  const candidates = Object.values(providers)
    .filter((p) => p.order !== undefined)
    .sort((a, b) => a.order - b.order)
    .filter((p) => !exclude.includes(p.id))
    .filter((p) => supports(p, target))
    .filter((p) => !(p.min_memory_gb > memory));

  if (candidates.length === 0) return { route: null, reason: 'unsupported' };

  const ready = candidates.find((p) => isReady(p.id));
  if (ready) return { route: ready.id, reason: 'ready' };

  return {
    route: null,
    reason: 'not-installed',
    disk_mb: candidates[0].disk_mb,
    candidates: candidates.map((p) => p.id),
  };
}

/**
 * Default readiness check: a route with no manifest (stub) is always ready; otherwise
 * its manifest's ready.json must match the pinned commit in the data folder.
 * @param {string} dataDir the plugin data folder (may be empty for the OS default)
 * @param {{skillDir?: string, pluginRoot?: string}} [opts]
 * @returns {(id: string) => boolean}
 */
export function defaultIsReady(dataDir, { skillDir = DEFAULT_SKILL_DIR, pluginRoot } = {}) {
  const providers = loadProviders(skillDir);
  const dir = resolveDataDir(dataDir);
  return (id) => {
    const provider = providers[id];
    if (!provider) return false;
    if (!provider.manifest) return true;
    let manifest;
    try {
      manifest = pluginRoot ? loadManifest(provider.manifest, pluginRoot) : loadManifest(provider.manifest);
    } catch {
      return false;
    }
    return Boolean(readReady(dir, manifest));
  };
}
