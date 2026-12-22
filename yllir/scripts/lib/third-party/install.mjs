// Installs a pinned third-party tool set outside every campaign, driven by its manifest
// in yllir/modules/third-party/<name>.json: a sparse code checkout, a uv binary, a Python
// venv, the packages, and optionally torch, extra checkouts, weights and post-install
// scripts. Idempotent: each step is skipped when its result already exists, and
// ready.json is written last, only when everything succeeded. A manifest whose
// packages_revision is higher than the installed one only gets its packages topped up.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const SCHEMA = 'yllir.third-party.ready.v1';
const MESSAGE_LIMIT = 200;
const GIB = 1024 ** 3;
// Download errors with these codes mean the disk is full or not writable, not that the network failed.
const DISK_ERROR_CODES = new Set(['ENOSPC', 'EACCES', 'EPERM', 'EROFS']);
const DEFAULT_MANIFEST = 'agent-sprite-forge';
const DEFAULT_PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// Paths the maps code reads from ready.json (relative to the install folder); used when a
// manifest has no ready_paths. The main code checkout is the folder 'repo' in the install folder.
const LEGACY_READY_PATHS = {
  generate2dmap: 'repo/skills/generate2dmap',
  generate2dmedia: 'repo/skills/generate2dmedia',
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

/** Reads the pinned manifest of a third-party tool set (default: agent-sprite-forge). */
export function loadManifest(name = DEFAULT_MANIFEST, pluginRoot = DEFAULT_PLUGIN_ROOT) {
  const file = path.join(pluginRoot, 'modules', 'third-party', `${name}.json`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** The OS default data folder, per platform. */
export function defaultDataDir({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'yllir');
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    return path.win32.join(base, 'yllir');
  }
  const xdg = env.XDG_DATA_HOME;
  const base = xdg && xdg !== '' ? xdg : path.posix.join(home, '.local', 'share');
  return path.posix.join(base, 'yllir');
}

/** The given folder when it is usable, else the OS default. Always absolute. */
export function resolveDataDir(given, opts = {}) {
  if (typeof given === 'string' && given !== '' && !given.includes('${')) return path.resolve(given);
  return path.resolve(defaultDataDir(opts));
}

/** The folder of the pinned installation inside the data folder. */
export function installDir(dataDir, manifest) {
  return path.resolve(dataDir, 'third-party', manifest.id, manifest.commit);
}

/** The Python of the venv, per platform. `dir` is the installation folder. */
export function venvPython(dir, platform = process.platform) {
  return platform === 'win32'
    ? path.join(dir, 'venv', 'Scripts', 'python.exe')
    : path.join(dir, 'venv', 'bin', 'python');
}

/** The parsed ready.json when the installation is complete and matches the pinned commit, else null. */
export function readReady(dataDir, manifest) {
  const file = path.join(installDir(dataDir, manifest), 'ready.json');
  let ready;
  try {
    ready = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  if (!ready || ready.schema !== SCHEMA || ready.commit !== manifest.commit) return null;
  if (typeof ready.python !== 'string' || !fs.existsSync(ready.python)) return null;
  return ready;
}

/** True when an installation has the packages of the manifest's packages_revision (absent counts as 1). */
export function packagesCurrent(ready, manifest) {
  return (ready.packages_revision ?? 1) === (manifest.packages_revision ?? 1);
}

/** Runs a command without a shell. Resolves to { code, stdout, stderr }; never rejects. */
export function defaultRunner(cmd, args, { cwd, env, timeoutMs = 900000 } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer = null;
    const finish = (code, extra = '') => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr: stderr + extra });
    };

    let child;
    try {
      child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: 127, stdout: '', stderr: err.message });
      return;
    }
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(124, 'timed out');
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => finish(err.code === 'ENOENT' ? 127 : 1, err.message));
    child.on('close', (code) => finish(code ?? 1));
  });
}

/**
 * Downloads a URL into destFile, sending the given headers. The body is streamed to
 * `destFile.part` so large weights never sit in memory, then renamed into place.
 * Rejects on a non-2xx answer with an Error carrying `status`; on any failure the
 * partial file is removed.
 */
