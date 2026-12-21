// Tests of the Sculta installer. No network: the release, the downloads and the tar
// extraction are all fakes. Run with: node --test <this file>

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  assetFor,
  installSculta,
  latestRelease,
  parseChecksum,
  readSculta,
} from './sculta-install.mjs';

const TAG = 'v0.10.0';
const ARCHIVE = 'sculta-macos-aarch64.tar.gz';
const CHECKSUM = 'sculta-macos-aarch64.sha256';
const ARCHIVE_BYTES = Buffer.from('fake sculta archive bytes');
const GOOD_SHA = crypto.createHash('sha256').update(ARCHIVE_BYTES).digest('hex');
const OTHER_SHA = 'a'.repeat(64);

function tempDataDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sculta-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Fake collaborators. Options: checksumText, failArchive (ENOSPC), extractCode, tag. */
function fakes(opts = {}) {
  const calls = { downloads: 0, tar: 0 };
  const checksumText = opts.checksumText ?? `${GOOD_SHA}  ${ARCHIVE}\n${OTHER_SHA}  sculta-linux-x86_64-musl.tar.gz\n`;
  const release = {
    tag_name: opts.tag ?? TAG,
    assets: [
      { name: ARCHIVE, browser_download_url: `https://example.invalid/${ARCHIVE}` },
      { name: CHECKSUM, browser_download_url: `https://example.invalid/${CHECKSUM}` },
    ],
  };
  const fetchJson = async () => {
    if (opts.fetchError) throw opts.fetchError;
    return release;
  };
  const download = async (url, dest) => {
    calls.downloads += 1;
    if (url.endsWith('.sha256')) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, checksumText);
      return;
    }
    if (opts.failArchive) throw Object.assign(new Error('no space left'), { code: 'ENOSPC' });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, opts.archiveBytes ?? ARCHIVE_BYTES);
  };
  const runner = async (cmd, args) => {
    calls.tar += 1;
    if (cmd !== 'tar') return { code: 1, stdout: '', stderr: `unexpected command ${cmd}` };
    if (opts.extractCode) return { code: opts.extractCode, stdout: '', stderr: 'bad archive' };
    const dest = args[args.indexOf('-C') + 1];
    const inner = path.join(dest, 'sculta-macos-aarch64');
    fs.mkdirSync(inner, { recursive: true });
    fs.writeFileSync(path.join(inner, 'sculta'), '#!/bin/sh\n');
    fs.writeFileSync(path.join(inner, 'sculta-mcp'), '#!/bin/sh\n');
    return { code: 0, stdout: '', stderr: '' };
  };
  return { calls, fetchJson, download, runner };
}

/** Writes a ready.json for a tag, with a fake binary, as a finished installation would. */
function fakeInstall(dataDir, tag, { schema = 'yllir.sculta.ready.v1', withBinary = true } = {}) {
  const dir = path.join(dataDir, 'third-party', 'sculta', tag);
  fs.mkdirSync(dir, { recursive: true });
  const binary = path.join(dir, 'app', 'sculta');
  if (withBinary) {
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.writeFileSync(binary, '#!/bin/sh\n');
  }
  fs.writeFileSync(path.join(dir, 'ready.json'), JSON.stringify({ schema, version: tag, binary }));
  return binary;
}

const MAC = { platform: 'darwin', arch: 'arm64' };

test('assetFor maps each supported platform and returns null otherwise', () => {
  assert.deepEqual(assetFor('darwin', 'arm64'), {
    base: 'sculta-macos-aarch64',
    archive: 'sculta-macos-aarch64.tar.gz',
    checksum: 'sculta-macos-aarch64.sha256',
    exe: 'sculta',
  });
  assert.deepEqual(assetFor('darwin', 'x64'), {
    base: 'sculta-macos-x86_64',
    archive: 'sculta-macos-x86_64.tar.gz',
    checksum: 'sculta-macos-x86_64.sha256',
    exe: 'sculta',
  });
  assert.deepEqual(assetFor('linux', 'x64'), {
    base: 'sculta-linux-x86_64-musl',
    archive: 'sculta-linux-x86_64-musl.tar.gz',
    checksum: 'sculta-linux-x86_64-musl.sha256',
    exe: 'sculta',
  });
  assert.deepEqual(assetFor('linux', 'arm64'), {
    base: 'sculta-linux-aarch64-musl',
    archive: 'sculta-linux-aarch64-musl.tar.gz',
    checksum: 'sculta-linux-aarch64-musl.sha256',
    exe: 'sculta',
  });
  assert.deepEqual(assetFor('win32', 'x64'), {
    base: 'sculta-windows-x86_64',
    archive: 'sculta-windows-x86_64.zip',
    checksum: 'sculta-windows-x86_64.sha256',
    exe: 'sculta.exe',
  });
  assert.equal(assetFor('freebsd', 'x64'), null);
  assert.equal(assetFor('linux', 'ia32'), null);
  assert.equal(assetFor('win32', 'arm64'), null);
});

