// Pure helpers of the master screen launcher: argument parsing, campaign language,
// messages, the single-instance lock check and the READY line of the server.
// Used by launch.mjs; no side effects except the reads named below.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MESSAGES = {
  M1: {
    it: 'Il master screen è aperto nel browser. Lascia questa finestra aperta mentre giochi; chiudila quando hai finito.',
    en: 'The master screen is open in your browser. Keep this window open while you play, and close it when you are done.',
  },
  M3: {
    it: 'Il master screen non è ancora disponibile in questa versione di Yllir. Aggiorna Yllir e riprova.',
    en: 'The master screen is not available in this version of Yllir yet. Update Yllir and try again.',
  },
  M4: {
    it: "Non riesco ad avviare il master screen. Riprova; se continua, chiedi aiuto all'assistente.",
    en: 'I could not start the master screen. Try again; if it keeps happening, ask the assistant for help.',
  },
  M6: {
    it: 'Scarico il master screen (una sola volta), ci vorrà un momento…',
    en: 'Downloading the master screen (one time only), this takes a moment…',
  },
  M7: {
    it: 'Non riesco a scaricare il master screen. Controlla la connessione e riprova.',
    en: 'I could not download the master screen. Check your connection and try again.',
  },
  M8: {
    it: 'Uso la versione del master screen già presente sul computer.',
    en: 'Using the master screen version already on this computer.',
  },
};

const LANGUAGES = ['it', 'en'];
const STATUS_TIMEOUT_MS = 2000;

/** 'it' or 'en' for a known language code, else null. */
export function normalizeLang(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toLowerCase();
  return LANGUAGES.includes(code) ? code : null;
}

/** The text of a message for a language; English when the language is unknown. */
export function message(key, lang) {
  const texts = MESSAGES[key];
  if (!texts) throw new Error(`unknown message ${key}`);
  return texts[normalizeLang(lang) ?? 'en'];
}

/**
 * Parses `<campaign dir> [--lang it|en]` (also `--lang=it`). Unknown flags are
 * ignored. Returns { campaign: string | null, lang: 'it' | 'en' | null }.
 */
export function parseArgs(argv) {
  const out = { campaign: null, lang: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--lang') {
      out.lang = normalizeLang(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith('--lang=')) {
      out.lang = normalizeLang(arg.slice('--lang='.length));
    } else if (arg.startsWith('--')) {
      continue;
    } else if (out.campaign === null) {
      out.campaign = arg;
    }
  }
  return out;
}

/**
 * Reads `language.main` from campaign.yaml with a line reader (no YAML parser).
 * Returns 'it' or 'en', defaulting to 'en'.
 */
export function readCampaignLanguage(campaignDir) {
  let text;
  try {
    text = fs.readFileSync(path.join(campaignDir, 'campaign.yaml'), 'utf8');
  } catch {
    return 'en';
  }
  let inLanguage = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (/^\S/.test(line)) {
      inLanguage = /^language:\s*$/.test(line);
      continue;
    }
    if (inLanguage) {
      const found = /^\s+main:\s*['"]?([A-Za-z-]+)['"]?\s*$/.exec(line.replace(/\s+#.*$/, ''));
      if (found) return normalizeLang(found[1]) ?? 'en';
    }
  }
  return 'en';
}

/** The lock file the server writes at start: `<campaign>/.campaign/state/master-screen/server.json`. */
export function lockPath(campaignDir) {
  return path.join(campaignDir, '.campaign', 'state', 'master-screen', 'server.json');
}

/**
 * The lock of a server as { pid, port, url }, or null when missing or malformed.
 * The URL must be a plain http URL on 127.0.0.1 or localhost, so a damaged lock
 * can never send the browser somewhere else.
 */
export function readLock(campaignDir) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(lockPath(campaignDir), 'utf8'));
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  if (!Number.isInteger(raw.pid) || raw.pid <= 0) return null;
  if (typeof raw.url !== 'string') return null;
  let url;
  try {
    url = new URL(raw.url);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:') return null;
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null;
  return { pid: raw.pid, port: raw.port ?? null, url: url.origin };
}