export async function defaultDownload(url, destFile, { headers = {} } = {}) {
  const res = await fetch(url, { redirect: 'follow', headers });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  fs.mkdirSync(path.dirname(destFile), { recursive: true });
  const part = `${destFile}.part`;
  try {
    if (res.body) {
      await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(part));
    } else {
      fs.writeFileSync(part, '');
    }
    fs.renameSync(part, destFile);
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
}

function uvEnv(inst) {
  return {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: path.join(inst, 'python'),
    UV_CACHE_DIR: path.join(inst, 'cache'),
  };
}

/** The sparse-checkout pattern of a manifest path: folders end with a slash, files do not. */
function sparsePattern(p) {
  const last = p.split('/').pop();
  return last.includes('.') ? `/${p}` : `/${p}/`;
}

/** The commit a checkout's HEAD points to, or null when the folder is not a git checkout. */
async function headOf(dir, runner) {
  if (!fs.existsSync(path.join(dir, '.git'))) return null;
  const res = await runner('git', ['rev-parse', 'HEAD'], { cwd: dir });
  return res.code === 0 ? oneLine(res.stdout) : null;
}

async function ensureCode(inst, manifest, runner) {
  const repo = path.join(inst, 'repo');
  const discardRepo = () => fs.rmSync(repo, { recursive: true, force: true });

  if (!fs.existsSync(path.join(repo, '.git'))) {
    discardRepo();
    const sparse = Object.keys(manifest.paths).map(sparsePattern);
    const steps = [
      ['clone', ['clone', '--filter=blob:none', '--no-checkout', '--sparse', manifest.repository, 'repo'], inst],
      ['sparse-checkout', ['sparse-checkout', 'set', '--no-cone', ...sparse], repo],
      ['checkout', ['checkout', '--quiet', manifest.commit], repo],
    ];
    for (const [label, args, cwd] of steps) {
      const res = await runner('git', args, { cwd });
      if (res.code !== 0) {
        discardRepo();
        throw new StepError('network', `git ${label} failed: ${oneLine(res.stderr)}`);
      }
    }
  }

  const rev = async (spec) => {
    const res = await runner('git', ['rev-parse', spec], { cwd: repo });
    return res.code === 0 ? oneLine(res.stdout) : null;
  };
  let problem = null;
  if ((await rev('HEAD')) !== manifest.commit) {
    problem = 'checkout is not the pinned commit';
  } else {
    for (const [p, id] of Object.entries(manifest.paths)) {
      if ((await rev(`HEAD:${p}`)) !== id) {
        problem = `tree ${p} does not match the pinned id`;
        break;
      }
    }
  }
  if (problem === null) {
    const status = await runner('git', ['status', '--porcelain'], { cwd: repo });
    // Checkouts cloned inside the main checkout show as untracked; they are not local changes.
    const nested = (manifest.checkouts ?? [])
      .filter((c) => typeof c.path === 'string' && c.path.startsWith('repo/'))
      .map((c) => c.path.slice('repo/'.length));
    const changes = status.stdout.split('\n').filter((line) => {
      const file = line.slice(3).replace(/\/$/, '');
      return line.trim() !== '' && !nested.some((n) => file === n || file.startsWith(`${n}/`));
    });
    if (status.code !== 0 || changes.length > 0) problem = 'checkout has local changes';
  }
  if (problem !== null) {
    discardRepo();
    throw new StepError('hash', problem);
  }
  return repo;
}

/** Clones each extra checkout at its commit under checkouts/<id>. Returns id -> folder. */
/** The folder of an extra checkout: its `path` inside the install folder, else checkouts/<id>. */
function checkoutFolder(inst, checkout) {
  return checkout.path
    ? path.join(inst, ...checkout.path.split('/'))
    : path.join(inst, 'checkouts', checkout.id);
}

