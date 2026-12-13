import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import {
  browserCommand,
  buildChildEnv,
  findLiveServer,
  isPidAlive,
  isPortFree,
  lastPortFile,
  lockPath,
  message,
  normalizeLang,
  parseArgs,
  parseClaudeLookup,
  parseReadyLine,
  readCampaignLanguage,
  readLastPort,
  readLiveVersion,
  readLock,
  resolveUserClaudePath,
  stopLiveServer,
  withMainFlag,
  writeLastPort,
} from './launch-lib.mjs';

/** A probe that finds only the listed files, PATH commands and environment variables. */
function fakeProbe({ files = [], which = {}, env = {}, home = '/home/u' } = {}) {
  return { exists: (file) => files.includes(file), which: (name) => which[name] ?? null, env, home };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-launch-lib-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A pid that certainly belongs to no running process: a child that has already exited. */
function deadPid() {
  const res = spawnSync(process.execPath, ['-e', '']);
  return res.pid;
}

function writeLock(campaign, content) {
  const file = lockPath(campaign);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
}

test('parseArgs reads the campaign folder and --lang in both forms', () => {
  assert.deepEqual(parseArgs(['/x/camp', '--lang', 'it']), { campaign: '/x/camp', lang: 'it' });
  assert.deepEqual(parseArgs(['--lang=en', '/x/camp']), { campaign: '/x/camp', lang: 'en' });
  assert.deepEqual(parseArgs(['/x/camp']), { campaign: '/x/camp', lang: null });
  assert.deepEqual(parseArgs([]), { campaign: null, lang: null });
});

test('parseArgs ignores unknown flags and an unsupported language', () => {
  assert.deepEqual(parseArgs(['--verbose', '/x/camp', '--lang', 'fr']), { campaign: '/x/camp', lang: null });
  assert.deepEqual(parseArgs(['/x/camp', '--lang']), { campaign: '/x/camp', lang: null });
});

test('normalizeLang accepts only it and en', () => {
  assert.equal(normalizeLang(' IT '), 'it');
  assert.equal(normalizeLang('en'), 'en');
  assert.equal(normalizeLang('de'), null);
  assert.equal(normalizeLang(undefined), null);
});

test('message falls back to English and rejects unknown keys', () => {
  assert.match(message('M3', 'it'), /non è ancora disponibile/);
  assert.match(message('M3', 'en'), /not available/);
  assert.equal(message('M4', 'de'), message('M4', 'en'));
  assert.throws(() => message('M9', 'en'));
});

test('readCampaignLanguage reads language.main from campaign.yaml', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'campaign.yaml'), 'name: x\nlanguage:\n  main: it\n  other: []\n');
  assert.equal(readCampaignLanguage(dir), 'it');
});

test('readCampaignLanguage handles quotes, comments and other top-level keys', (t) => {
  const dir = tempDir(t);
  fs.writeFileSync(
    path.join(dir, 'campaign.yaml'),
    '# top comment\nlanguage:\n  main: "en"   # the main one\nother:\n  main: it\n',
  );
  assert.equal(readCampaignLanguage(dir), 'en');
});

test('readCampaignLanguage defaults to en when missing or unknown', (t) => {
  const dir = tempDir(t);
  assert.equal(readCampaignLanguage(dir), 'en');
  fs.writeFileSync(path.join(dir, 'campaign.yaml'), 'language:\n  main: fr\n');
  assert.equal(readCampaignLanguage(dir), 'en');
  fs.writeFileSync(path.join(dir, 'campaign.yaml'), 'name: nothing here\n');
  assert.equal(readCampaignLanguage(dir), 'en');
});

test('parseReadyLine accepts the READY line and rejects anything else', () => {
  assert.deepEqual(parseReadyLine('{"ready":true,"url":"http://127.0.0.1:4317","pid":123}'), {
    url: 'http://127.0.0.1:4317',
    pid: 123,
  });
  assert.deepEqual(parseReadyLine('  {"ready":true,"url":"http://127.0.0.1:4318","pid":7}\r'), {
    url: 'http://127.0.0.1:4318',
    pid: 7,
  });
  assert.equal(parseReadyLine('starting server…'), null);
  assert.equal(parseReadyLine('{"ready":false,"url":"http://127.0.0.1:1","pid":1}'), null);
  assert.equal(parseReadyLine('{"ready":true,"pid":1}'), null);
  assert.equal(parseReadyLine('{"ready":true,"url":"http://127.0.0.1:1","pid":"1"}'), null);
  assert.equal(parseReadyLine(''), null);
});

