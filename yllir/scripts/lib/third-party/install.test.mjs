import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  defaultDataDir,
  defaultDownload,
  ensureInstalled,
  installDir,
  loadManifest,
  packagesCurrent,
  readReady,
  resolveDataDir,
  venvPython,
} from './install.mjs';

const FAKE_ARCHIVE = Buffer.from('fake uv archive');
const FAKE_SHA = crypto.createHash('sha256').update(FAKE_ARCHIVE).digest('hex');
const WEIGHT = Buffer.from('weights-bytes-123');
const WEIGHT_SHA = crypto.createHash('sha256').update(WEIGHT).digest('hex');

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-maps-install-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

/** The real manifest, with the darwin-arm64 checksum replaced by the fake archive's. */
function fakeManifest() {
  const manifest = loadManifest();
  manifest.uv.targets['darwin-arm64'] = { ...manifest.uv.targets['darwin-arm64'], sha256: FAKE_SHA };
  return manifest;
}

/**
 * A fake runner and download. `log` records every step in order; `readyDuringPip`
 * tells whether ready.json already existed when the packages were installed.
 */
function makeFake(manifest, options = {}) {
  const log = [];
  let readyDuringPip = null;
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  const fail = (code, stderr = 'failed') => ({ code, stdout: '', stderr });

  const runner = async (cmd, args, opts = {}) => {
    const name = path.basename(cmd);
    if (name === 'git') {
      const sub = args[0];
      log.push(`git:${sub}`);
      if (sub === 'clone') {
        if (options.failClone) return fail(128, 'fatal: repository not found');
        const target = args[args.length - 1];
        fs.mkdirSync(path.join(opts.cwd, target, '.git'), { recursive: true });
        return ok();
      }
      if (sub === 'sparse-checkout' || sub === 'checkout' || sub === 'fetch') return ok();
      if (sub === 'rev-parse') {
        const spec = args[1];
        if (spec === 'HEAD') return ok(`${manifest.commit}\n`);
        const p = spec.slice('HEAD:'.length);
        const id = options.treeIds?.[p] ?? manifest.paths[p] ?? '';
        return ok(`${id}\n`);
      }
      if (sub === 'status') return ok(options.status ?? (options.dirty ? ' M file\n' : ''));
      return fail(1);
    }
    if (name === 'tar') {
      log.push('tar');
      const dest = args[args.indexOf('-C') + 1];
      const folder = path.join(dest, 'uv-aarch64-apple-darwin');
      fs.mkdirSync(folder, { recursive: true });
      fs.writeFileSync(path.join(folder, 'uv'), 'fake uv binary');
      return ok();
    }
    if (name === 'uv') {
      const inst = path.dirname(opts.env.UV_CACHE_DIR);
      if (args[0] === 'venv') {
        log.push('uv:venv');
        if (options.failVenv) return fail(1, 'no python');
        const venvDir = args[args.length - 1];
        fs.mkdirSync(path.join(venvDir, 'bin'), { recursive: true });
        fs.writeFileSync(path.join(venvDir, 'bin', 'python'), 'fake python');
        return ok();
      }
      if (args[0] === 'pip') {
        log.push('uv:pip');
        readyDuringPip = fs.existsSync(path.join(inst, 'ready.json'));
        if (options.failPip) return fail(1, 'network unreachable');
        return ok();
      }
    }
    log.push(`unexpected:${name}`);
    return fail(1);
  };

  const download = async (url, dest) => {
    log.push('download');
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, options.archive ?? FAKE_ARCHIVE);
  };

  return { runner, download, log, readyDuringPip: () => readyDuringPip };
}

/** Wraps a runner so every call is recorded as { cmd, args, cwd }. */
function recording(runner) {
  const calls = [];
  const wrapped = async (cmd, args, opts = {}) => {
    calls.push({ cmd: path.basename(cmd), args: [...args], cwd: opts.cwd });
    return runner(cmd, args, opts);
  };
  return { runner: wrapped, calls };
}

/**
 * A download that records the weight calls and writes `body` for them; any other URL
 * (the uv archive) gets the fake archive, so only the weight steps see the weights.
 */
function fakeDownload(calls, body = WEIGHT) {
  return async (url, dest, opts = {}) => {
    const isWeight = url.startsWith('https://huggingface.co/');
    if (isWeight) calls.push({ url, dest, headers: opts.headers ?? {} });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, isWeight ? body : FAKE_ARCHIVE);
  };
}