/** True when a process with this pid exists (EPERM means it exists but belongs to someone else). */
export function isPidAlive(pid, kill = process.kill) {
  try {
    kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

/** True when GET <url>/api/status answers with a 2xx status. Never throws. */
export async function probeStatus(url) {
  try {
    const res = await fetch(new URL('/api/status', url), { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * The URL of a server that already runs for this campaign, or null. A lock whose
 * pid is dead is never probed; a live pid must also answer /api/status.
 */
export async function findLiveServer(campaignDir, { probe = probeStatus, alive = isPidAlive } = {}) {
  const lock = readLock(campaignDir);
  if (lock === null) return null;
  if (!alive(lock.pid)) return null;
  return (await probe(lock.url)) ? lock.url : null;
}

/** The framework version a running server reports on GET /api/status, or null. Never throws. */
export async function readLiveVersion(url, { fetchFn = fetch } = {}) {
  try {
    const res = await fetchFn(new URL('/api/status', url), { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.frameworkVersion === 'string' ? data.frameworkVersion : null;
  } catch {
    return null;
  }
}

const STOP_POLL_MS = 100;

/**
 * Asks a running server to shut down (POST <url>/api/shutdown) and waits until the pid
 * in its lock is gone. Resolves true when the process is gone within timeoutMs, else
 * false. Never throws.
 */
export async function stopLiveServer(
  campaignDir,
  url,
  {
    fetchFn = fetch,
    alive = isPidAlive,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    timeoutMs = 5000,
  } = {},
) {
  try {
    const lock = readLock(campaignDir);
    if (lock === null) return false;
    try {
      await fetchFn(new URL('/api/shutdown', url), {
        method: 'POST',
        signal: AbortSignal.timeout(STATUS_TIMEOUT_MS),
      });
    } catch {
      // The server may still be stopping on its own; the pid check below decides.
    }
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (!alive(lock.pid)) return true;
      if (Date.now() >= deadline) return false;
      await sleep(STOP_POLL_MS);
    }
  } catch {
    return false;
  }
}

/** { url, pid } when the line is the server's READY line, else null. */
export function parseReadyLine(line) {
  let data;
  try {
    data = JSON.parse(String(line).trim());
  } catch {
    return null;
  }
  if (!data || data.ready !== true || typeof data.url !== 'string') return null;
  if (!Number.isInteger(data.pid) || data.pid <= 0) return null;
  return { url: data.url, pid: data.pid };
}

const MAC_APPS = ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'];
const WIN_APPS = [
  ['ProgramFiles(x86)', ['Microsoft', 'Edge', 'Application', 'msedge.exe']],
  ['ProgramFiles', ['Microsoft', 'Edge', 'Application', 'msedge.exe']],
  ['ProgramFiles', ['Google', 'Chrome', 'Application', 'chrome.exe']],
  ['ProgramFiles(x86)', ['Google', 'Chrome', 'Application', 'chrome.exe']],
  ['LOCALAPPDATA', ['Google', 'Chrome', 'Application', 'chrome.exe']],
];
const LINUX_APPS = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
  'microsoft-edge',
  'brave-browser',
];

/** True when the path is an existing file that can be run (on Windows any existing file). */
function isExecutableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The first executable named `name` on the PATH, or null. */
function whichOnPath(name) {
  const pathValue = process.env.PATH ?? process.env.Path ?? '';
  const names = process.platform === 'win32' ? [name, `${name}.exe`] : [name];
  for (const dir of pathValue.split(path.delimiter)) {
    if (!dir) continue;
    for (const file of names.map((item) => path.join(dir, item))) {
      if (isExecutableFile(file)) return file;
    }
  }
  return null;
}

/** The real probe: the file system, the PATH lookup, the environment and the home folder. */
export function defaultProbe() {
  return {
    exists: (file) => fs.existsSync(file),
    which: whichOnPath,
    env: process.env,
    home: os.homedir(),
  };
}

/** The executable of an installed Chromium-family browser for this platform, or null. */
export function findAppBrowser(platform, probe) {
  if (platform === 'darwin') {
    const roots = ['/Applications', path.join(probe.home, 'Applications')];
    for (const app of MAC_APPS) {
      for (const root of roots) {
        const exe = path.join(root, `${app}.app`, 'Contents', 'MacOS', app);
        if (probe.exists(exe)) return exe;
      }
    }
    return null;
  }
  if (platform === 'win32') {
    for (const [envName, parts] of WIN_APPS) {
      const base = probe.env[envName];
      if (!base) continue;
      const exe = path.win32.join(base, ...parts);
      if (probe.exists(exe)) return exe;
    }
    return null;
  }
  for (const name of LINUX_APPS) {
    const found = probe.which(name);
    if (found) return found;
  }
  return null;
}

/** The JXA script that opens a minimal WebKit window on macOS, next to this file. */
export const MAC_WINDOW_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mac-window.js');

/**
 * The command that opens a URL: a minimal app window of an installed Chromium-family
 * browser when there is one. On macOS without one, a minimal window of the system
 * WebKit (osascript runs mac-window.js) when osascript and the script exist, else the
 * default browser. Other platforms use their default browser.
 */
export function browserCommand(url, platform = process.platform, probe = defaultProbe()) {
  const app = findAppBrowser(platform, probe);
  if (app) return { cmd: app, args: [`--app=${url}`] };
  if (platform === 'darwin') {
    if (probe.exists('/usr/bin/osascript') && probe.exists(MAC_WINDOW_SCRIPT)) {
      return { cmd: '/usr/bin/osascript', args: ['-l', 'JavaScript', MAC_WINDOW_SCRIPT, url] };
    }
    return { cmd: 'open', args: [url] };
  }
  if (platform === 'win32') return { cmd: 'explorer.exe', args: [url] };
  return { cmd: 'xdg-open', args: [url] };
}

/** The file that keeps the last port the server used: `<campaign>/.campaign/state/master-screen/last-port`. */
export function lastPortFile(campaignDir) {
  return path.join(campaignDir, '.campaign', 'state', 'master-screen', 'last-port');
}

/** The port saved by the last run (an integer 1..65535), or null when missing or malformed. Never throws. */
export function readLastPort(campaignDir) {
  try {
    const text = fs.readFileSync(lastPortFile(campaignDir), 'utf8').trim();
    if (!/^\d+$/.test(text)) return null;
    const port = Number(text);
    return port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}

/** Saves the port the server runs on, so the next start can reuse it. Never throws. */
export function writeLastPort(campaignDir, port) {
  try {
    fs.mkdirSync(path.dirname(lastPortFile(campaignDir)), { recursive: true });
    fs.writeFileSync(lastPortFile(campaignDir), `${port}\n`);
  } catch {
    // Without the saved port the next start simply picks a new one.
  }
}

/** True when a loopback TCP port can be listened on right now. */
export function isPortFree(port) {
  return new Promise((resolve) => {
    try {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen(port, '127.0.0.1', () => {
        server.close(() => resolve(true));
      });
    } catch {
      resolve(false);
    }
  });
}

/** The URL with the query parameter main=1 added (the master screen's main window). */
export function withMainFlag(url) {
  try {
    const out = new URL(url);
    out.searchParams.set('main', '1');
    return out.toString();
  } catch {
    return url;
  }
}

/** True when the path is an existing regular file. */
function isExistingFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The Claude Code path from the output of `command -v claude` (POSIX: only the last
 * non-empty line counts, so noise printed by the shell profile is ignored) or of
 * `where claude` (Windows: the first line that is an existing file). Returns an
 * absolute existing file or null. Never throws.
 */
export function parseClaudeLookup(output, { platform = process.platform, exists = isExistingFile } = {}) {
  const lines = String(output ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  const candidates = platform === 'win32' ? lines : lines.slice(-1);
  const flavour = platform === 'win32' ? path.win32 : path.posix;
  for (const candidate of candidates) {
    if (flavour.isAbsolute(candidate) && exists(candidate)) return candidate;
  }
  return null;
}

/**
 * Finds Claude Code the way the user's terminal does: runs the login shell once
 * (`-ilc 'command -v claude'`, no shell string) on macOS and Linux, `where claude` on
 * Windows. Failures and timeouts give null. `execFile` is injectable for tests.
 */
export function resolveUserClaudePath({
  platform = process.platform,
  env = process.env,
  execFile = execFileCallback,
  exists = isExistingFile,
} = {}) {
  const run = platform === 'win32'
    ? execFile('where', ['claude'], { timeout: 5000, windowsHide: true })
    : execFile(env.SHELL || '/bin/zsh', ['-ilc', 'command -v claude'], { timeout: 5000 });
  return run.then((stdout) => parseClaudeLookup(stdout, { platform, exists }));
}

/** execFile as a promise of stdout; any failure resolves to null. */
export function execFileCallback(file, args, options) {
  return new Promise((resolve) => {
    try {
      execFile(file, args, options, (err, stdout) => resolve(err ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });
}

/**
 * The environment of the server process: PATH gets the directory of the running Node
 * first (so a `#!/usr/bin/env node` Claude script finds node), and YLLIR_CLAUDE_PATH
 * carries the Claude Code path when one was found. The input env is not changed.
 */
export function buildChildEnv({ env = {}, claudePath = null, nodeDir, platform = process.platform }) {
  const out = { ...env };
  const sep = platform === 'win32' ? ';' : ':';
  const key = Object.keys(out).find((name) => name.toUpperCase() === 'PATH') ?? 'PATH';
  const current = out[key] ?? '';
  out[key] = [nodeDir, current].filter((part) => part !== undefined && part !== '').join(sep);
  if (claudePath) out.YLLIR_CLAUDE_PATH = claudePath;
  return out;
}
