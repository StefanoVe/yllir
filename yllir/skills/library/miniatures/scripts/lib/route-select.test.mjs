import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectRoute } from './route-select.mjs';
import { parseStl } from './stl.mjs';
import { checkMesh } from './mesh-check.mjs';
import { loadProfile } from './defaults.mjs';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIXTURE = path.join(SKILL_DIR, 'providers', 'stub', 'fixture.stl');

const readyOnly = (...ids) => (id) => ids.includes(id);
const allReady = () => true;

// A fake route that comes first in the order (memory 24 GB, 15000 MB on disk), next to the real triposr.
const FIRST = 'fakefirst';
const FIRST_PROVIDER = `id: ${FIRST}
name: "fake first route"
manifest: ${FIRST}
platforms: [darwin-arm64]
order: 1
min_memory_gb: 24
input: rgba-png
output: mesh
licence: "test"
disk_mb: 15000
`;

/** A temporary skill folder with the fake first route and a copy of the real triposr provider. */
function makeFakeSkill(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'route-select-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'providers', FIRST), { recursive: true });
  fs.writeFileSync(path.join(dir, 'providers', FIRST, 'provider.yaml'), FIRST_PROVIDER);
  fs.mkdirSync(path.join(dir, 'providers', 'triposr'), { recursive: true });
  fs.copyFileSync(path.join(SKILL_DIR, 'providers', 'triposr', 'provider.yaml'), path.join(dir, 'providers', 'triposr', 'provider.yaml'));
  return dir;
}

test('darwin-arm64 with 32 GB and the first route ready picks it', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: readyOnly(FIRST),
  });
  assert.equal(r.route, FIRST);
  assert.equal(r.reason, 'ready');
});

test('darwin-arm64 with 16 GB skips the first route and picks triposr', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'darwin', arch: 'arm64', memoryGb: 16,
    isReady: allReady,
  });
  assert.equal(r.route, 'triposr');
  assert.equal(r.reason, 'ready');
});

test('darwin-arm64 with 32 GB, first route not ready and triposr ready picks triposr', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: readyOnly('triposr'),
  });
  assert.equal(r.route, 'triposr');
});

test('excluded first route is skipped and triposr is picked', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: allReady, exclude: [FIRST],
  });
  assert.equal(r.route, 'triposr');
});

test('linux-x64 picks sculta, the first route in order', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'linux', arch: 'x64', memoryGb: 8,
    isReady: allReady,
  });
  assert.equal(r.route, 'sculta');
});

test('win32-arm64 has no automatic route: unsupported', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'win32', arch: 'arm64', memoryGb: 32,
    isReady: allReady,
  });
  assert.equal(r.route, null);
  assert.equal(r.reason, 'unsupported');
});

test('nothing ready on darwin-arm64 with 32 GB: not-installed with the first candidate size', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: () => false,
  });
  assert.equal(r.route, null);
  assert.equal(r.reason, 'not-installed');
  assert.equal(r.disk_mb, 15000);
  assert.deepEqual(r.candidates, [FIRST, 'triposr']);
});

test('stub is never chosen automatically', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'linux', arch: 'arm64', memoryGb: 32,
    isReady: allReady,
  });
  assert.equal(r.route, 'sculta');
  assert.notEqual(r.route, 'stub');
});

test('requested route stub is returned even though it is never automatic', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: () => false, route: 'stub',
  });
  assert.equal(r.route, 'stub');
});

test('requested unknown route is unknown-route', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: allReady, route: 'nope',
  });
  assert.equal(r.route, null);
  assert.equal(r.reason, 'unknown-route');
});

test('requested route that does not support the target is unsupported', (t) => {
  const r = selectRoute({
    skillDir: makeFakeSkill(t), platform: 'linux', arch: 'x64', memoryGb: 32,
    isReady: allReady, route: FIRST,
  });
  assert.equal(r.route, null);
  assert.equal(r.reason, 'unsupported');
});

test('fixture.stl parses to a closed one-part mesh that the check does not fail', () => {
  const mesh = parseStl(fs.readFileSync(FIXTURE));
  const report = checkMesh(mesh, loadProfile());
  assert.notEqual(report.outcome, 'fail', JSON.stringify(report.failures));
  assert.equal(report.closed, true);
  assert.equal(report.parts, 1);
});

test('real order on darwin-arm64 with 16 GB, all ready: hunyuan3d is the first candidate', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'arm64', memoryGb: 16,
    isReady: allReady,
  });
  assert.equal(r.route, 'hunyuan3d');
});

test('real order with 8 GB: hunyuan3d (min 16 GB) is skipped and sculta is picked', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'arm64', memoryGb: 8,
    isReady: allReady,
  });
  assert.equal(r.route, 'sculta');
});

test('real order on darwin-x64: hunyuan3d is unsupported and sculta is the first candidate', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'x64', memoryGb: 32,
    isReady: allReady,
  });
  assert.equal(r.route, 'sculta');
});

test('real order, nothing installed on darwin-arm64 with 32 GB: candidates in order, disk_mb of hunyuan3d', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'darwin', arch: 'arm64', memoryGb: 32,
    isReady: () => false,
  });
  assert.equal(r.reason, 'not-installed');
  assert.equal(r.disk_mb, 5500);
  assert.deepEqual(r.candidates, ['hunyuan3d', 'sculta', 'triposr']);
});

test('real order on linux-x64, nothing installed: sculta is the first candidate and disk_mb is its size', () => {
  const r = selectRoute({
    skillDir: SKILL_DIR, platform: 'linux', arch: 'x64', memoryGb: 32,
    isReady: () => false,
  });
  assert.equal(r.disk_mb, 2);
  assert.deepEqual(r.candidates, ['sculta', 'triposr']);
});