const DARWIN = { platform: 'darwin', arch: 'arm64' };

test('resolveDataDir and defaultDataDir follow the install contract', () => {
  const tmp = path.resolve(os.tmpdir(), 'given-folder');
  assert.equal(resolveDataDir(tmp), tmp);

  const home = '/home/user';
  const darwinDefault = path.posix.join(home, 'Library', 'Application Support', 'yllir');
  assert.equal(resolveDataDir('', { platform: 'darwin', env: {}, home }), path.resolve(darwinDefault));
  assert.equal(resolveDataDir('${CLAUDE_PLUGIN_DATA}', { platform: 'darwin', env: {}, home }), path.resolve(darwinDefault));

  assert.equal(
    defaultDataDir({ platform: 'darwin', env: {}, home }),
    darwinDefault,
  );
  assert.equal(
    defaultDataDir({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, home }),
    path.win32.join('C:\\Users\\u\\AppData\\Local', 'yllir'),
  );
  assert.equal(
    defaultDataDir({ platform: 'linux', env: { XDG_DATA_HOME: '/data/xdg' }, home }),
    path.posix.join('/data/xdg', 'yllir'),
  );
  assert.equal(
    defaultDataDir({ platform: 'linux', env: {}, home }),
    path.posix.join(home, '.local', 'share', 'yllir'),
  );
});

test('happy path installs every part and writes ready.json last', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest);
  const result = await ensureInstalled({
    dataDir: tmp,
    manifest,
    runner: fake.runner,
    download: fake.download,
    platform: 'darwin',
    arch: 'arm64',
    now: () => new Date('2026-11-11T10:00:00.000Z'),
  });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  const ready = JSON.parse(fs.readFileSync(path.join(inst, 'ready.json'), 'utf8'));
  assert.deepEqual(ready, {
    schema: 'yllir.third-party.ready.v1',
    commit: manifest.commit,
    python: path.join(inst, 'venv', 'bin', 'python'),
    generate2dmap: path.join(inst, 'repo', 'skills', 'generate2dmap'),
    generate2dmedia: path.join(inst, 'repo', 'skills', 'generate2dmedia'),
    installed: '2026-11-11T10:00:00.000Z',
  });
  assert.equal(fake.readyDuringPip(), false);
  assert.deepEqual(fake.log.slice(0, 3), ['git:clone', 'git:sparse-checkout', 'git:checkout']);
  assert.deepEqual(fake.log.slice(-4), ['download', 'tar', 'uv:venv', 'uv:pip']);
  assert.ok(fs.existsSync(path.join(inst, 'uv', 'uv')));
});

test('a second call returns ok without running any command', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const first = makeFake(manifest);
  await ensureInstalled({ dataDir: tmp, manifest, runner: first.runner, download: first.download, platform: 'darwin', arch: 'arm64' });

  const second = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: second.runner, download: second.download, platform: 'darwin', arch: 'arm64' });
  assert.equal(result.ok, true);
  assert.deepEqual(second.log, []);
  assert.ok(readReady(tmp, manifest));
});

test('a wrong tree id fails with hash and removes the checkout', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest, { treeIds: { 'skills/generate2dmap': 'f'.repeat(40) } });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, platform: 'darwin', arch: 'arm64' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hash');
  const inst = installDir(tmp, manifest);
  assert.equal(fs.existsSync(path.join(inst, 'repo')), false);
  assert.equal(fs.existsSync(path.join(inst, 'ready.json')), false);
});

test('a wrong uv checksum fails with hash and leaves no uv binary', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest, { archive: Buffer.from('tampered archive') });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, platform: 'darwin', arch: 'arm64' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hash');
  assert.equal(fs.existsSync(path.join(installDir(tmp, manifest), 'uv', 'uv')), false);
});

test('a failing git clone fails with network', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest, { failClone: true });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, platform: 'darwin', arch: 'arm64' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'network');
});

test('a failing uv venv fails with python', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest, { failVenv: true });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, platform: 'darwin', arch: 'arm64' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'python');
  assert.equal(fs.existsSync(path.join(installDir(tmp, manifest), 'ready.json')), false);
});

