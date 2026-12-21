// Installs the latest release of the Sculta native program (the mesh generator used by the
// miniatures skill) outside every campaign. Finds the release on GitHub, downloads the
// archive and its .sha256 file, checks the SHA-256 BEFORE anything is extracted, extracts
// it with the system `tar`, and writes ready.json last. On any failure the installation
// folder of that tag is removed, so no half installation is left behind.
//
// Layout: <dataDir>/third-party/sculta/<tag>/{download/, app/, ready.json}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultDownload,
  defaultRunner,
  resolveDataDir,
} from '../../../../../../scripts/lib/third-party/install.mjs';

const REPO = 'wrong-nebula/sculta';
const RELEASE_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const SCHEMA = 'yllir.sculta.ready.v1';
const MESSAGE_LIMIT = 200;
const TAG_PATTERN = /^[A-Za-z0-9._-]+$/;

// platform-arch -> the release asset base name, archive extension and the program file name.
const BUILDS = {
  'darwin-arm64': { base: 'sculta-macos-aarch64', ext: '.tar.gz', exe: 'sculta' },
  'darwin-x64': { base: 'sculta-macos-x86_64', ext: '.tar.gz', exe: 'sculta' },
  'linux-x64': { base: 'sculta-linux-x86_64-musl', ext: '.tar.gz', exe: 'sculta' },
  'linux-arm64': { base: 'sculta-linux-aarch64-musl', ext: '.tar.gz', exe: 'sculta' },
  'win32-x64': { base: 'sculta-windows-x86_64', ext: '.zip', exe: 'sculta.exe' },
};

/** A step failure carrying one of the reasons of the contract. */
class StepError extends Error {
  constructor(reason, message) {
    super(message);
    this.reason = reason;
  }
}

function oneLine(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function failure(reason, message) {
  const text = oneLine(message);
  return { ok: false, reason, message: text.length > MESSAGE_LIMIT ? text.slice(0, MESSAGE_LIMIT) : text };
}

/** The reason of an error: a step's own reason, `disk` for ENOSPC, else the fallback. */
function reasonOf(err, fallback) {
  if (err instanceof StepError) return err.reason;
  if (err && err.code === 'ENOSPC') return 'disk';
  return fallback;
}

/**
 * The asset names for a platform and architecture, or null when no build is published:
 * { base, archive (file name), checksum (file name), exe (program file name) }.
 */
export function assetFor(platform, arch) {
  const key = `${platform}-${arch}`;
  if (!Object.hasOwn(BUILDS, key)) return null;
  const build = BUILDS[key];
  return {
    base: build.base,
    archive: build.base + build.ext,
    checksum: `${build.base}.sha256`,
    exe: build.exe,
  };
}

/** The default JSON fetch of the GitHub API. Rejects with an Error carrying `status` on non-2xx. */
async function defaultFetchJson(url) {
  const res = await fetch(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'yllir' },
  });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/**
 * The latest release: { tag, assets } where assets maps each asset file name to its
 * download URL. Throws when the answer has no tag.
 */
export async function latestRelease({ fetchJson = defaultFetchJson } = {}) {
  const json = await fetchJson(RELEASE_URL);
  const tag = json && typeof json.tag_name === 'string' ? json.tag_name : '';
  if (tag === '') throw new Error('the release has no tag');
  const assets = {};
  for (const asset of (json && Array.isArray(json.assets) ? json.assets : [])) {
    if (asset && typeof asset.name === 'string') assets[asset.name] = asset.browser_download_url;
  }
  return { tag, assets };
}

/**
 * The SHA-256 (lowercase hex) that a .sha256 file lists for fileName, or null. The file
 * may hold several lines of the form `<64 hex>  <file name>`.
 */
export function parseChecksum(text, fileName) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (match && match[2] === fileName) return match[1].toLowerCase();
  }
  return null;
}

