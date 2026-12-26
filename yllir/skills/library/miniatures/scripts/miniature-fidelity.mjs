#!/usr/bin/env node
// Records one fidelity review of a miniature job in <job>/fidelity.json and says what comes next:
// accept (the reviewer accepted it), ask (the reviewer found it good except for some details and the
// master decides), retry (another generation attempt) or give-up (the attempt cap of defaults.yaml
// fidelity.max_attempts is reached; a refine at the cap also gives give-up). Pure Node, deterministic.
// Usage: node miniature-fidelity.mjs <campaignRoot> --job <id> --verdict accept|refine|retry
//          --details N --pose N --style N [--note "<one sentence>"] [--attempt N]
// Scores are integers 1..5. An accept or a refine with any score below 3 is refused and nothing is recorded.
// Output: attempt: N, next: accept|ask|retry|give-up (exit 0), or error: <code> and message (exit 1).
// Exit codes: 0 recorded, 1 refused or job missing, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadProfile } from './lib/defaults.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';

const USAGE = 'usage: node miniature-fidelity.mjs <campaignRoot> --job <id> --verdict accept|refine|retry '
  + '--details N --pose N --style N [--note "<one sentence>"] [--attempt N]';

const VERDICTS = ['accept', 'refine', 'retry'];
const SCORE_KEYS = ['details', 'pose', 'style'];
const ACCEPT_FLOOR = 3;
const FIDELITY_FILE = 'fidelity.json';

/** A whole integer in the given inclusive range, or null. */
function integerIn(text, min, max) {
  if (typeof text !== 'string' || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

function parseArgs(argv) {
  const opts = {
    root: null, job: null, verdict: null, details: null, pose: null, style: null, note: null, attempt: null,
  };
  const valued = ['--job', '--verdict', '--details', '--pose', '--style', '--note', '--attempt'];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (valued.includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value === '') return null;
      i++;
      opts[arg.slice(2)] = value;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null || opts.job === null || opts.verdict === null) return null;
  if (opts.job === '.' || opts.job === '..' || /[\\/]/.test(opts.job)) return null;
  if (!VERDICTS.includes(opts.verdict)) return null;
  for (const key of SCORE_KEYS) {
    const score = integerIn(opts[key], 1, 5);
    if (score === null) return null;
    opts[key] = score;
  }
  if (opts.attempt !== null) {
    const attempt = integerIn(opts.attempt, 1, Number.MAX_SAFE_INTEGER);
    if (attempt === null) return null;
    opts.attempt = attempt;
  }
  return opts;
}

function refused(error, message) {
  return { result: 'refused', error, message };
}

/** The attempts recorded in fidelity.json, or null when the file is not readable. */
function readAttempts(file) {
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data?.attempts) ? data.attempts : null;
  } catch {
    return null;
  }
}

/** Writes the whole file through a temporary name, then renames it into place. */
function writeWhole(file, value) {
  const temp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

/**
 * Records one review and returns { result: 'ok', attempt, next } or
 * { result: 'refused', error, message }. Nothing is written on a refusal.
 */
export function recordFidelity({
  root, job, verdict, details, pose, style, note = null, attempt = null,
  maxAttempts = loadProfile().fidelity.max_attempts, now = () => new Date(),
}) {
  const jobDir = path.join(root, '.campaign', 'state', 'miniatures', job);
  if (!fs.existsSync(jobDir) || !fs.statSync(jobDir).isDirectory()) {
    return refused('job-missing', `there is no miniature job ${job}`);
  }
  const scores = { details, pose, style };
  if (verdict === 'accept' || verdict === 'refine') {
    const low = SCORE_KEYS.filter((key) => scores[key] < ACCEPT_FLOOR);
    if (low.length > 0) {
      return refused(`${verdict}-with-low-score`, `${verdict} needs every score at ${ACCEPT_FLOOR} or more; low: ${low.join(', ')}`);
    }
  }

  const file = path.join(jobDir, FIDELITY_FILE);
  const attempts = readAttempts(file);
  if (attempts === null) return refused('fidelity-unreadable', `${FIDELITY_FILE} of job ${job} is not valid`);

  const number = attempt ?? attempts.length + 1;
  if (attempts.some((entry) => entry?.attempt === number)) {
    return refused('attempt-exists', `attempt ${number} is already recorded for job ${job}`);
  }

  let next;
  if (verdict === 'accept') next = 'accept';
  else if (number >= maxAttempts) next = 'give-up';
  else if (verdict === 'refine') next = 'ask';
  else next = 'retry';

  attempts.push({
    attempt: number,
    verdict,
    details,
    pose,
    style,
    note,
    at: now().toISOString(),
  });
  writeWhole(file, { attempts });
  return { result: 'ok', attempt: number, next };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const result = recordFidelity({
    root: path.resolve(args.root),
    job: args.job,
    verdict: args.verdict,
    details: args.details,
    pose: args.pose,
    style: args.style,
    note: args.note,
    attempt: args.attempt,
  });
  if (result.result === 'refused') {
    process.stdout.write(`error: ${result.error}\nmessage: ${result.message}\n`);
    exitWith(1);
    return;
  }
  process.stdout.write(`attempt: ${result.attempt}\nnext: ${result.next}\n`);
  exitWith(0);
}

// Run the command only when this file is the entry point, so tests can import recordFidelity.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli(main);
}