test('an unknown platform fails with unsupported before any command runs', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const fake = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, platform: 'sunos', arch: 'x64' });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.deepEqual(fake.log, []);
});

test('a target listed in unsupported fails with unsupported before any command runs', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.unsupported = ['darwin-arm64'];
  const fake = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.deepEqual(fake.log, []);
});

test('memory below requirements.min_memory_gb fails with unsupported before any command runs', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.requirements = { min_memory_gb: 16 };
  const fake = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, memoryGb: 8, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.deepEqual(fake.log, []);
});

test('torch is installed from the given index_url before the other packages', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.torch = { 'darwin-arm64': { index_url: 'https://example.invalid/whl/cpu' } };
  const fake = makeFake(manifest);
  const rec = recording(fake.runner);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
  const python = venvPython(installDir(tmp, manifest));
  const pips = rec.calls.filter((c) => c.cmd === 'uv' && c.args[0] === 'pip');
  assert.equal(pips.length, 2);
  assert.deepEqual(pips[0].args, [
    'pip', 'install', '--python', python,
    '--index-url', 'https://example.invalid/whl/cpu', 'torch',
  ]);
  assert.deepEqual(pips[1].args, ['pip', 'install', '--python', python, ...manifest.packages]);
});

test('torch without an entry for the target fails with unsupported before any command runs', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.torch = { 'linux-x64': { index_url: 'https://example.invalid/whl/cpu' } };
  const fake = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.deepEqual(fake.log, []);
});

/** A runner wrapper that answers `git rev-parse HEAD` for the checkout folder `dirName` with `commit`. */
function headOverride(runner, dirName, commit) {
  return async (cmd, args, opts = {}) => {
    if (path.basename(cmd) === 'git' && args[0] === 'rev-parse' && opts.cwd && path.basename(opts.cwd) === dirName) {
      return { code: 0, stdout: `${commit}\n`, stderr: '' };
    }
    return runner(cmd, args, opts);
  };
}

test('local_packages install the main checkout and checkouts by absolute path, in order, after packages', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const trellisCommit = 'd'.repeat(40);
  manifest.checkouts = [{ id: 'trellis2', repository: 'https://example.invalid/trellis2.git', commit: trellisCommit }];
  manifest.local_packages = ['.', 'trellis2'];
  const fake = makeFake(manifest);
  const rec = recording(headOverride(fake.runner, 'trellis2', trellisCommit));
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  const python = venvPython(inst);
  const packagesIdx = rec.calls.findIndex((c) => c.cmd === 'uv' && c.args.includes(manifest.packages[0]));
  const repoIdx = rec.calls.findIndex((c) => c.cmd === 'uv' && c.args.at(-1) === path.join(inst, 'repo'));
  const trellisIdx = rec.calls.findIndex((c) => c.cmd === 'uv' && c.args.at(-1) === path.join(inst, 'checkouts', 'trellis2'));
  assert.ok(packagesIdx >= 0 && repoIdx > packagesIdx && trellisIdx > repoIdx);
  assert.deepEqual(rec.calls[repoIdx].args, ['pip', 'install', '--python', python, path.join(inst, 'repo')]);
  assert.deepEqual(rec.calls[trellisIdx].args, ['pip', 'install', '--python', python, path.join(inst, 'checkouts', 'trellis2')]);
});

test('a failing local package install fails with failed', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.local_packages = ['.'];
  const fake = makeFake(manifest);
  const runner = async (cmd, args, opts) => {
    if (path.basename(cmd) === 'uv' && args.at(-1) === path.join(installDir(tmp, manifest), 'repo')) {
      return { code: 1, stdout: '', stderr: 'build failed' };
    }
    return fake.runner(cmd, args, opts);
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed');
});

test('ready_paths are resolved relative to the install folder', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const trellisCommit = 'e'.repeat(40);
  manifest.checkouts = [{ id: 'trellis2', repository: 'https://example.invalid/trellis2.git', commit: trellisCommit }];
  manifest.ready_paths = { code: 'repo', trellis2: 'checkouts/trellis2' };
  const fake = makeFake(manifest);
  const result = await ensureInstalled({
    dataDir: tmp,
    manifest,
    runner: headOverride(fake.runner, 'trellis2', trellisCommit),
    download: fake.download,
    ...DARWIN,
  });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  const ready = JSON.parse(fs.readFileSync(path.join(inst, 'ready.json'), 'utf8'));
  assert.equal(ready.code, path.join(inst, 'repo'));
  assert.equal(ready.trellis2, path.join(inst, 'checkouts', 'trellis2'));
  assert.equal('generate2dmap' in ready, false);
});

