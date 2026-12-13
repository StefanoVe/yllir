// Runs the rendered POSIX campaign shortcut against fake framework installations and checks
// which one it starts. Each fake start.sh prints its own framework root as FW=<root>.
// Skipped on Windows: the shortcut is a POSIX sh script.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { writeShortcut } from './write-shortcut.mjs';

const SKIP = process.platform === 'win32' ? 'POSIX only' : false;
const START_SH = '#!/bin/sh\necho "FW=$(cd "$(dirname "$0")/../.." && pwd)"\n';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-choice-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A fake installation: plugin.json with the version, a start script, optionally marked as discarded. */
function makeInstall(dir, version, { start = true, orphaned = false, plugin } = {}) {
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  if (plugin !== undefined) fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), plugin);
  else if (version !== undefined) fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  if (start) {
    fs.mkdirSync(path.join(dir, 'scripts', 'launcher'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'scripts', 'launcher', 'start.sh'), START_SH);
  }
  if (orphaned) fs.writeFileSync(path.join(dir, '.orphaned_at'), '');
  return dir;
}

/** A campaign with a shortcut, a home folder, and a default installation outside the scanned parent. */
function scenario(t) {
  const tmp = tempDir(t);
  const campaign = path.join(tmp, 'campaign');
  fs.mkdirSync(campaign);
  const home = path.join(tmp, 'home');
  fs.mkdirSync(path.join(home, '.yllir'), { recursive: true });
  const defaultRoot = makeInstall(path.join(tmp, 'default-install'), '0.1.0');
  const cache = path.join(tmp, 'cache', 'yllir');
  fs.mkdirSync(cache, { recursive: true });
  return { tmp, campaign, home, defaultRoot, cache };
}

/** Writes the record (when given), renders the shortcut, runs it, and returns the real path it started. */
function runShortcut(ctx, record) {
  const recordFile = path.join(ctx.home, '.yllir', 'framework-path');
  if (record === undefined) fs.rmSync(recordFile, { force: true });
  else fs.writeFileSync(recordFile, `${record}\n`);
  const { path: shortcut } = writeShortcut({
    campaignRoot: ctx.campaign,
    frameworkRoot: ctx.defaultRoot,
    language: 'en',
    platform: 'darwin',
  });
  const run = spawnSync('sh', [shortcut], {
    env: { ...process.env, HOME: ctx.home },
    cwd: ctx.tmp,
    input: '',
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const line = run.stdout.split('\n').find((l) => l.startsWith('FW='));
  assert.ok(line, `no FW= line in: ${run.stdout}`);
  return fs.realpathSync(line.slice('FW='.length));
}

const real = (p) => fs.realpathSync(p);

test('the newest sibling wins over the recorded older installation', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.119.3'), '0.119.3');
  const newer = makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9');
  assert.equal(runShortcut(ctx, old), real(newer));
});

test('sibling folders without plugin.json are ignored; the recorded fake installation is used', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const dev = path.join(ctx.tmp, 'dev');
  const yllir = makeInstall(path.join(dev, 'yllir'), '0.50.0');
  fs.mkdirSync(path.join(dev, 'docs'));
  fs.mkdirSync(path.join(dev, 'testbench'));
  assert.equal(runShortcut(ctx, yllir), real(yllir));
});

test('without a record file the default installation is used', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9');
  assert.equal(runShortcut(ctx, undefined), real(ctx.defaultRoot));
});

test('a discarded newer folder is skipped in favour of a usable older one', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.119.3'), '0.119.3');
  makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9', { orphaned: true });
  assert.equal(runShortcut(ctx, old), real(old));
});

test('when every folder is discarded the newest one is used', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.119.3'), '0.119.3', { orphaned: true });
  const newer = makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9', { orphaned: true });
  assert.equal(runShortcut(ctx, old), real(newer));
});

test('a newest folder without start.sh is skipped for the next newest', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.119.3'), '0.119.3');
  makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9', { start: false });
  assert.equal(runShortcut(ctx, old), real(old));
});

test('a sibling with a malformed plugin.json is ignored', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.119.3'), '0.119.3');
  const good = makeInstall(path.join(ctx.cache, '0.121.9'), '0.121.9');
  makeInstall(path.join(ctx.cache, '0.130.0'), undefined, { plugin: '{ "version": "oops' });
  assert.equal(runShortcut(ctx, old), real(good));
});

test('a parent folder path with spaces works', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const parent = path.join(ctx.tmp, 'my cache dir', 'yllir');
  fs.mkdirSync(parent, { recursive: true });
  const old = makeInstall(path.join(parent, '0.119.3'), '0.119.3');
  const newer = makeInstall(path.join(parent, '0.121.9'), '0.121.9');
  assert.equal(runShortcut(ctx, old), real(newer));
});

test('0.100.0 is newer than 0.99.9 (numeric comparison)', { skip: SKIP }, (t) => {
  const ctx = scenario(t);
  const old = makeInstall(path.join(ctx.cache, '0.99.9'), '0.99.9');
  const newer = makeInstall(path.join(ctx.cache, '0.100.0'), '0.100.0');
  assert.equal(runShortcut(ctx, old), real(newer));
});