/** A problem with a checkout `path` (absolute or escaping the install folder), else null. */
function checkoutPathProblem(p) {
  if (path.posix.isAbsolute(p) || path.win32.isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
    return `checkout path ${p} must be relative and stay inside the install folder`;
  }
  return null;
}

async function ensureCheckouts(inst, manifest, runner) {
  const dirs = {};
  for (const checkout of manifest.checkouts ?? []) {
    const dir = checkoutFolder(inst, checkout);
    const parent = path.dirname(dir);
    dirs[checkout.id] = dir;
    if ((await headOf(dir, runner)) === checkout.commit) continue;

    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(parent, { recursive: true });
    const steps = [
      ['clone', ['clone', '--filter=blob:none', '--no-checkout', checkout.repository, path.basename(dir)], parent],
      ['fetch', ['fetch', '--quiet', 'origin', checkout.commit], dir],
      ['checkout', ['checkout', '--quiet', checkout.commit], dir],
    ];
    for (const [label, args, cwd] of steps) {
      const res = await runner('git', args, { cwd });
      if (res.code !== 0) {
        fs.rmSync(dir, { recursive: true, force: true });
        throw new StepError('network', `git ${label} of ${checkout.id} failed: ${oneLine(res.stderr)}`);
      }
    }
    if ((await headOf(dir, runner)) !== checkout.commit) {
      fs.rmSync(dir, { recursive: true, force: true });
      throw new StepError('hash', `checkout ${checkout.id} is not the pinned commit`);
    }
  }
  return dirs;
}

function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return full;
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    }
  }
  return null;
}

async function ensureUv(inst, manifest, entry, platform, runner, download) {
  const exe = platform === 'win32' ? 'uv.exe' : 'uv';
  const uvDir = path.join(inst, 'uv');
  const uvBin = path.join(uvDir, exe);
  if (fs.existsSync(uvBin)) return uvBin;

  const downloadDir = path.join(inst, 'uv-download');
  fs.rmSync(downloadDir, { recursive: true, force: true });
  fs.mkdirSync(downloadDir, { recursive: true });
  const archive = path.join(downloadDir, entry.file);
  try {
    await download(manifest.uv.url.replace('{TARGET}', entry.file), archive);
  } catch (err) {
    throw new StepError('network', `download of uv failed: ${err.message}`);
  }
  const digest = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
  if (digest !== entry.sha256) {
    fs.rmSync(archive, { force: true });
    throw new StepError('hash', 'uv archive checksum does not match');
  }

  const extractDir = path.join(downloadDir, 'extract');
  fs.mkdirSync(extractDir, { recursive: true });
  const tar = await runner('tar', ['-xf', archive, '-C', extractDir], {});
  if (tar.code !== 0) throw new StepError('hash', 'uv archive could not be extracted');
  const found = findFile(extractDir, exe);
  if (found === null) throw new StepError('hash', `uv archive does not contain ${exe}`);

  fs.mkdirSync(uvDir, { recursive: true });
  fs.copyFileSync(found, uvBin);
  if (platform !== 'win32') fs.chmodSync(uvBin, 0o755);
  fs.rmSync(downloadDir, { recursive: true, force: true });
  return uvBin;
}

async function ensureVenv(inst, manifest, uvBin, platform, runner) {
  const python = venvPython(inst, platform);
  if (fs.existsSync(python)) return python;
  const res = await runner(
    uvBin,
    ['venv', '--python', manifest.python, '--seed', path.join(inst, 'venv')],
    { env: uvEnv(inst) },
  );
  if (res.code !== 0 || !fs.existsSync(python)) {
    throw new StepError('python', `could not create the Python ${manifest.python} environment: ${oneLine(res.stderr)}`);
  }
  return python;
}

/** Installs the manifest packages into the venv with uv. Resolves to the runner result. */
function installPackages(inst, manifest, uvBin, python, runner) {
  return runner(uvBin, ['pip', 'install', '--python', python, ...manifest.packages], { env: uvEnv(inst) });
}