test('torch with default true installs without an index_url', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.torch = { 'darwin-arm64': { default: true } };
  manifest.torch_packages = ['torch', 'torchvision'];
  const fake = makeFake(manifest);
  const rec = recording(fake.runner);
  await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  const python = venvPython(installDir(tmp, manifest));
  const first = rec.calls.find((c) => c.cmd === 'uv' && c.args[0] === 'pip');
  assert.deepEqual(first.args, ['pip', 'install', '--python', python, 'torch', 'torchvision']);
});

test('extra checkouts are cloned at the given commit and skipped when already right', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const extraCommit = 'c'.repeat(40);
  manifest.checkouts = [{ id: 'extra', repository: 'https://example.invalid/extra.git', commit: extraCommit }];
  const fake = makeFake(manifest);
  const rec = recording(fake.runner);
  const runner = async (cmd, args, opts = {}) => {
    if (path.basename(cmd) === 'git' && args[0] === 'rev-parse' && opts.cwd && path.basename(opts.cwd) === 'extra') {
      return { code: 0, stdout: `${extraCommit}\n`, stderr: '' };
    }
    return rec.runner(cmd, args, opts);
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner, download: fake.download, ...DARWIN });
  assert.equal(result.ok, true);

  const inst = installDir(tmp, manifest);
  const checkouts = path.join(inst, 'checkouts');
  const clone = rec.calls.find((c) => c.cmd === 'git' && c.args[0] === 'clone' && c.args.includes('extra'));
  assert.ok(clone);
  assert.ok(clone.args.includes('--no-checkout'));
  assert.ok(clone.args.includes('https://example.invalid/extra.git'));
  assert.equal(clone.cwd, checkouts);
  const fetch = rec.calls.find((c) => c.cmd === 'git' && c.args[0] === 'fetch' && c.args.includes(extraCommit));
  assert.ok(fetch);
  assert.equal(fetch.cwd, path.join(checkouts, 'extra'));
  const checkout = rec.calls.find((c) => c.cmd === 'git' && c.args[0] === 'checkout' && c.args.includes(extraCommit));
  assert.ok(checkout);
  assert.equal(checkout.cwd, path.join(checkouts, 'extra'));

  // A second install (ready.json removed) keeps the right checkout without cloning again.
  fs.rmSync(path.join(inst, 'ready.json'));
  const rec2 = recording(fake.runner);
  const runner2 = async (cmd, args, opts = {}) => {
    if (path.basename(cmd) === 'git' && args[0] === 'rev-parse' && opts.cwd && path.basename(opts.cwd) === 'extra') {
      return { code: 0, stdout: `${extraCommit}\n`, stderr: '' };
    }
    return rec2.runner(cmd, args, opts);
  };
  const again = await ensureInstalled({ dataDir: tmp, manifest, runner: runner2, download: fake.download, ...DARWIN });
  assert.equal(again.ok, true);
  assert.equal(rec2.calls.some((c) => c.cmd === 'git' && c.args[0] === 'clone' && c.args.includes('extra')), false);
});

test('a weight is downloaded to weights/<repo>/<file> with a size check and its hash recorded', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.weights = [{ repo: 'org/model', revision: 'rev1', file: 'model.bin', size: WEIGHT.length }];
  const fake = makeFake(manifest);
  const calls = [];
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fakeDownload(calls), ...DARWIN });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://huggingface.co/org/model/resolve/rev1/model.bin');
  assert.equal(calls[0].dest, path.join(inst, 'weights', 'org', 'model', 'model.bin'));
  assert.deepEqual(calls[0].headers, {});
  const ready = JSON.parse(fs.readFileSync(path.join(inst, 'ready.json'), 'utf8'));
  assert.deepEqual(ready.weights_sha256, { 'org/model/model.bin': WEIGHT_SHA });
});