test('parseChecksum finds the line of the requested file among several', () => {
  const text = `${GOOD_SHA}  ${ARCHIVE}\n${OTHER_SHA}  other.tar.gz\n`;
  assert.equal(parseChecksum(text, ARCHIVE), GOOD_SHA);
  assert.equal(parseChecksum(text, 'other.tar.gz'), OTHER_SHA);
  assert.equal(parseChecksum(`${GOOD_SHA.toUpperCase()}  ${ARCHIVE}\n`, ARCHIVE), GOOD_SHA);
});

test('parseChecksum returns null when the file name is not listed', () => {
  assert.equal(parseChecksum(`${GOOD_SHA}  ${ARCHIVE}\n`, 'missing.tar.gz'), null);
  assert.equal(parseChecksum('', ARCHIVE), null);
});

test('latestRelease maps the assets by name to their download URLs', async () => {
  const release = await latestRelease({
    fetchJson: async () => ({
      tag_name: TAG,
      assets: [{ name: ARCHIVE, browser_download_url: 'https://example.invalid/a' }],
    }),
  });
  assert.deepEqual(release, { tag: TAG, assets: { [ARCHIVE]: 'https://example.invalid/a' } });
});

test('a successful install writes ready.json last and readSculta returns it', async (t) => {
  const dataDir = tempDataDir(t);
  const deps = fakes();
  const result = await installSculta({ dataDir, ...MAC, ...deps });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.version, TAG);
  assert.ok(fs.statSync(result.binary).isFile());
  assert.equal(path.basename(result.binary), 'sculta', 'the MCP binary must not be picked');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG, 'download')), false);
  assert.deepEqual(readSculta(dataDir), { binary: result.binary, version: TAG });
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(result.binary).mode & 0o777, 0o755);
  }
});

test('a second install of the same release does not download again', async (t) => {
  const dataDir = tempDataDir(t);
  const first = fakes();
  assert.equal((await installSculta({ dataDir, ...MAC, ...first })).ok, true);
  assert.equal(first.calls.downloads, 2);

  const second = fakes();
  const result = await installSculta({ dataDir, ...MAC, ...second });
  assert.equal(result.ok, true);
  assert.equal(result.version, TAG);
  assert.equal(second.calls.downloads, 0);
  assert.equal(second.calls.tar, 0);
});

test('a checksum mismatch is reported as hash, extracts nothing and leaves no folder', async (t) => {
  const dataDir = tempDataDir(t);
  const deps = fakes({ archiveBytes: Buffer.from('tampered bytes') });
  const result = await installSculta({ dataDir, ...MAC, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hash');
  assert.equal(deps.calls.tar, 0, 'the archive must not be extracted before its hash is checked');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG)), false);
});

test('a checksum file without the archive line is reported as hash', async (t) => {
  const dataDir = tempDataDir(t);
  const deps = fakes({ checksumText: `${OTHER_SHA}  sculta-linux-x86_64-musl.tar.gz\n` });
  const result = await installSculta({ dataDir, ...MAC, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'hash');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG)), false);
});

test('a failed release lookup is reported as network', async (t) => {
  const dataDir = tempDataDir(t);
  const fetchError = Object.assign(new Error('HTTP 503'), { status: 503 });
  const result = await installSculta({ dataDir, ...MAC, ...fakes({ fetchError }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'network');
  assert.ok(result.message.length <= 200);
});

test('an unsupported platform is reported as unsupported without any lookup', async (t) => {
  const dataDir = tempDataDir(t);
  const deps = fakes();
  const result = await installSculta({ dataDir, platform: 'freebsd', arch: 'x64', ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported');
  assert.equal(deps.calls.downloads, 0);
});

test('a full disk while downloading is reported as disk', async (t) => {
  const dataDir = tempDataDir(t);
  const result = await installSculta({ dataDir, ...MAC, ...fakes({ failArchive: true }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'disk');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG)), false);
});

test('a failed extraction is reported as failed and leaves no folder', async (t) => {
  const dataDir = tempDataDir(t);
  const result = await installSculta({ dataDir, ...MAC, ...fakes({ extractCode: 2 }) });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG)), false);
});

test('an archive without the program is reported as failed', async (t) => {
  const dataDir = tempDataDir(t);
  const deps = fakes();
  deps.runner = async () => ({ code: 0, stdout: '', stderr: '' });
  const result = await installSculta({ dataDir, ...MAC, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'failed');
  assert.equal(fs.existsSync(path.join(dataDir, 'third-party', 'sculta', TAG)), false);
});

test('readSculta picks the highest version by number, so v0.10.0 beats v0.4.7', (t) => {
  const dataDir = tempDataDir(t);
  const low = fakeInstall(dataDir, 'v0.4.7');
  const high = fakeInstall(dataDir, 'v0.10.0');
  assert.deepEqual(readSculta(dataDir), { binary: high, version: 'v0.10.0' });
  assert.notEqual(high, low);
});

test('readSculta skips invalid entries and returns null when none is usable', (t) => {
  const dataDir = tempDataDir(t);
  assert.equal(readSculta(dataDir), null);
  fakeInstall(dataDir, 'v0.9.0', { schema: 'wrong.schema' });
  fakeInstall(dataDir, 'v0.8.0', { withBinary: false });
  assert.equal(readSculta(dataDir), null);
  const good = fakeInstall(dataDir, 'v0.7.0');
  assert.deepEqual(readSculta(dataDir), { binary: good, version: 'v0.7.0' });
});