/** Writes ready.json atomically: a temporary file, then a rename. */
function writeReady(inst, ready) {
  const file = path.join(inst, 'ready.json');
  fs.writeFileSync(`${file}.tmp`, `${JSON.stringify(ready, null, 2)}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

/** Installs torch first for this target, from its index_url unless the default index is wanted. */
async function ensureTorch(inst, manifest, uvBin, python, runner, target) {
  const entry = manifest.torch?.[target];
  if (!entry) return;
  const packages = manifest.torch_packages ?? ['torch'];
  const indexArgs = entry.index_url ? ['--index-url', entry.index_url] : [];
  const res = await runner(
    uvBin,
    ['pip', 'install', '--python', python, ...indexArgs, ...packages],
    { env: uvEnv(inst) },
  );
  if (res.code !== 0) throw new StepError('network', `torch install failed: ${oneLine(res.stderr)}`);
}

/** Installs each local package (the main checkout '.' or a checkouts id), in order. */
async function ensureLocalPackages(inst, manifest, uvBin, python, runner, repo, checkoutDirs) {
  for (const id of manifest.local_packages ?? []) {
    const dir = id === '.' ? repo : checkoutDirs[id];
    if (!dir) throw new StepError('failed', `local package ${id} is unknown`);
    const res = await runner(uvBin, ['pip', 'install', '--python', python, dir], { env: uvEnv(inst) });
    if (res.code !== 0) throw new StepError('failed', `local package ${id} failed: ${oneLine(res.stderr)}`);
  }
}

function weightFile(inst, weight) {
  return path.join(inst, 'weights', ...weight.repo.split('/'), weight.file);
}

async function sha256File(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

/** Downloads and verifies every weight. Resolves to the hashes of the weights without a pinned one. */
async function ensureWeights(inst, manifest, download) {
  const hashes = {};
  for (const weight of manifest.weights ?? []) {
    const file = weightFile(inst, weight);
    const key = `${weight.repo}/${weight.file}`;
    const present = fs.existsSync(file) && fs.statSync(file).size === weight.size;
    if (!present) {
      const url = `https://huggingface.co/${weight.repo}/resolve/${weight.revision}/${weight.file}`;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      try {
        await download(url, file);
      } catch (err) {
        fs.rmSync(file, { force: true });
        const reason = DISK_ERROR_CODES.has(err.code) ? 'disk' : 'network';
        throw new StepError(reason, `download of ${key} failed: ${oneLine(err.message)}`);
      }
      if (!fs.existsSync(file)) throw new StepError('network', `download of ${key} wrote no file`);
    }
    if (fs.statSync(file).size !== weight.size) {
      fs.rmSync(file, { force: true });
      throw new StepError('hash', `${key} has the wrong size`);
    }
    const digest = await sha256File(file);
    if (weight.sha256) {
      if (digest !== weight.sha256) {
        fs.rmSync(file, { force: true });
        throw new StepError('hash', `${key} checksum does not match`);
      }
    } else {
      hashes[key] = digest;
    }
  }
  return hashes;
}

/** Runs each post-install script with the venv python, in the main checkout or an extra one. */
async function runPostInstall(manifest, repo, python, runner, checkoutDirs) {
  const env = { ...process.env, ...(manifest.offline_env ?? {}) };
  for (const step of manifest.post_install ?? []) {
    const cwd = step.cwd === 'checkout' ? repo : checkoutDirs[step.cwd];
    if (!cwd) throw new StepError('failed', `post_install cwd ${step.cwd} is unknown`);
    const res = await runner(python, [path.join(repo, step.script)], { cwd, env });
    if (res.code !== 0) throw new StepError('failed', `post_install ${step.script} failed: ${oneLine(res.stderr)}`);
  }
}

/**
 * Installs the packages of a newer packages_revision into an existing installation and
 * rewrites its ready.json. Nothing else is touched. Never rejects.
 */