test('a weight whose sha256 does not match fails with hash and the file is removed', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.weights = [{ repo: 'org/model', revision: 'rev1', file: 'model.bin', size: WEIGHT.length, sha256: 'a'.repeat(64) }];
  const fake = makeFake(manifest);
  const calls = [];
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fakeDownload(calls), ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hash');
  assert.equal(fs.existsSync(path.join(installDir(tmp, manifest), 'weights', 'org', 'model', 'model.bin')), false);
  assert.equal(fs.existsSync(path.join(installDir(tmp, manifest), 'ready.json')), false);
});

test('post_install runs the script with the venv python in the checkout', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.post_install = [{ script: 'skills/tool/setup.py', cwd: 'checkout' }];
  const fake = makeFake(manifest);
  const rec = recording(async (cmd, args, opts) => (
    path.basename(cmd) === 'python' ? { code: 0, stdout: '', stderr: '' } : fake.runner(cmd, args, opts)
  ));
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  const run = rec.calls.find((c) => c.cmd === 'python');
  assert.ok(run);
  assert.deepEqual(run.args, [path.join(inst, 'repo', 'skills/tool/setup.py')]);
  assert.equal(run.cwd, path.join(inst, 'repo'));
});

test('a post_install script that exits non-zero fails with failed', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.post_install = [{ script: 'skills/tool/setup.py', cwd: 'checkout' }];
  const fake = makeFake(manifest);
  const runner = async (cmd, args, opts) => {
    if (path.basename(cmd) === 'python') return { code: 2, stdout: '', stderr: 'boom' };
    return fake.runner(cmd, args, opts);
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed');
});

test('loadManifest defaults to agent-sprite-forge and reads a named manifest', () => {
  assert.deepEqual(loadManifest(), loadManifest('agent-sprite-forge'));
  assert.equal(loadManifest().id, 'agent-sprite-forge');
});

test('the real manifest pins every target and the packages', () => {
  const manifest = loadManifest();
  assert.equal(manifest.commit, '72fa5ad92d79b811acff464da32c8f3b1caa010f');
  assert.equal(manifest.python, '3.12');
  assert.deepEqual(manifest.packages, ['numpy==2.5.4', 'pillow==13.0.0', 'scipy==1.18.1']);
  assert.deepEqual(manifest.paths, {
    'skills/generate2dmap': '2dfd3ff3b9d5c17484a07eb2f3a535fa385ceaf3',
    'skills/generate2dmedia': '1af252ea217c164ddafccb78d40ee45960e81c39',
    LICENSE: '5c7720b24e8d24177847e32f8fa498328167f6ba',
  });
  assert.deepEqual(Object.keys(manifest.uv.targets).sort(), [
    'darwin-arm64',
    'darwin-x64',
    'linux-arm64',
    'linux-x64',
    'win32-arm64',
    'win32-x64',
  ]);
  assert.equal(manifest.uv.targets['darwin-arm64'].file, 'aarch64-apple-darwin.tar.gz');
  assert.equal(manifest.uv.targets['darwin-arm64'].sha256, '60fbd5c8a1ed681845eea28d9d622fcde03c51e91a43465b64a1e17db1ed3472');
  assert.equal(manifest.uv.targets['win32-x64'].file, 'x86_64-pc-windows-msvc.zip');
});

test('a checkout with path is cloned in that folder under the main checkout and its id maps to it', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const commit = 'f'.repeat(40);
  manifest.checkouts = [{ id: 'trellis', repository: 'https://example.invalid/trellis.git', commit, path: 'repo/TRELLIS.2' }];
  manifest.local_packages = ['trellis'];
  const fake = makeFake(manifest);
  const rec = recording(headOverride(fake.runner, 'TRELLIS.2', commit));
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
  const inst = installDir(tmp, manifest);
  const mainClone = rec.calls.findIndex((c) => c.cmd === 'git' && c.args[0] === 'clone' && c.args.includes('--sparse'));
  const clone = rec.calls.find((c) => c.cmd === 'git' && c.args[0] === 'clone' && c.args.includes('TRELLIS.2'));
  assert.ok(clone);
  assert.equal(clone.cwd, path.join(inst, 'repo'));
  assert.ok(rec.calls.indexOf(clone) > mainClone);
  assert.equal(rec.calls.some((c) => c.cwd && c.cwd.startsWith(path.join(inst, 'checkouts'))), false);
  const pip = rec.calls.find((c) => c.cmd === 'uv' && c.args.at(-1) === path.join(inst, 'repo', 'TRELLIS.2'));
  assert.ok(pip);
});

