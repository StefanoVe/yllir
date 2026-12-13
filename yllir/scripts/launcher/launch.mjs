#!/usr/bin/env node
// Starts the master screen server for one campaign and opens it in the browser.
// Usage: node launch.mjs <campaign dir> [--lang it|en]
// The launcher terminal is the server's lifetime: closing it stops the server.
// Lower-level helpers live in launch-lib.mjs.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  browserCommand,
  buildChildEnv,
  findLiveServer,
  isPortFree,
  message,
  parseArgs,
  parseReadyLine,
  readCampaignLanguage,
  readLastPort,
  readLiveVersion,
  resolveUserClaudePath,
  stopLiveServer,
  withMainFlag,
  writeLastPort,
} from './launch-lib.mjs';
import { ensureMasterScreen } from './master-screen-package.mjs';

const FRAMEWORK_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const READY_TIMEOUT_MS = 30000;

function say(text) {
  process.stdout.write(`${text}\n`);
}

/** The framework version of the installed plugin, or null when it cannot be read. */
function readInstalledVersion() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(FRAMEWORK_ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof manifest?.version === 'string' ? manifest.version : null;
  } catch {
    return null;
  }
}

/** The port of a URL, or 0 when it has none. */
function portOf(url) {
  try {
    return Number(new URL(url).port);
  } catch {
    return 0;
  }
}

/** Opens the URL in the browser. With YLLIR_OPEN_LOG set (tests) it only records the URL. */
function openBrowser(url) {
  if (process.env.YLLIR_OPEN_LOG) {
    fs.appendFileSync(process.env.YLLIR_OPEN_LOG, `${JSON.stringify({ url })}\n`);
    return;
  }
  const { cmd, args } = browserCommand(url);
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // The URL is printed by the caller's message flow; a missing opener is not fatal.
  }
}

/**
 * Starts the server on the given port (or a free one when undefined), waits for its READY
 * line and resolves to { code, ready }. `ready` tells whether READY was seen. When
 * `retryFollows` is true the caller starts the server again after a failure, so no failure
 * message is printed here.
 */
function runServer(serverFile, campaign, lang, env, port, retryFollows = false) {
  return new Promise((resolve) => {
    const args = [serverFile, '--campaign', campaign, '--framework', FRAMEWORK_ROOT, '--exit-when-closed'];
    if (typeof port === 'number') args.push('--port', String(port));
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'], env });
    let ready = false;
    let settled = false;
    let buffer = '';

    const fail = () => {
      if (!retryFollows) say(message('M4', lang));
    };
    const finish = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
      resolve({ code, ready });
    };
    const onSigint = () => child.kill('SIGINT');
    const onSigterm = () => child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (!ready) {
        fail();
        child.kill('SIGTERM');
        finish(1);
      }
    }, READY_TIMEOUT_MS);

    process.on('SIGINT', onSigint);
    process.on('SIGTERM', onSigterm);

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (ready) return;
      buffer += chunk;
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const readyLine = parseReadyLine(line);
        if (readyLine) {
          ready = true;
          say(message('M1', lang));
          const readyPort = portOf(readyLine.url);
          if (readyPort > 0) writeLastPort(campaign, readyPort);
          openBrowser(withMainFlag(readyLine.url));
          break;
        }
        newline = buffer.indexOf('\n');
      }
    });

    child.on('error', () => {
      if (!ready) fail();
      finish(1);
    });
    child.on('exit', (code) => {
      if (!ready) {
        fail();
        finish(1);
        return;
      }
      finish(code ?? 0);
    });
  });
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.campaign === null) {
    say(message('M4', args.lang ?? 'en'));
    return 1;
  }
  const campaign = path.resolve(args.campaign);
  const lang = args.lang ?? readCampaignLanguage(campaign);

  if (!fs.statSync(campaign, { throwIfNoEntry: false })?.isDirectory()) {
    say(message('M4', lang));
    return 1;
  }

  const live = await findLiveServer(campaign);
  if (live !== null) {
    // A server started before an update still runs the old framework: replace it.
    const installed = readInstalledVersion();
    const running = await readLiveVersion(live);
    const stale = typeof installed === 'string' && typeof running === 'string' && installed !== running;
    if (!stale) {
      openBrowser(withMainFlag(live));
      return 0;
    }
    if (!(await stopLiveServer(campaign, live))) {
      openBrowser(withMainFlag(live));
      return 0;
    }
  }
  const ensured = await ensureMasterScreen({ frameworkRoot: FRAMEWORK_ROOT, lang, say });
  if (ensured.error) {
    say(message(ensured.error === 'no-package' ? 'M3' : 'M7', lang));
    return 1;
  }
  const serverFile = ensured.serverFile;
  // A double-clicked shortcut has a minimal PATH: resolve Claude Code as the user's shell does.
  const claudePath = await resolveUserClaudePath();
  const env = buildChildEnv({ env: process.env, claudePath, nodeDir: path.dirname(process.execPath) });
  // Reuse the last port when it is still free; a server that fails on it is started once more without it.
  const saved = readLastPort(campaign);
  const port = saved !== null && (await isPortFree(saved)) ? saved : undefined;
  const first = await runServer(serverFile, campaign, lang, env, port, port !== undefined);
  if (!first.ready && port !== undefined) {
    return (await runServer(serverFile, campaign, lang, env, undefined)).code;
  }
  return first.code;
}

const code = await main(process.argv.slice(2));
process.exitCode = code;