test('isPidAlive is true for this process and false for a dead child', () => {
  assert.equal(isPidAlive(process.pid), true);
  assert.equal(isPidAlive(deadPid()), false);
});

test('readLock accepts only a loopback http lock', (t) => {
  const dir = tempDir(t);
  assert.equal(readLock(dir), null);
  writeLock(dir, { pid: 42, port: 4317, url: 'http://127.0.0.1:4317' });
  assert.deepEqual(readLock(dir), { pid: 42, port: 4317, url: 'http://127.0.0.1:4317' });
  writeLock(dir, '{ not json');
  assert.equal(readLock(dir), null);
  writeLock(dir, { pid: 42, url: 'http://example.com:4317' });
  assert.equal(readLock(dir), null);
  writeLock(dir, { pid: 42, url: 'file:///etc/passwd' });
  assert.equal(readLock(dir), null);
  writeLock(dir, { pid: -1, url: 'http://127.0.0.1:4317' });
  assert.equal(readLock(dir), null);
});

test('findLiveServer ignores a lock whose pid is dead without probing it', async (t) => {
  const dir = tempDir(t);
  writeLock(dir, { pid: deadPid(), port: 4317, url: 'http://127.0.0.1:4317' });
  let probed = false;
  const url = await findLiveServer(dir, {
    probe: async () => {
      probed = true;
      return true;
    },
  });
  assert.equal(url, null);
  assert.equal(probed, false);
});

test('findLiveServer returns the URL only when the pid is alive and the status answers', async (t) => {
  const dir = tempDir(t);
  writeLock(dir, { pid: process.pid, port: 4317, url: 'http://127.0.0.1:4317' });
  assert.equal(await findLiveServer(dir, { probe: async () => true }), 'http://127.0.0.1:4317');
  assert.equal(await findLiveServer(dir, { probe: async () => false }), null);
});

test('findLiveServer returns null without a lock file', async (t) => {
  const dir = tempDir(t);
  assert.equal(await findLiveServer(dir, { probe: async () => true }), null);
});

test('browserCommand falls back to the default opener of each platform when no app browser is found', () => {
  const none = fakeProbe();
  assert.deepEqual(browserCommand('http://127.0.0.1:1', 'darwin', none), { cmd: 'open', args: ['http://127.0.0.1:1'] });
  assert.deepEqual(browserCommand('http://127.0.0.1:1', 'win32', none), { cmd: 'explorer.exe', args: ['http://127.0.0.1:1'] });
  assert.deepEqual(browserCommand('http://127.0.0.1:1', 'linux', none), { cmd: 'xdg-open', args: ['http://127.0.0.1:1'] });
});

test('browserCommand opens the app window of Chrome under /Applications on macOS', () => {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const probe = fakeProbe({ files: [chrome] });
  assert.deepEqual(browserCommand('http://x/', 'darwin', probe), { cmd: chrome, args: ['--app=http://x/'] });
});

test('browserCommand finds Edge under the user Applications folder on macOS', () => {
  const edge = '/home/u/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
  const probe = fakeProbe({ files: [edge] });
  assert.deepEqual(browserCommand('http://x/', 'darwin', probe), { cmd: edge, args: ['--app=http://x/'] });
});