test('a checkout without path is cloned to checkouts/<id>', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const commit = 'a'.repeat(40);
  manifest.checkouts = [{ id: 'extra', repository: 'https://example.invalid/extra.git', commit }];
  const fake = makeFake(manifest);
  const rec = recording(headOverride(fake.runner, 'extra', commit));
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
  const clone = rec.calls.find((c) => c.cmd === 'git' && c.args[0] === 'clone' && c.args.includes('extra'));
  assert.equal(clone.cwd, path.join(installDir(tmp, manifest), 'checkouts'));
});

test('a checkout path that is absolute or escapes the install folder fails with failed before any step', async (t) => {
  const tmp = setup(t);
  for (const bad of ['../x', '/abs/x', 'repo/../../x']) {
    const manifest = fakeManifest();
    manifest.checkouts = [{ id: 'x', repository: 'https://example.invalid/x.git', commit: 'b'.repeat(40), path: bad }];
    const fake = makeFake(manifest);
    const rec = recording(fake.runner);
    const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download: fake.download, ...DARWIN });

    assert.equal(result.ok, false, bad);
    assert.equal(result.reason, 'failed', bad);
    assert.deepEqual(rec.calls, [], bad);
  }
});

test('a nested checkout shown as untracked in the main checkout is not a local change', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  const commit = 'c'.repeat(40);
  manifest.checkouts = [{ id: 'trellis', repository: 'https://example.invalid/trellis.git', commit, path: 'repo/TRELLIS.2' }];
  const fake = makeFake(manifest, { status: '?? TRELLIS.2/\n' });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: headOverride(fake.runner, 'TRELLIS.2', commit), download: fake.download, ...DARWIN });

  assert.equal(result.ok, true);
});

