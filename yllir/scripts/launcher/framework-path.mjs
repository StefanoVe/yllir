// Keeps <home>/.yllir/framework-path up to date: one line with the framework root,
// read by the shortcuts of the campaign folders. Called at every session start.
// The record only moves forward: a session of an older framework never overwrites
// a record that names a newer, usable installation.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Leading MAJOR.MINOR.PATCH of a version string as [n, n, n], or null. Suffixes ignored. */
export function parseVersion(text) {
  if (text === null || text === undefined) return null;
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(text));
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** -1, 0 or 1 comparing two versions as numbers; null when either side has no MAJOR.MINOR.PATCH. */
export function compareFrameworkVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left === null || right === null) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] < right[i]) return -1;
    if (left[i] > right[i]) return 1;
  }
  return 0;
}

function emptyInstallation() {
  return { root: '', exists: false, usable: false, version: null, discarded: false };
}

/**
 * Facts about one installation root: whether the folder exists, whether its start script
 * is present (start.ps1 on Windows, start.sh elsewhere), its version from
 * .claude-plugin/plugin.json, and whether the plugin system marked it as discarded.
 * Never throws.
 */
export function describeInstallation(root, { platform = process.platform } = {}) {
  try {
    if (typeof root !== 'string' || root === '') return emptyInstallation();
    const resolved = path.resolve(root);

    let exists = false;
    try {
      exists = fs.statSync(resolved).isDirectory();
    } catch {
      exists = false;
    }

    const startScript = platform === 'win32' ? 'start.ps1' : 'start.sh';
    const usable = fs.existsSync(path.join(resolved, 'scripts', 'launcher', startScript));

    let version = null;
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(resolved, '.claude-plugin', 'plugin.json'), 'utf8'));
      if (typeof manifest.version === 'string' && parseVersion(manifest.version) !== null) {
        version = manifest.version;
      }
    } catch {
      version = null;
    }

    const discarded = fs.existsSync(path.join(resolved, '.orphaned_at'));
    return { root: resolved, exists, usable, version, discarded };
  } catch {
    return emptyInstallation();
  }
}

/**
 * True when `own` must replace `recorded` (both are describeInstallation results;
 * `recorded` is null when there is no record). Rules in order: an unusable, missing or
 * unversioned record is replaced; a discarded record yields to a live installation; an
 * own installation without version never replaces; otherwise own replaces when its version
 * is equal or newer (equal: last one wins).
 */
export function shouldReplace(recorded, own) {
  if (!recorded || !recorded.exists || !recorded.usable || recorded.version === null) return true;
  if (recorded.discarded && !own.discarded) return true;
  if (own.version === null) return false;
  const order = compareFrameworkVersions(own.version, recorded.version);
  return order !== null && order >= 0;
}

/** Reads the first line of the record, trimmed. Null when there is no record or it is empty. */
function readRecordedRoot(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { text: null, root: null };
  }
  const line = text.split('\n')[0].trim();
  return { text, root: line === '' ? null : line };
}

/**
 * Writes the framework root into <home>/.yllir/framework-path when shouldReplace allows it
 * (temp file + rename, only when the content differs). Never throws.
 * Returns true when the record names this root afterwards, false otherwise (kept or failure).
 */
export function writeFrameworkPath(frameworkRoot, home = os.homedir()) {
  try {
    const dir = path.join(home, '.yllir');
    const file = path.join(dir, 'framework-path');
    const own = describeInstallation(frameworkRoot);
    const content = `${own.root}\n`;
    if (own.root === '') return false;

    const { text, root: recordedRoot } = readRecordedRoot(file);
    if (text === content) return true;

    const recorded = recordedRoot === null ? null : describeInstallation(recordedRoot);
    if (!shouldReplace(recorded, own)) return false;

    fs.mkdirSync(dir, { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, content);
    fs.renameSync(temp, file);
    return true;
  } catch {
    return false;
  }
}
