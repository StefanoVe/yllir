#!/usr/bin/env node
// Printability gate of a prepared miniature (research R11). Pure Node, deterministic.
// Usage: node miniature-check.mjs <campaignRoot> --job <id>
//        node miniature-check.mjs <campaignRoot> --stl <path>
// --job reads <root>/.campaign/state/miniatures/<id>/prepared.stl and writes check.json there.
// --stl reads the file (relative to the root or absolute) and writes check.json beside it.
// Output: outcome, one failure line per failure, one warning line per warning, report path.
// Exit codes: 0 pass or warn, 1 fail or not-found, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { parseStl } from './lib/stl.mjs';
import { checkMesh } from './lib/mesh-check.mjs';
import { loadProfile } from './lib/defaults.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';

const USAGE =
  'usage: node miniature-check.mjs <campaignRoot> (--job <id> | --stl <path>)';

function parseArgs(argv) {
  const opts = { root: null, job: null, stl: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--job' || arg === '--stl') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value === '') return null;
      opts[arg.slice(2)] = value;
      i++;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null) return null;
  if ((opts.job === null) === (opts.stl === null)) return null; // exactly one of --job, --stl
  return opts;
}

function refuse(code, message) {
  process.stdout.write(`error: ${code}\n`);
  if (message) process.stdout.write(`message: ${message}\n`);
  exitWith(1);
}

/** Campaign-relative path with forward slashes. */
function relativeToRoot(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

/** True when the job's prepare.json records a failed base merge. */
function baseMergeFailed(jobDir) {
  const file = path.join(jobDir, 'prepare.json');
  if (!fs.existsSync(file)) return false;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).base_merge === 'failed';
  } catch {
    return false;
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const root = path.resolve(args.root);

  let stlFile;
  let reportFile;
  let jobDir = null;
  if (args.job !== null) {
    jobDir = path.join(root, '.campaign', 'state', 'miniatures', args.job);
    stlFile = path.join(jobDir, 'prepared.stl');
    reportFile = path.join(jobDir, 'check.json');
  } else {
    stlFile = path.resolve(root, args.stl);
    reportFile = path.join(path.dirname(stlFile), 'check.json');
  }

  if (!fs.existsSync(stlFile)) {
    refuse('not-found', `no model at ${relativeToRoot(root, stlFile)}`);
    return;
  }

  const bytes = fs.readFileSync(stlFile);
  const mesh = parseStl(bytes);
  const report = checkMesh(mesh, loadProfile(), { fileBytes: bytes.length });

  if (jobDir !== null && baseMergeFailed(jobDir)) {
    report.failures.push('base-merge-failed');
    report.outcome = 'fail';
  }

  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);

  process.stdout.write(`outcome: ${report.outcome}\n`);
  for (const code of report.failures) process.stdout.write(`failure: ${code}\n`);
  for (const code of report.warnings) process.stdout.write(`warning: ${code}\n`);
  process.stdout.write(`report: ${relativeToRoot(root, reportFile)}\n`);
  exitWith(report.outcome === 'fail' ? 1 : 0);
}

runCli(main);