/** A local HTTP server for one test; resolves to the URL of its /file path. */
async function serveOnce(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}/file`;
}

test('defaultDownload streams several chunks to the exact bytes and leaves no .part file', async (t) => {
  const tmp = setup(t);
  const chunks = [Buffer.alloc(300000, 1), Buffer.alloc(300000, 2), Buffer.from('end')];
  const url = await serveOnce(t, (req, res) => {
    res.writeHead(200);
    for (const chunk of chunks) res.write(chunk);
    res.end();
  });
  const dest = path.join(tmp, 'sub', 'file.bin');
  await defaultDownload(url, dest);

  assert.ok(fs.readFileSync(dest).equals(Buffer.concat(chunks)));
  assert.equal(fs.existsSync(`${dest}.part`), false);
});

test('defaultDownload whose connection breaks half way rejects and leaves neither file', async (t) => {
  const tmp = setup(t);
  const url = await serveOnce(t, (req, res) => {
    res.writeHead(200, { 'Content-Length': 1000 });
    res.write(Buffer.alloc(400));
    setTimeout(() => res.socket.destroy(), 50);
  });
  const dest = path.join(tmp, 'file.bin');
  await assert.rejects(defaultDownload(url, dest));

  assert.equal(fs.existsSync(dest), false);
  assert.equal(fs.existsSync(`${dest}.part`), false);
});

test('defaultDownload of a 404 rejects with status 404', async (t) => {
  const tmp = setup(t);
  const url = await serveOnce(t, (req, res) => {
    res.writeHead(404);
    res.end('missing');
  });
  await assert.rejects(defaultDownload(url, path.join(tmp, 'file.bin')), (err) => err.status === 404);
});

test('defaultDownload does not buffer the body: a response whose arrayBuffer throws still downloads', async (t) => {
  const tmp = setup(t);
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4]));
        controller.close();
      },
    }),
    arrayBuffer: async () => {
      throw new Error('the body must not be buffered');
    },
  });
  const dest = path.join(tmp, 'out.bin');
  await defaultDownload('https://example.invalid/out.bin', dest);

  assert.deepEqual([...fs.readFileSync(dest)], [1, 2, 3, 4]);
});

test('a weight download that fails with ENOSPC fails with disk, not network', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.weights = [{ repo: 'org/model', revision: 'rev1', file: 'model.bin', size: WEIGHT.length }];
  const fake = makeFake(manifest);
  const download = async (url, dest) => {
    if (!url.startsWith('https://huggingface.co/')) return fake.download(url, dest);
    const err = new Error('no space left on device');
    err.code = 'ENOSPC';
    throw err;
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'disk');
});

test('a weight download that fails without a disk code stays network', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.weights = [{ repo: 'org/model', revision: 'rev1', file: 'model.bin', size: WEIGHT.length }];
  const fake = makeFake(manifest);
  const download = async (url, dest) => {
    if (!url.startsWith('https://huggingface.co/')) return fake.download(url, dest);
    throw new Error('socket hang up');
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'network');
});

test('packagesCurrent compares packages_revision, an absent field counting as 1', () => {
  assert.equal(packagesCurrent({}, {}), true);
  assert.equal(packagesCurrent({ packages_revision: 1 }, {}), true);
  assert.equal(packagesCurrent({}, { packages_revision: 2 }), false);
  assert.equal(packagesCurrent({ packages_revision: 2 }, { packages_revision: 2 }), true);
  assert.equal(packagesCurrent({ packages_revision: 1 }, { packages_revision: 2 }), false);
});

/** A fresh install of `manifest` in `tmp`, so that the next call finds a ready installation. */
async function installFresh(tmp, manifest) {
  const fake = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, ...DARWIN });
  assert.equal(result.ok, true);
}

test('a packages_revision raise runs exactly one uv pip command and keeps the other ready.json fields', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  await installFresh(tmp, manifest);
  const inst = installDir(tmp, manifest);
  const before = JSON.parse(fs.readFileSync(path.join(inst, 'ready.json'), 'utf8'));

  manifest.packages_revision = 2;
  const fake = makeFake(manifest);
  const rec = recording(fake.runner);
  let downloads = 0;
  const download = async (url, dest) => {
    downloads += 1;
    return fake.download(url, dest);
  };
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: rec.runner, download, ...DARWIN });

  assert.equal(result.ok, true);
  assert.equal(rec.calls.length, 1);
  assert.equal(rec.calls[0].cmd, 'uv');
  assert.deepEqual(rec.calls[0].args, ['pip', 'install', '--python', before.python, ...manifest.packages]);
  assert.equal(downloads, 0);
  const after = JSON.parse(fs.readFileSync(path.join(inst, 'ready.json'), 'utf8'));
  assert.equal(after.packages_revision, 2);
  assert.deepEqual({ ...after, packages_revision: undefined }, { ...before, packages_revision: undefined });
  assert.equal(fs.existsSync(path.join(inst, 'ready.json.tmp')), false);
});

test('a second call after a packages_revision raise runs nothing', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  await installFresh(tmp, manifest);
  manifest.packages_revision = 2;

  const first = makeFake(manifest);
  await ensureInstalled({ dataDir: tmp, manifest, runner: first.runner, download: first.download, ...DARWIN });

  const second = makeFake(manifest);
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: second.runner, download: second.download, ...DARWIN });
  assert.equal(result.ok, true);
  assert.deepEqual(second.log, []);
});

test('a failing packages_revision top-up fails with network and leaves ready.json unchanged', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  await installFresh(tmp, manifest);
  const file = path.join(installDir(tmp, manifest), 'ready.json');
  const before = fs.readFileSync(file, 'utf8');

  manifest.packages_revision = 2;
  const fake = makeFake(manifest, { failPip: true });
  const result = await ensureInstalled({ dataDir: tmp, manifest, runner: fake.runner, download: fake.download, ...DARWIN });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'network');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.ok(readReady(tmp, { ...manifest, packages_revision: undefined }));
});

test('a manifest without packages_revision writes no packages_revision into ready.json', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  await installFresh(tmp, manifest);
  const ready = JSON.parse(fs.readFileSync(path.join(installDir(tmp, manifest), 'ready.json'), 'utf8'));
  assert.equal('packages_revision' in ready, false);
});

test('a fresh install of a manifest with packages_revision records it in ready.json', async (t) => {
  const tmp = setup(t);
  const manifest = fakeManifest();
  manifest.packages_revision = 2;
  await installFresh(tmp, manifest);
  const ready = JSON.parse(fs.readFileSync(path.join(installDir(tmp, manifest), 'ready.json'), 'utf8'));
  assert.equal(ready.packages_revision, 2);
});
