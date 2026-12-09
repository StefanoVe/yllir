// Tests for the miniature route setup: readiness, unsupported targets, network, token handling.
// Every test uses fakes and temporary folders: no network, no Python, no real plugin data.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setupRoute } from './miniature-setup.mjs';
import { installDir, venvPython } from '../../../../scripts/lib/third-party/install.mjs';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-setup.mjs');
const COMMIT = '1111111111111111111111111111111111111111';
const SECRET = 'hf_TESTSECRET123';

const PROVIDER_TRELLIS = `id: trellis
name: "test route"
manifest: trellis-test
platforms: [darwin-arm64]
order: 1
min_memory_gb: 24
input: rgba-png
output: mesh
licence: "test"
disk_mb: 15000
`;

const PROVIDER_STUB = `id: stub
name: "test stub"
platforms: [darwin-arm64, linux-x64]
input: rgba-png
output: mesh
licence: "test"
disk_mb: 0
`;

function makeFixture(manifestPatch = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-setup-'));
  const pluginRoot = path.join(base, 'plugin');
  const skillDir = path.join(base, 'skill');
  const root = path.join(base, 'campaign');
  const dataDir = path.join(base, 'data');
  fs.mkdirSync(path.join(pluginRoot, 'modules', 'third-party'), { recursive: true });
  fs.mkdirSync(root, { recursive: true });
  for (const [id, text] of Object.entries({ trellis: PROVIDER_TRELLIS, stub: PROVIDER_STUB })) {
    fs.mkdirSync(path.join(skillDir, 'providers', id), { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'providers', id, 'provider.yaml'), text);
  }
  const manifest = {
    id: 'trellis-test',
    repository: 'https://example.invalid/repo.git',
    commit: COMMIT,
    paths: { 'generate.py': 'a'.repeat(40) },
    python: '3.12',
    packages: [],
    uv: { version: '0.13.6', url: 'https://example.invalid/uv-{TARGET}', targets: { 'darwin-arm64': { file: 'uv.tar.gz', sha256: 'x' } } },
    weights: [],
    ...manifestPatch,
  };
  fs.writeFileSync(path.join(pluginRoot, 'modules', 'third-party', 'trellis-test.json'), JSON.stringify(manifest));
  return {
    manifest,
    pluginRoot,
    skillDir,
    root,
    dataDir,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

/** Creates the uv binary and the venv Python of the install folder, so the install skips them. */
function prepareInstall(dataDir, manifest, { ready = false } = {}) {
  const inst = installDir(dataDir, manifest);
  const python = venvPython(inst, 'darwin');
  fs.mkdirSync(path.join(inst, 'uv'), { recursive: true });
  fs.writeFileSync(path.join(inst, 'uv', 'uv'), '');
  fs.mkdirSync(path.dirname(python), { recursive: true });
  fs.writeFileSync(python, '');
  if (ready) {
    fs.writeFileSync(path.join(inst, 'ready.json'), JSON.stringify({
      schema: 'yllir.third-party.ready.v1',
      commit: manifest.commit,
      python,
    }));
  }
  return inst;
}

function recordingRunner(code = 1, stderr = 'refused in test') {
  const calls = [];
  const runner = async (cmd, args) => {
    calls.push([cmd, args]);
    return { code, stdout: '', stderr };
  };
  return { runner, calls };
}

const noDownload = async () => {
  throw new Error('no download expected in this test');
};

test('check-only on an empty folder reports not-installed with disk_mb and runs nothing', async () => {
  const fx = makeFixture();
  try {
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir, checkOnly: true,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'not-installed');
    assert.equal(result.disk_mb, 15000);
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('an unsupported target is refused before any install step', async () => {
  const fx = makeFixture();
  try {
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'linux', arch: 'x64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'unsupported');
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('too little memory is refused before any install step', async () => {
  const fx = makeFixture();
  try {
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 16, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'unsupported');
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('a failing git clone gives reason network', async () => {
  const fx = makeFixture();
  try {
    const { runner, calls } = recordingRunner(1, 'fatal: could not resolve host');
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'network');
    assert.ok(calls.some(([cmd, args]) => cmd === 'git' && args[0] === 'clone'));
  } finally {
    fx.cleanup();
  }
});

test('a weight that needs a token, with no key anywhere, gives needs-token before any download', async () => {
  const fx = makeFixture({
    weights: [{ repo: 'org/model', file: 'model.bin', revision: 'rev1', size: 4, token: 'huggingface' }],
  });
  try {
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'needs-token');
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('a refused token (HTTP 403 from the weight download) gives token-refused, and the token never leaves the result', async () => {
  const weights = [{ repo: 'org/model', file: 'model.bin', revision: 'rev1', size: 4, token: 'huggingface' }];
  const fx = makeFixture({ weights });
  try {
    const inst = prepareInstall(fx.dataDir, fx.manifest);
    assert.ok(inst);
    const seenHeaders = [];
    const download = async (url, dest, opts) => {
      seenHeaders.push(opts?.headers ?? {});
      const err = new Error('HTTP 403');
      err.status = 403;
      throw err;
    };
    const runner = async (cmd, args, { cwd } = {}) => {
      if (cmd === 'git' && args[0] === 'clone') {
        fs.mkdirSync(path.join(cwd, 'repo', '.git'), { recursive: true });
      }
      if (cmd === 'git' && args[0] === 'rev-parse') {
        const spec = args[1];
        const out = spec === 'HEAD' ? COMMIT : fx.manifest.paths[spec.slice('HEAD:'.length)];
        return { code: 0, stdout: `${out}\n`, stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    };
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download, env: { HF_TOKEN: SECRET },
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'token-refused');
    assert.equal(seenHeaders[0].Authorization, `Bearer ${SECRET}`);
    assert.equal(JSON.stringify(result).includes(SECRET), false);
  } finally {
    fx.cleanup();
  }
});

test('an installed route reports ok without running anything', async () => {
  const fx = makeFixture();
  try {
    prepareInstall(fx.dataDir, fx.manifest, { ready: true });
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'trellis', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'ok');
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('the stub route is not installable and reports unsupported', async () => {
  const fx = makeFixture();
  try {
    const { runner, calls } = recordingRunner();
    const result = await setupRoute({
      root: fx.root, route: 'stub', dataDir: fx.dataDir,
      skillDir: fx.skillDir, pluginRoot: fx.pluginRoot,
      platform: 'darwin', arch: 'arm64', memoryGb: 32, runner, download: noDownload, env: {},
    });
    assert.equal(result.result, 'unavailable');
    assert.equal(result.reason, 'unsupported');
    assert.equal(calls.length, 0);
  } finally {
    fx.cleanup();
  }
});

test('the command line with no arguments is a usage error with exit 2', () => {
  const result = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stdout, /^exit: 2$/m);
});