test('browserCommand finds Edge in Program Files (x86) on Windows', () => {
  const edge = path.win32.join('C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe');
  const probe = fakeProbe({ files: [edge], env: { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' } });
  assert.deepEqual(browserCommand('http://x/', 'win32', probe), { cmd: edge, args: ['--app=http://x/'] });
});

test('browserCommand opens a minimal WebKit window on macOS when only Safari or Firefox exist', () => {
  const script = fileURLToPath(new URL('./mac-window.js', import.meta.url));
  const probe = fakeProbe({ files: ['/usr/bin/osascript', script] });
  const command = browserCommand('http://x/', 'darwin', probe);
  assert.equal(command.cmd, '/usr/bin/osascript');
  assert.deepEqual(command.args.slice(0, 2), ['-l', 'JavaScript']);
  assert.ok(command.args[2].endsWith('mac-window.js'));
  assert.equal(command.args[3], 'http://x/');
});

test('browserCommand keeps open on macOS when osascript or the window script is missing', () => {
  const script = fileURLToPath(new URL('./mac-window.js', import.meta.url));
  assert.deepEqual(browserCommand('http://x/', 'darwin', fakeProbe({ files: [script] })), { cmd: 'open', args: ['http://x/'] });
  assert.deepEqual(browserCommand('http://x/', 'darwin', fakeProbe({ files: ['/usr/bin/osascript'] })), { cmd: 'open', args: ['http://x/'] });
});

test('browserCommand still prefers Chrome over the minimal WebKit window on macOS', () => {
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const script = fileURLToPath(new URL('./mac-window.js', import.meta.url));
  const probe = fakeProbe({ files: [chrome, '/usr/bin/osascript', script] });
  assert.deepEqual(browserCommand('http://x/', 'darwin', probe), { cmd: chrome, args: ['--app=http://x/'] });
});

test('browserCommand finds a Chromium browser on the PATH on Linux', () => {
  const probe = fakeProbe({ which: { chromium: '/usr/bin/chromium' } });
  assert.deepEqual(browserCommand('http://x/', 'linux', probe), { cmd: '/usr/bin/chromium', args: ['--app=http://x/'] });
});

test('readLastPort reads back what writeLastPort saved', (t) => {
  const dir = tempDir(t);
  writeLastPort(dir, 4317);
  assert.equal(fs.readFileSync(lastPortFile(dir), 'utf8'), '4317\n');
  assert.equal(readLastPort(dir), 4317);
});

test('readLastPort returns null when the file is missing', (t) => {
  assert.equal(readLastPort(tempDir(t)), null);
});

test('readLastPort returns null for a malformed or out of range value', (t) => {
  const dir = tempDir(t);
  for (const value of ['abc', '0', '70000']) {
    fs.mkdirSync(path.dirname(lastPortFile(dir)), { recursive: true });
    fs.writeFileSync(lastPortFile(dir), `${value}\n`);
    assert.equal(readLastPort(dir), null, value);
  }
});

test('isPortFree is true for a port that was just released', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await isPortFree(port), true);
});

test('isPortFree is false for a port held by an open server', async () => {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    assert.equal(await isPortFree(server.address().port), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('withMainFlag adds main=1 and keeps the path and other parameters', () => {
  assert.equal(withMainFlag('http://127.0.0.1:4317'), 'http://127.0.0.1:4317/?main=1');
  assert.equal(withMainFlag('http://127.0.0.1:4317/x?a=2'), 'http://127.0.0.1:4317/x?a=2&main=1');
});

test('parseClaudeLookup takes the last line of the login shell output, ignoring profile noise', () => {
  const exists = (file) => file === '/home/u/.nvm/versions/node/v20/bin/claude';
  const out = 'welcome banner\nnvm: loaded\n/home/u/.nvm/versions/node/v20/bin/claude\n';
  assert.equal(parseClaudeLookup(out, { platform: 'linux', exists }), '/home/u/.nvm/versions/node/v20/bin/claude');
});

test('parseClaudeLookup rejects relative, alias-like and missing results', () => {
  const exists = () => true;
  assert.equal(parseClaudeLookup('claude\n', { platform: 'darwin', exists }), null);
  assert.equal(parseClaudeLookup('', { platform: 'darwin', exists }), null);
  assert.equal(parseClaudeLookup('/x/claude\n', { platform: 'darwin', exists: () => false }), null);
  assert.equal(parseClaudeLookup(undefined, { platform: 'darwin', exists }), null);
});

test('parseClaudeLookup on Windows takes the first existing absolute line of where', () => {
  const exists = (file) => file === 'C:\\npm\\claude.cmd';
  const out = 'INFO: not here\r\nC:\\npm\\claude.cmd\r\nC:\\other\\claude.exe\r\n';
  assert.equal(parseClaudeLookup(out, { platform: 'win32', exists }), 'C:\\npm\\claude.cmd');
});

test('resolveUserClaudePath runs the login shell with argv, not a shell string', async () => {
  const calls = [];
  const execFake = (file, args, options) => {
    calls.push({ file, args, options });
    return Promise.resolve('/home/u/.local/bin/claude\n');
  };
  const found = await resolveUserClaudePath({
    platform: 'linux',
    env: { SHELL: '/usr/bin/bash' },
    execFile: execFake,
    exists: () => true,
  });
  assert.equal(found, '/home/u/.local/bin/claude');
  assert.equal(calls[0].file, '/usr/bin/bash');
  assert.deepEqual(calls[0].args, ['-ilc', 'command -v claude']);
  assert.equal(calls[0].options.timeout, 5000);
});

test('resolveUserClaudePath falls back to zsh and uses where on Windows', async () => {
  const calls = [];
  const execFake = (file, args) => {
    calls.push([file, args]);
    return Promise.resolve(null);
  };
  assert.equal(await resolveUserClaudePath({ platform: 'darwin', env: {}, execFile: execFake, exists: () => true }), null);
  await resolveUserClaudePath({ platform: 'win32', env: {}, execFile: execFake, exists: () => true });
  assert.deepEqual(calls[0], ['/bin/zsh', ['-ilc', 'command -v claude']]);
  assert.deepEqual(calls[1], ['where', ['claude']]);
});

test('buildChildEnv puts the Node directory first on PATH and sets YLLIR_CLAUDE_PATH', () => {
  const env = { PATH: '/usr/bin:/bin', HOME: '/h' };
  const out = buildChildEnv({ env, claudePath: '/h/.local/bin/claude', nodeDir: '/h/.yllir/node/bin' });
  assert.equal(out.PATH, '/h/.yllir/node/bin:/usr/bin:/bin');
  assert.equal(out.YLLIR_CLAUDE_PATH, '/h/.local/bin/claude');
  assert.equal(out.HOME, '/h');
  assert.equal(env.PATH, '/usr/bin:/bin', 'the input env is not changed');
  assert.equal('YLLIR_CLAUDE_PATH' in env, false);
});

test('buildChildEnv omits YLLIR_CLAUDE_PATH when nothing was found and uses ; on Windows', () => {
  const out = buildChildEnv({ env: { Path: 'C:\\Windows' }, claudePath: null, nodeDir: 'C:\\node', platform: 'win32' });
  assert.equal(out.Path, 'C:\\node;C:\\Windows');
  assert.equal('YLLIR_CLAUDE_PATH' in out, false);
  const empty = buildChildEnv({ env: {}, nodeDir: '/n', platform: 'linux' });
  assert.equal(empty.PATH, '/n');
});

test('readLiveVersion returns the frameworkVersion of /api/status', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ frameworkVersion: '0.67.4' }) };
  };
  assert.equal(await readLiveVersion('http://127.0.0.1:4317', { fetchFn }), '0.67.4');
  assert.equal(calls[0], 'http://127.0.0.1:4317/api/status');
});

