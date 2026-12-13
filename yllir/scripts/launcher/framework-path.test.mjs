import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareFrameworkVersions,
  describeInstallation,
  parseVersion,
  writeFrameworkPath,
} from './framework-path.mjs';

function tempHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-fwpath-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

/** A fake installation: plugin.json with the version, and a start script (sh by default). */
function fakeInstall(home, name, version, { script = 'start.sh', manifest = true } = {}) {
  const root = path.join(home, 'installs', name);
  fs.mkdirSync(path.join(root, 'scripts', 'launcher'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts', 'launcher', script), '#!/bin/sh\n');
  if (manifest) {
    fs.mkdirSync(path.join(root, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  }
  return root;
}

function recordFile(home) {
  return path.join(home, '.yllir', 'framework-path');
}

function writeRecord(home, content) {
  fs.mkdirSync(path.join(home, '.yllir'), { recursive: true });
  fs.writeFileSync(recordFile(home), content);
}

test('writes the framework root as one line under <home>/.yllir', (t) => {
  const home = tempHome(t);
  const framework = path.join(home, 'frame work', 'yllir');
  assert.equal(writeFrameworkPath(framework, home), true);
  const file = path.join(home, '.yllir', 'framework-path');
  assert.equal(fs.readFileSync(file, 'utf8'), `${framework}\n`);
  assert.deepEqual(
    fs.readdirSync(path.join(home, '.yllir')),
    ['framework-path'],
    'no temp file is left behind',
  );
});

test('does not rewrite the file when the content is unchanged', (t) => {
  const home = tempHome(t);
  writeFrameworkPath('/opt/yllir', home);
  const file = path.join(home, '.yllir', 'framework-path');
  const before = fs.statSync(file).ino;
  assert.equal(writeFrameworkPath('/opt/yllir', home), true);
  assert.equal(fs.statSync(file).ino, before, 'same inode: nothing was replaced');
});

test('replaces the file atomically when the framework moved', (t) => {
  const home = tempHome(t);
  writeFrameworkPath('/opt/old', home);
  const file = path.join(home, '.yllir', 'framework-path');
  const before = fs.statSync(file).ino;
  assert.equal(writeFrameworkPath('/opt/new', home), true);
  assert.equal(fs.readFileSync(file, 'utf8'), '/opt/new\n');
  assert.notEqual(fs.statSync(file).ino, before, 'the file was replaced by a rename');
});

test('returns false and does not throw when the folder cannot be written', (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, '.yllir'), 'a file, not a folder');
  assert.equal(writeFrameworkPath('/opt/yllir', home), false);
});

test('parseVersion reads the leading MAJOR.MINOR.PATCH and ignores suffixes', () => {
  assert.deepEqual(parseVersion('0.121.1'), [0, 121, 1]);
  assert.deepEqual(parseVersion('1.2.3-beta.1'), [1, 2, 3]);
  assert.deepEqual(parseVersion('1.2.3+build'), [1, 2, 3]);
  assert.equal(parseVersion('abc'), null);
  assert.equal(parseVersion('1.2'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion(null), null);
  assert.equal(parseVersion(undefined), null);
});

test('compareFrameworkVersions compares numbers, not text', () => {
  assert.equal(compareFrameworkVersions('0.121.1', '0.119.3'), 1);
  assert.equal(compareFrameworkVersions('0.119.3', '0.121.1'), -1);
  assert.equal(compareFrameworkVersions('0.100.0', '0.99.9'), 1);
  assert.equal(compareFrameworkVersions('1.2.3-beta.1', '1.2.3'), 0);
  assert.equal(compareFrameworkVersions('1.2.3+build', '1.2.3'), 0);
  assert.equal(compareFrameworkVersions('abc', '1.2.3'), null);
  assert.equal(compareFrameworkVersions('1.2.3', ''), null);
});

test('describeInstallation of a missing folder reports exists false', (t) => {
  const home = tempHome(t);
  const info = describeInstallation(path.join(home, 'nowhere'));
  assert.equal(info.exists, false);
  assert.equal(info.usable, false);
  assert.equal(info.version, null);
  assert.equal(info.discarded, false);
});

test('describeInstallation without start.sh is not usable', (t) => {
  const home = tempHome(t);
  const root = fakeInstall(home, 'no-script', '0.119.3', { script: 'other.sh' });
  const info = describeInstallation(root, { platform: 'linux' });
  assert.equal(info.exists, true);
  assert.equal(info.usable, false);
  assert.equal(info.version, '0.119.3');
});

test('describeInstallation with a missing or malformed plugin.json has version null', (t) => {
  const home = tempHome(t);
  const missing = fakeInstall(home, 'missing-manifest', '0.1.0', { manifest: false });
  assert.equal(describeInstallation(missing, { platform: 'linux' }).version, null);

  const malformed = fakeInstall(home, 'malformed', '0.1.0', { manifest: false });
  fs.mkdirSync(path.join(malformed, '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(malformed, '.claude-plugin', 'plugin.json'), '{ not json');
  const info = describeInstallation(malformed, { platform: 'linux' });
  assert.equal(info.version, null);
  assert.equal(info.usable, true);
});

test('describeInstallation sees .orphaned_at as discarded', (t) => {
  const home = tempHome(t);
  const root = fakeInstall(home, 'orphan', '0.121.9');
  assert.equal(describeInstallation(root, { platform: 'linux' }).discarded, false);
  fs.writeFileSync(path.join(root, '.orphaned_at'), '');
  assert.equal(describeInstallation(root, { platform: 'linux' }).discarded, true);
});

test('describeInstallation checks start.ps1 on win32', (t) => {
  const home = tempHome(t);
  const shOnly = fakeInstall(home, 'sh-only', '0.119.3', { script: 'start.sh' });
  assert.equal(describeInstallation(shOnly, { platform: 'win32' }).usable, false);
  const ps = fakeInstall(home, 'with-ps', '0.119.3', { script: 'start.ps1' });
  assert.equal(describeInstallation(ps, { platform: 'win32' }).usable, true);
});

test('keeps a newer usable record when an older framework runs', (t) => {
  const home = tempHome(t);
  const newer = fakeInstall(home, 'newer', '0.121.1');
  const older = fakeInstall(home, 'older', '0.119.3');
  writeRecord(home, `${newer}\n`);
  const before = fs.readFileSync(recordFile(home), 'utf8');
  assert.equal(writeFrameworkPath(older, home), false);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), before);
});

test('replaces an older record with a newer framework', (t) => {
  const home = tempHome(t);
  const older = fakeInstall(home, 'older', '0.119.3');
  const newer = fakeInstall(home, 'newer', '0.121.1');
  writeRecord(home, `${older}\n`);
  assert.equal(writeFrameworkPath(newer, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${newer}\n`);
});

test('a record with CRLF and trailing spaces is read correctly and kept when newer', (t) => {
  const home = tempHome(t);
  const newer = fakeInstall(home, 'newer', '0.121.1');
  const older = fakeInstall(home, 'older', '0.119.3');
  writeRecord(home, `${newer}   \r\n`);
  assert.equal(writeFrameworkPath(older, home), false);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${newer}   \r\n`);
});

test('own installation without plugin.json does not replace a usable record', (t) => {
  const home = tempHome(t);
  const recorded = fakeInstall(home, 'recorded', '0.119.3');
  const own = fakeInstall(home, 'own', '0.121.1', { manifest: false });
  writeRecord(home, `${recorded}\n`);
  assert.equal(writeFrameworkPath(own, home), false);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${recorded}\n`);
});

test('a record naming a folder that does not exist is replaced', (t) => {
  const home = tempHome(t);
  const own = fakeInstall(home, 'own', '0.119.3');
  writeRecord(home, `${path.join(home, 'gone')}\n`);
  assert.equal(writeFrameworkPath(own, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${own}\n`);
});

test('an empty record file is replaced', (t) => {
  const home = tempHome(t);
  const own = fakeInstall(home, 'own', '0.119.3');
  writeRecord(home, '');
  assert.equal(writeFrameworkPath(own, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${own}\n`);
});

test('a record naming a folder without plugin.json is replaced', (t) => {
  const home = tempHome(t);
  const bare = fakeInstall(home, 'bare', '0.1.0', { manifest: false });
  const own = fakeInstall(home, 'own', '0.119.3');
  writeRecord(home, `${bare}\n`);
  assert.equal(writeFrameworkPath(own, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${own}\n`);
});

test('a discarded newer record is replaced by a live older framework', (t) => {
  const home = tempHome(t);
  const discarded = fakeInstall(home, 'discarded', '0.121.9');
  fs.writeFileSync(path.join(discarded, '.orphaned_at'), '');
  const own = fakeInstall(home, 'own', '0.119.3');
  writeRecord(home, `${discarded}\n`);
  assert.equal(writeFrameworkPath(own, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${own}\n`);
});

test('a discarded newer record is kept when the own framework is discarded too', (t) => {
  const home = tempHome(t);
  const discarded = fakeInstall(home, 'discarded', '0.121.9');
  fs.writeFileSync(path.join(discarded, '.orphaned_at'), '');
  const own = fakeInstall(home, 'own', '0.119.3');
  fs.writeFileSync(path.join(own, '.orphaned_at'), '');
  writeRecord(home, `${discarded}\n`);
  assert.equal(writeFrameworkPath(own, home), false);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${discarded}\n`);
});

test('equal versions in different folders: the own folder is written (last one wins)', (t) => {
  const home = tempHome(t);
  const a = fakeInstall(home, 'a', '0.119.3');
  const b = fakeInstall(home, 'b', '0.119.3');
  writeRecord(home, `${a}\n`);
  assert.equal(writeFrameworkPath(b, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${b}\n`);
});

test('a suffixed version equals the plain one, so the own folder is written', (t) => {
  const home = tempHome(t);
  const recorded = fakeInstall(home, 'recorded', '0.122.0');
  const own = fakeInstall(home, 'own', '0.122.0-dev');
  writeRecord(home, `${recorded}\n`);
  assert.equal(writeFrameworkPath(own, home), true);
  assert.equal(fs.readFileSync(recordFile(home), 'utf8'), `${own}\n`);
});