/** The numeric parts of a version tag such as `v0.10.0`. */
function versionParts(tag) {
  return String(tag)
    .replace(/^v/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
}

/** Compares two tags part by part as numbers: negative, zero or positive. */
function compareVersions(a, b) {
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** The { version, binary } of one ready.json, or null when it is missing or not valid. */
function readReadyFile(file) {
  let ready;
  try {
    ready = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!ready || ready.schema !== SCHEMA) return null;
  if (typeof ready.version !== 'string' || ready.version === '') return null;
  if (typeof ready.binary !== 'string' || ready.binary === '') return null;
  try {
    if (!fs.statSync(ready.binary).isFile()) return null;
  } catch {
    return null;
  }
  return { version: ready.version, binary: ready.binary };
}

/**
 * The installed Sculta with the highest version (compared by number, so v0.10.0 is above
 * v0.4.7): { binary, version }, or null. `platform` and `arch` are accepted for symmetry
 * with installSculta and not used.
 */
export function readSculta(dataDir, _options = {}) {
  const base = path.join(resolveDataDir(dataDir), 'third-party', 'sculta');
  let entries;
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  let best = null;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const ready = readReadyFile(path.join(base, entry.name, 'ready.json'));
    if (ready && (best === null || compareVersions(ready.version, best.version) > 0)) best = ready;
  }
  return best ? { binary: best.binary, version: best.version } : null;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Breadth-first search for the program file under a folder; the shallowest match wins. */
function findExe(dir, name) {
  const queue = [dir];
  while (queue.length > 0) {
    const current = queue.shift();
    const entries = fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.isFile() && entry.name === name) return path.join(current, entry.name);
    }
    for (const entry of entries) {
      if (entry.isDirectory()) queue.push(path.join(current, entry.name));
    }
  }
  return null;
}

/** Downloads one file; a failure is a `network` step error, or `disk` when the disk is full. */
async function fetchTo(download, url, file, what) {
  try {
    await download(url, file);
  } catch (err) {
    throw new StepError(reasonOf(err, 'network'), `download of the ${what} failed: ${oneLine(err.message)}`);
  }
  if (!fs.existsSync(file)) throw new StepError('network', `download of the ${what} wrote no file`);
}

/** Writes ready.json through a temporary file, so it appears only when complete. */
function writeReady(tagDir, ready) {
  const file = path.join(tagDir, 'ready.json');
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ready, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

/**
 * Installs the latest Sculta release. Resolves to { ok: true, version, binary } or
 * { ok: false, reason, message }, reason one of: unsupported, network, hash, disk, failed.
 * Never rejects.
 */
export async function installSculta({
  dataDir,
  platform = process.platform,
  arch = process.arch,
  fetchJson = defaultFetchJson,
  download = defaultDownload,
  runner = defaultRunner,
} = {}) {
  const asset = assetFor(platform, arch);
  if (asset === null) return failure('unsupported', `no Sculta build is published for ${platform}-${arch}`);

  let release;
  try {
    release = await latestRelease({ fetchJson });
  } catch (err) {
    return failure('network', `could not read the latest Sculta release: ${oneLine(err.message)}`);
  }
  const tag = release.tag;
  if (!TAG_PATTERN.test(tag)) return failure('failed', `release tag ${tag} is not a plain folder name`);

  const tagDir = path.join(resolveDataDir(dataDir), 'third-party', 'sculta', tag);
  const installed = readReadyFile(path.join(tagDir, 'ready.json'));
  if (installed) return { ok: true, version: tag, binary: installed.binary };

  const archiveUrl = release.assets[asset.archive];
  const checksumUrl = release.assets[asset.checksum];
  if (!archiveUrl || !checksumUrl) {
    return failure('failed', `release ${tag} has no ${asset.archive} or ${asset.checksum}`);
  }

  // Start from a clean folder: a leftover of an interrupted run must not be reused.
  fs.rmSync(tagDir, { recursive: true, force: true });
  const downloadDir = path.join(tagDir, 'download');
  const appDir = path.join(tagDir, 'app');
  try {
    fs.mkdirSync(downloadDir, { recursive: true });
    const checksumFile = path.join(downloadDir, asset.checksum);
    const archiveFile = path.join(downloadDir, asset.archive);

    await fetchTo(download, checksumUrl, checksumFile, 'checksum file');
    const expected = parseChecksum(fs.readFileSync(checksumFile, 'utf8'), asset.archive);
    if (expected === null) throw new StepError('hash', `${asset.checksum} lists no ${asset.archive}`);

    await fetchTo(download, archiveUrl, archiveFile, 'archive');
    // The hash is checked before the archive is extracted, always.
    if (sha256File(archiveFile) !== expected) {
      throw new StepError('hash', `${asset.archive} checksum does not match`);
    }

    fs.mkdirSync(appDir, { recursive: true });
    const res = await runner('tar', ['-xf', archiveFile, '-C', appDir], {});
    if (res.code !== 0) throw new StepError('failed', `could not extract ${asset.archive}: ${oneLine(res.stderr)}`);

    const binary = findExe(appDir, asset.exe);
    if (binary === null) throw new StepError('failed', `${asset.archive} does not contain ${asset.exe}`);
    if (platform !== 'win32') fs.chmodSync(binary, 0o755);

    fs.rmSync(downloadDir, { recursive: true, force: true });
    writeReady(tagDir, { schema: SCHEMA, version: tag, binary });
    return { ok: true, version: tag, binary };
  } catch (err) {
    fs.rmSync(tagDir, { recursive: true, force: true });
    return failure(reasonOf(err, 'failed'), err.message);
  }
}