test('readLiveVersion returns null on bad JSON, a bad status or a network error', async () => {
  const badJson = async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } });
  assert.equal(await readLiveVersion('http://127.0.0.1:4317', { fetchFn: badJson }), null);
  const notOk = async () => ({ ok: false, json: async () => ({ frameworkVersion: '1.0.0' }) });
  assert.equal(await readLiveVersion('http://127.0.0.1:4317', { fetchFn: notOk }), null);
  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  assert.equal(await readLiveVersion('http://127.0.0.1:4317', { fetchFn: offline }), null);
});

test('stopLiveServer posts shutdown and returns true once the pid is gone', async (t) => {
  const dir = tempDir(t);
  writeLock(dir, { pid: 42, port: 4317, url: 'http://127.0.0.1:4317' });
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), method: init.method });
    return { ok: true, json: async () => ({ ok: true }) };
  };
  let checks = 0;
  const alive = () => {
    checks += 1;
    return checks < 3;
  };
  const stopped = await stopLiveServer(dir, 'http://127.0.0.1:4317', {
    fetchFn,
    alive,
    sleep: async () => {},
    timeoutMs: 5000,
  });
  assert.equal(stopped, true);
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:4317/api/shutdown', method: 'POST' }]);
});

test('stopLiveServer returns false when the pid never dies', async (t) => {
  const dir = tempDir(t);
  writeLock(dir, { pid: 42, port: 4317, url: 'http://127.0.0.1:4317' });
  const stopped = await stopLiveServer(dir, 'http://127.0.0.1:4317', {
    fetchFn: async () => ({ ok: true }),
    alive: () => true,
    sleep: async () => {},
    timeoutMs: 20,
  });
  assert.equal(stopped, false);
});
