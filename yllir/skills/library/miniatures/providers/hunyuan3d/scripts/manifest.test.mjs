// Checks the hunyuan3d-mlx manifest and the hunyuan3d provider file against the
// install contract (yllir/scripts/lib/third-party/install.mjs). Offline: nothing is fetched.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseYamlLite } from '../../../../../../scripts/lib/yaml-lite.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestFile = path.resolve(here, '../../../../../../modules/third-party/hunyuan3d-mlx.json');
const providerFile = path.resolve(here, '../provider.yaml');
const generateFile = path.resolve(here, 'generate.py');

const HEX40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const PINNED = /^[A-Za-z0-9][A-Za-z0-9._-]*==[0-9][A-Za-z0-9.+!_-]*$/;
const TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64'];
const BIG_FILE = 'hunyuan3d-dit-v2-0/model.fp16.safetensors';

const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const { data: provider, errors } = parseYamlLite(fs.readFileSync(providerFile, 'utf8'));

test('manifest parses and names the pinned runtime', () => {
  assert.equal(manifest.id, 'hunyuan3d-mlx');
  assert.equal(manifest.repository, 'https://github.com/ZimengXiong/Hunyuan3D-MLX.git');
  assert.match(manifest.commit, HEX40);
});

test('paths pin the package folder and the licence blob', () => {
  assert.match(manifest.paths['python/shape'], HEX40);
  assert.match(manifest.paths.LICENSE, HEX40);
  assert.equal(manifest.paths['python/shape'], 'c1998f0d2c6bad76a60978c71115b4a290f33fc1');
  assert.equal(manifest.paths.LICENSE, '524687236ddc68946c5b3a1253b1d17224a3f4ef');
});

test('every package is pinned with ==', () => {
  assert.ok(manifest.packages.length > 0);
  for (const spec of manifest.packages) {
    assert.match(spec, PINNED, `not pinned: ${spec}`);
  }
  const names = manifest.packages.map((spec) => spec.split('==')[0]);
  for (const required of ['mlx', 'trimesh', 'numpy', 'pillow']) {
    assert.ok(names.includes(required), `missing package ${required}`);
  }
  assert.equal(manifest.packages.find((spec) => spec.startsWith('mlx==')), 'mlx==0.32.4');
});

test('no torch section: the runtime does not use torch', () => {
  assert.equal(manifest.torch, undefined);
});

test('weights are pinned to a revision with checksums', () => {
  assert.ok(manifest.weights.length === 2);
  for (const weight of manifest.weights) {
    assert.equal(weight.repo, 'tencent/Hunyuan3D-2');
    assert.match(weight.revision, HEX40);
    assert.match(weight.sha256, HEX64, `no checksum for ${weight.file}`);
    assert.ok(Number.isInteger(weight.size) && weight.size > 0);
  }
  const big = manifest.weights.find((weight) => weight.file === BIG_FILE);
  assert.ok(big, 'the fp16 safetensors weight is listed');
  assert.equal(big.size, 4928151562);
  assert.equal(big.sha256, '360bc281fc956d4acac0c3d36d5ec0ebf8cdddbf4b8892e894d12419388d479b');
  assert.ok(manifest.weights.some((weight) => weight.file === 'hunyuan3d-dit-v2-0/config.yaml'));
});

test('only darwin-arm64 is supported; every other target is listed as unsupported', () => {
  assert.deepEqual(Object.keys(manifest.uv.targets), ['darwin-arm64']);
  assert.ok(!manifest.unsupported.includes('darwin-arm64'));
  for (const target of TARGETS.filter((t) => t !== 'darwin-arm64')) {
    assert.ok(manifest.unsupported.includes(target), `${target} must be unsupported`);
  }
  assert.equal(manifest.requirements.min_memory_gb, 16);
});

test('ready_paths give the code folder of hy3dmlx and the weights folder', () => {
  assert.equal(manifest.ready_paths.code, 'repo/python/shape');
  assert.equal(manifest.ready_paths.weights, 'weights');
  assert.equal(manifest.offline_env.HF_HUB_OFFLINE, '1');
});

test('provider.yaml parses and points to the manifest', () => {
  assert.deepEqual(errors, []);
  assert.equal(provider.id, 'hunyuan3d');
  assert.equal(provider.manifest, 'hunyuan3d-mlx');
  assert.deepEqual(provider.platforms, ['darwin-arm64']);
  assert.equal(provider.min_memory_gb, 16);
  assert.equal(provider.output, 'mesh');
  assert.equal(provider.input, 'rgba-png');
  assert.match(provider.notice, /EU/);
});

test('generate.py is present', () => {
  assert.ok(fs.existsSync(generateFile));
});

// The prepare.py and preview.py scripts run in the Python of both mesh routes (hunyuan3d-mlx and
// triposr), so both manifests must install every package they import.
const MESH_SCRIPTS = [
  path.resolve(here, '../../../scripts/py/prepare.py'),
  path.resolve(here, '../../../scripts/py/preview.py'),
];
const TRIPOSR_FILE = path.resolve(here, '../../../../../../modules/third-party/triposr.json');
const MESH_PACKAGES = ['manifold3d', 'numpy', 'trimesh', 'pillow', 'fast-simplification', 'scipy'];
const triposr = JSON.parse(fs.readFileSync(TRIPOSR_FILE, 'utf8'));

function packageNames(manifest) {
  return manifest.packages.map((spec) => spec.split('==')[0].toLowerCase());
}

test('the mesh scripts exist for both routes to run', () => {
  for (const script of MESH_SCRIPTS) assert.ok(fs.existsSync(script), `missing ${script}`);
});

test('both mesh routes install every package the mesh scripts need', () => {
  for (const [label, m] of [['hunyuan3d-mlx', manifest], ['triposr', triposr]]) {
    const names = packageNames(m);
    for (const required of MESH_PACKAGES) {
      assert.ok(names.includes(required), `${label} does not install ${required}`);
    }
  }
});

test('hunyuan3d-mlx has an integer packages_revision of at least 2', () => {
  assert.ok(Number.isInteger(manifest.packages_revision), 'packages_revision must be an integer');
  assert.ok(manifest.packages_revision >= 2, 'packages_revision must be raised above the default 1');
});
