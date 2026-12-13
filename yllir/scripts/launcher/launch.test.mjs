// End-to-end checks of launch.mjs in a throwaway framework: launch.mjs and
// launch-lib.mjs are copied next to a fake master-screen/server.mjs, so no browser
// is opened and no real server is started. Opened URLs go to a log file instead
// (YLLIR_OPEN_LOG).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readLastPort, writeLastPort, lastPortFile } from './launch-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Every launch run uses an empty YLLIR home and no dev override, so a developer's
// installed master screen or shell environment cannot change what these tests see.
const YLLIR_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-launch-home-'));
process.on('exit', () => fs.rmSync(YLLIR_HOME, { recursive: true, force: true }));
process.env.YLLIR_HOME = YLLIR_HOME;
delete process.env.YLLIR_MASTER_SCREEN_DIR;

/**
 * Builds <tmp>/framework with the launcher copied in and a fake server with the given body.
 * Returns the launcher path, the framework root, the open log and the start log (one JSON
 * line of server arguments per start).
 */
function fakeFramework(t, serverBody) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-launch-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const launcher = path.join(root, 'scripts', 'launcher');
  fs.mkdirSync(launcher, { recursive: true });
  fs.copyFileSync(path.join(HERE, 'launch.mjs'), path.join(launcher, 'launch.mjs'));
  fs.copyFileSync(path.join(HERE, 'launch-lib.mjs'), path.join(launcher, 'launch-lib.mjs'));
  fs.copyFileSync(path.join(HERE, 'master-screen-package.mjs'), path.join(launcher, 'master-screen-package.mjs'));
  const startLog = path.join(root, 'start.jsonl');
  // serverBody is either source text or a function of the start log path.
  const source = typeof serverBody === 'function' ? serverBody(startLog) : serverBody;
  if (source !== null) {
    fs.mkdirSync(path.join(root, 'master-screen'), { recursive: true });
    fs.writeFileSync(path.join(root, 'master-screen', 'server.mjs'), source);
  }
  return {
    root,
    launcher: path.join(launcher, 'launch.mjs'),
    openLog: path.join(root, 'open.jsonl'),
    startLog,
  };
}

/**
 * A fake server that logs its arguments and answers READY on the --port it was given, or on
 * 4317. With refusePort it exits 1 without READY when it is given --port (an old server).
 */
function portServer({ refusePort = false } = {}) {
  return (startLog) => `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(startLog)}, JSON.stringify(args) + '\\n');
const at = args.indexOf('--port');
if (at >= 0 && ${refusePort}) process.exit(1);
const port = at >= 0 ? Number(args[at + 1]) : 4317;
process.stdout.write(JSON.stringify({ ready: true, url: 'http://127.0.0.1:' + port, pid: process.pid }) + '\\n');
setTimeout(() => process.exit(0), 300);
`;
}

function campaignDir(t, yaml = '') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-launch-camp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  if (yaml) fs.writeFileSync(path.join(dir, 'campaign.yaml'), yaml);
  return dir;
}

/** Runs the launcher; the open log of this framework is passed as YLLIR_OPEN_LOG. */
function run(fw, args) {
  return spawnSync(process.execPath, [fw.launcher, ...args], {
    encoding: 'utf8',
    timeout: 20000,
    env: { ...process.env, YLLIR_OPEN_LOG: fw.openLog },
  });
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line));
}

/** A TCP port that was free a moment ago. */
function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

test('reports M3 when the server bundle is missing', (t) => {
  const fw = fakeFramework(t, null);
  const res = run(fw, [campaignDir(t)]);
  assert.equal(res.status, 1);
  assert.equal(res.stdout.trim(), 'The master screen is not available in this version of Yllir yet. Update Yllir and try again.');
});

test('uses the campaign language for M3 when --lang is absent', (t) => {
  const fw = fakeFramework(t, null);
  const res = run(fw, [campaignDir(t, 'language:\n  main: it\n')]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /non è ancora disponibile/);
});

test('starts the server without --open, opens the main URL and saves the port', (t) => {
  const record = fakeFramework(t, portServer());
  const campaign = campaignDir(t);
  const res = run(record, [campaign, '--lang', 'en']);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /The master screen is open in your browser\. Keep this window open/);
  const [argv] = readLines(record.startLog);
  assert.deepEqual(argv, ['--campaign', campaign, '--framework', fs.realpathSync(record.root), '--exit-when-closed']);
  assert.equal(argv.includes('--open'), false);
  const opened = readLines(record.openLog);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url, 'http://127.0.0.1:4317/?main=1');
  assert.equal(fs.readFileSync(lastPortFile(campaign), 'utf8'), '4317\n');
});

test('reuses a saved port that is still free', async (t) => {
  const server = fakeFramework(t, portServer());
  const campaign = campaignDir(t);
  const port = await freePort();
  writeLastPort(campaign, port);
  const res = run(server, [campaign]);
  assert.equal(res.status, 0, res.stderr);
  const [argv] = readLines(server.startLog);
  const at = argv.indexOf('--port');
  assert.ok(at >= 0, 'the saved port is passed to the server');
  assert.equal(argv[at + 1], String(port));
  assert.equal(readLastPort(campaign), port);
  assert.equal(readLines(server.openLog)[0].url, `http://127.0.0.1:${port}/?main=1`);
});

test('retries without --port when the server refuses the saved port', async (t) => {
  const server = fakeFramework(t, portServer({ refusePort: true }));
  const campaign = campaignDir(t);
  writeLastPort(campaign, await freePort());
  const res = run(server, [campaign, '--lang', 'en']);
  assert.equal(res.status, 0, res.stderr);
  assert.doesNotMatch(res.stdout, /I could not start the master screen/);
  assert.match(res.stdout, /The master screen is open in your browser/);
  const starts = readLines(server.startLog);
  assert.equal(starts.length, 2, 'the server is started twice');
  assert.ok(starts[0].includes('--port'));
  assert.equal(starts[1].includes('--port'), false);
  assert.equal(readLines(server.openLog)[0].url, 'http://127.0.0.1:4317/?main=1');
});

test('reports M4 and exits 1 when the server stops before READY', (t) => {
  const fw = fakeFramework(t, 'process.exit(3);\n');
  const res = run(fw, [campaignDir(t), '--lang', 'it']);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /Non riesco ad avviare il master screen/);
  assert.deepEqual(readLines(fw.openLog), []);
});

test('reports M4 when the campaign folder does not exist', (t) => {
  const fw = fakeFramework(t, 'process.exit(0);\n');
  const res = run(fw, [path.join(os.tmpdir(), 'yllir-no-such-campaign-folder')]);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /I could not start the master screen/);
});