async function topUpPackages({ inst, manifest, existing, target, platform, runner, download }) {
  try {
    const uvBin = await ensureUv(inst, manifest, manifest.uv.targets[target], platform, runner, download);
    const pip = await installPackages(inst, manifest, uvBin, existing.python, runner);
    if (pip.code !== 0) throw new StepError('network', `package install failed: ${oneLine(pip.stderr)}`);
    const ready = { ...existing };
    if (manifest.packages_revision !== undefined) ready.packages_revision = manifest.packages_revision;
    else delete ready.packages_revision;
    writeReady(inst, ready);
    return { ok: true, ready };
  } catch (err) {
    if (err instanceof StepError) return failure(err.reason, err.message);
    return failure('disk', err.message);
  }
}

/**
 * Installs everything that is missing. Resolves to { ok: true, ready } or
 * { ok: false, reason, message }; never rejects.
 */
export async function ensureInstalled({
  dataDir,
  manifest,
  runner = defaultRunner,
  download = defaultDownload,
  platform = process.platform,
  arch = process.arch,
  now = () => new Date(),
  memoryGb = os.totalmem() / GIB,
}) {
  const root = path.resolve(dataDir);
  const existing = readReady(root, manifest);
  if (existing && packagesCurrent(existing, manifest)) return { ok: true, ready: existing };

  const target = `${platform}-${arch}`;
  if ((manifest.unsupported ?? []).includes(target)) {
    return failure('unsupported', `${manifest.id} does not run on ${target}`);
  }
  const minMemory = manifest.requirements?.min_memory_gb;
  if (typeof minMemory === 'number' && memoryGb < minMemory) {
    return failure('unsupported', `${manifest.id} needs ${minMemory} GB of memory`);
  }
  if (!Object.hasOwn(manifest.uv.targets, target)) {
    return failure('unsupported', `no uv build is pinned for ${target}`);
  }
  if (manifest.torch && !Object.hasOwn(manifest.torch, target)) {
    return failure('unsupported', `no torch build is pinned for ${target}`);
  }
  for (const checkout of manifest.checkouts ?? []) {
    const problem = checkout.path === undefined ? null : checkoutPathProblem(checkout.path);
    if (problem) return failure('failed', problem);
  }

  const inst = installDir(root, manifest);
  if (existing) {
    return topUpPackages({ inst, manifest, existing, target, platform, runner, download });
  }
  try {
    fs.mkdirSync(inst, { recursive: true });
  } catch (err) {
    if (err instanceof StepError) return failure(err.reason, err.message);
    return failure('disk', err.message);
  }

  try {
    const repo = await ensureCode(inst, manifest, runner);
    const checkoutDirs = await ensureCheckouts(inst, manifest, runner);
    const uvBin = await ensureUv(inst, manifest, manifest.uv.targets[target], platform, runner, download);
    const python = await ensureVenv(inst, manifest, uvBin, platform, runner);
    await ensureTorch(inst, manifest, uvBin, python, runner, target);

    const pip = await installPackages(inst, manifest, uvBin, python, runner);
    if (pip.code !== 0) throw new StepError('network', `package install failed: ${oneLine(pip.stderr)}`);
    await ensureLocalPackages(inst, manifest, uvBin, python, runner, repo, checkoutDirs);

    const hashes = await ensureWeights(inst, manifest, download);
    await runPostInstall(manifest, repo, python, runner, checkoutDirs);

    const readyPaths = manifest.ready_paths
      ?? (manifest.id === DEFAULT_MANIFEST ? LEGACY_READY_PATHS : {});
    const ready = { schema: SCHEMA, commit: manifest.commit, python };
    for (const [key, p] of Object.entries(readyPaths)) ready[key] = path.join(inst, ...p.split('/'));
    ready.installed = new Date(now()).toISOString();
    if (manifest.offline_env) ready.env = { ...manifest.offline_env };
    if (Object.keys(hashes).length > 0) ready.weights_sha256 = hashes;
    if (manifest.packages_revision !== undefined) ready.packages_revision = manifest.packages_revision;

    writeReady(inst, ready);
    return { ok: true, ready };
  } catch (err) {
    if (err instanceof StepError) return failure(err.reason, err.message);
    return failure('disk', err.message);
  }
}
