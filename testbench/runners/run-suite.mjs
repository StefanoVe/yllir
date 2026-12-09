#!/usr/bin/env node
// Runs every testbench case through its runner, in parallel, and prints one table.
// Each job is one child process: node <runner> <caseDir> --agent <a> --runs 1.
// The child appends its own record to testbench/results; this script only reads
// the JSON line the child prints and summarises it.
//
// Usage: node testbench/runners/run-suite.mjs [--agent claude] [--runs N]
//          [--parallel N] [--with-audit] [--with-world] [--with-atlas] [--with-miniatures] [--no-purity] [--only <substring>] [--model <m>]
// Defaults: --agent claude, --runs 1 (quick), --parallel 8. The audit kind is skipped
// unless --with-audit is given (each audit run takes 10+ minutes). The world and convert
// kinds are skipped unless --with-world is given (they run only when the world-generation
// path changes; convert is long and costly). The atlas kind is skipped unless --with-atlas
// is given (its cases are paid agent runs). The miniatures kind is skipped unless --with-miniatures
// is given (its cases are paid agent runs too). The import, plot and system kinds run by default,
// like entry. Before the jobs, the core purity check (check-core-purity.mjs) runs and counts as
// one row, core-purity; --no-purity skips it.
// Exit codes: 0 every job and the purity check pass; 1 some job fails or errors, or the purity
// check fails; 2 usage error or no cases.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RUNNERS_DIR = import.meta.dirname;
const CASES_ROOT = path.resolve(RUNNERS_DIR, '..', 'cases');
const KIND_RUNNERS = new Map([
  ['new-campaign', 'run-new-campaign-case.mjs'],
  ['entry', 'run-entry-case.mjs'],
  ['audit', 'run-audit-case.mjs'],
  ['world', 'run-world-case.mjs'],
  ['continuity', 'run-continuity-case.mjs'],
  ['atlas', 'run-atlas-case.mjs'],
  ['miniatures', 'run-miniatures-case.mjs'],
  ['import', 'run-import-case.mjs'],
  ['plot', 'run-plot-case.mjs'],
  ['system', 'run-system-case.mjs'],
  ['convert', 'run-convert-case.mjs'],
]);
const AGENT_SETS = new Map([['claude', ['claude']]]);
const AGENT_ORDER = ['claude'];
const REASON_WIDTH = 160;
const PURITY_RUNNER = path.join(RUNNERS_DIR, 'check-core-purity.mjs');
const PURITY_CASE = 'core-purity';
const PURITY_HIT_LINES = 20;
const USAGE =
  'usage: node testbench/runners/run-suite.mjs [--agent claude] [--runs N] [--parallel N] [--with-audit] [--with-world] [--with-atlas] [--with-miniatures] [--no-purity] [--only <substring>] [--model <m>]';

class UsageError extends Error {}

function sortedDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * The jobs for every case under casesRoot: one per (case, agent, run index), in case
 * order, then agent order, then run order. A case is a folder casesRoot/<kind>/<name>
 * holding case.yaml; kinds without a runner are ignored. The audit kind is skipped
 * unless withAudit is true, the world and convert kinds unless withWorld is true (convert
 * is long and costly, so it shares the world rule), and the atlas kind unless
 * withAtlas is true, and the miniatures kind unless withMiniatures is true. The import, plot and system
 * kinds always run. only, when
 * given, keeps the cases whose "<kind>/<name>" contains that substring.
 */
export function planJobs({
  casesRoot = CASES_ROOT,
  agents = ['claude'],
  runs = 1,
  withAudit = false,
  withWorld = false,
  withAtlas = false,
  withMiniatures = false,
  only = null,
} = {}) {
  const cases = [];
  for (const kind of sortedDirs(casesRoot)) {
    const runner = KIND_RUNNERS.get(kind);
    if (runner === undefined) continue;
    if (kind === 'audit' && !withAudit) continue;
    if (kind === 'world' && !withWorld) continue;
    if (kind === 'convert' && !withWorld) continue;
    if (kind === 'atlas' && !withAtlas) continue;
    if (kind === 'miniatures' && !withMiniatures) continue;
    for (const name of sortedDirs(path.join(casesRoot, kind))) {
      const caseDir = path.join(casesRoot, kind, name);
      if (!fs.existsSync(path.join(caseDir, 'case.yaml'))) continue;
      if (only !== null && only !== undefined && !`${kind}/${name}`.includes(only)) continue;
      cases.push({ kind, name, caseDir, runner: path.join(RUNNERS_DIR, runner) });
    }
  }
  const jobs = [];
  for (const testCase of cases) {
    for (const agent of agents) {
      for (let run = 1; run <= runs; run++) jobs.push({ ...testCase, agent, run });
    }
  }
  return jobs;
}

/**
 * The world and convert cases that an --only filter names but that are not run because
 * withWorld is false, as "<kind>/<name>" strings. Empty when only is null or withWorld is true.
 */
export function skippedWorldCases({ casesRoot = CASES_ROOT, only = null, withWorld = false } = {}) {
  return skippedGated({ casesRoot, only, flag: withWorld, kinds: ['world', 'convert'], option: 'withWorld' });
}

/** The miniature cases that an --only filter names but that are not run because withMiniatures is false. */
export function skippedMiniatureCases({ casesRoot = CASES_ROOT, only = null, withMiniatures = false } = {}) {
  return skippedGated({ casesRoot, only, flag: withMiniatures, kinds: ['miniatures'], option: 'withMiniatures' });
}

/** The atlas cases that an --only filter names but that are not run because withAtlas is false. */
export function skippedAtlasCases({ casesRoot = CASES_ROOT, only = null, withAtlas = false } = {}) {
  return skippedGated({ casesRoot, only, flag: withAtlas, kinds: ['atlas'], option: 'withAtlas' });
}

function skippedGated({ casesRoot, only, flag, kinds, option }) {
  if (flag || only === null || only === undefined) return [];
  return planJobs({ casesRoot, [option]: true, only })
    .filter((job) => kinds.includes(job.kind))
    .map((job) => `${job.kind}/${job.name}`)
    .filter((name, index, names) => names.indexOf(name) === index);
}

/** The arguments of the child process for a job. */
export function childArgs(job, { model = null } = {}) {
  const args = [job.runner, job.caseDir, '--agent', job.agent, '--runs', '1'];
  if (model !== null) args.push('--model', model);
  return args;
}

function firstLine(text) {
  return text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
}

/** The last line of stdout that is a JSON object with a case field, or null. */
function lastRecord(stdout) {
  let found = null;
  for (const raw of stdout.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('{')) continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (obj !== null && typeof obj === 'object' && 'case' in obj) found = obj;
  }
  return found;
}

function errorResult(job, reason, stderrLine = '') {
  return { job, pass: false, failures: [], error: stderrLine === '' ? reason : `${reason}: ${stderrLine}` };
}

/**
 * Turns the outcome of one child process into a job result:
 * { job, pass, failures, error }. error is null unless the job counts as an ERROR:
 * an exit code other than 0 or 1, or no record line on stdout.
 */
export function interpretChild(job, { code, stdout = '', stderr = '' }) {
  const stderrLine = firstLine(stderr);
  if (code !== 0 && code !== 1) return errorResult(job, `exit code ${code}`, stderrLine);
  const record = lastRecord(stdout);
  if (record === null) return errorResult(job, 'no result line on stdout', stderrLine);
  if (typeof record.pass !== 'boolean') return errorResult(job, 'result line has no boolean pass', stderrLine);
  const failures = Array.isArray(record.failures) ? record.failures.map(String) : [];
  return { job, pass: record.pass, failures, error: null };
}

/** Runs one job as a child process and resolves to its job result. Never rejects. */
export function runJob(job, { model = null, spawnFn = spawn } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFn(process.execPath, childArgs(job, { model }), { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve(errorResult(job, `spawn failed: ${err.message}`));
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => resolve(errorResult(job, `spawn failed: ${err.message}`, firstLine(stderr))));
    child.on('close', (code) => resolve(interpretChild(job, { code, stdout, stderr })));
  });
}

/** Runs worker over items with at most limit calls in flight. Results keep the item order. */
export async function runPool(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(lanes);
  return results;
}

/**
 * Counts job results per (case, agent). Each row: { case, agent, pass, fail, error, n }
 * where fail excludes errors and n counts every job. Rows are sorted by case, then agent.
 * totals maps each agent that has jobs to { pass, n }. failures lists every job that did
 * not pass, with its reason (the error, else the failure messages joined).
 */
export function summarize(jobResults) {
  const byKey = new Map();
  const totals = new Map();
  const failures = [];
  for (const result of jobResults) {
    const { job } = result;
    const caseName = `${job.kind}/${job.name}`;
    const key = `${caseName}\u0000${job.agent}`;
    if (!byKey.has(key)) byKey.set(key, { case: caseName, agent: job.agent, pass: 0, fail: 0, error: 0, n: 0 });
    const row = byKey.get(key);
    const total = totals.get(job.agent) ?? { pass: 0, n: 0 };
    row.n++;
    total.n++;
    if (result.error !== null) {
      row.error++;
    } else if (result.pass) {
      row.pass++;
      total.pass++;
    } else {
      row.fail++;
    }
    totals.set(job.agent, total);
    if (result.error !== null || !result.pass) {
      const reason = result.error ?? result.failures.join('; ');
      failures.push({ case: caseName, agent: job.agent, run: job.run, reason });
    }
  }
  const rows = [...byKey.values()].sort((a, b) =>
    a.case !== b.case ? (a.case < b.case ? -1 : 1) : AGENT_ORDER.indexOf(a.agent) - AGENT_ORDER.indexOf(b.agent),
  );
  const allPassed = jobResults.every((result) => result.error === null && result.pass);
  return { rows, totals, failures, allPassed };
}

/** The printed report: the table, the TOTAL line and the failure reasons. */
export function formatReport(summary) {
  const lines = [];
  const caseWidth = Math.max('case'.length, ...summary.rows.map((r) => r.case.length));
  const agentWidth = Math.max('agent'.length, ...summary.rows.map((r) => r.agent.length));
  lines.push(`${'case'.padEnd(caseWidth)}  ${'agent'.padEnd(agentWidth)}  pass`);
  for (const row of summary.rows) {
    const errPart = row.error > 0 ? `  ERR ${row.error}` : '';
    lines.push(`${row.case.padEnd(caseWidth)}  ${row.agent.padEnd(agentWidth)}  ${row.pass}/${row.n}${errPart}`);
  }
  const agents = AGENT_ORDER.filter((agent) => summary.totals.has(agent));
  const totalParts = agents.map((agent) => {
    const total = summary.totals.get(agent);
    return `${agent} ${total.pass}/${total.n}`;
  });
  lines.push('');
  lines.push(`TOTAL ${totalParts.join('  ')}`);
  if (summary.failures.length > 0) {
    lines.push('');
    lines.push('failures:');
    for (const failure of summary.failures) {
      const runPart = failure.run === null ? '' : ` run ${failure.run}`;
      lines.push(`  ${failure.case} ${failure.agent}${runPart}: ${failure.reason.slice(0, REASON_WIDTH)}`);
    }
  }
  return lines.join('\n');
}

function firstNonEmptyLine(text) {
  return text.split('\n').map((line) => line.trim()).find((line) => line !== '') ?? '';
}

/**
 * Runs the core purity check synchronously. Resolves to { pass, summary, hits }: pass is true
 * when the check exits 0; summary is its "purity: ..." line (or the reason it did not finish);
 * hits holds at most PURITY_HIT_LINES of its hit lines.
 */
export function runPurity({ runner = PURITY_RUNNER } = {}) {
  const child = spawnSync(process.execPath, [runner], { encoding: 'utf8' });
  const stdout = child.stdout ?? '';
  const lines = stdout.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '');
  const summaryLine = lines.find((line) => line.startsWith('purity:'));
  const hitLines = lines.filter((line) => !line.startsWith('purity:'));
  const pass = child.status === 0;
  let summary = summaryLine;
  if (summary === undefined) {
    const reason = child.error ? child.error.message : firstNonEmptyLine(child.stderr ?? '');
    summary = `purity: did not finish (${reason === '' ? `exit ${child.status}` : reason})`;
  }
  return { pass, summary, hits: pass ? [] : hitLines.slice(0, PURITY_HIT_LINES) };
}

/**
 * The summary with the core-purity row added first. A failed check adds its hit lines to the
 * failures (or its summary when it has none). The purity row is not counted in the TOTAL line.
 */
export function addPurityRow(summary, purity) {
  const row = { case: PURITY_CASE, agent: '-', pass: purity.pass ? 1 : 0, fail: purity.pass ? 0 : 1, error: 0, n: 1 };
  const reasons = purity.pass ? [] : purity.hits.length > 0 ? purity.hits : [purity.summary];
  const failures = reasons.map((reason) => ({ case: PURITY_CASE, agent: '-', run: null, reason }));
  return {
    rows: [row, ...summary.rows],
    totals: summary.totals,
    failures: [...failures, ...summary.failures],
    allPassed: summary.allPassed && purity.pass,
  };
}

function positiveInt(name, value) {
  if (value === undefined || !/^[1-9]\d*$/.test(value)) throw new UsageError(`${name} needs a positive integer`);
  return Number(value);
}

/** Parses the command line. Throws UsageError on anything it does not accept. */
export function parseArgs(argv) {
  const opts = {
    agent: 'claude',
    runs: 1,
    parallel: 8,
    withAudit: false,
    withWorld: false,
    withAtlas: false,
    withMiniatures: false,
    noPurity: false,
    only: null,
    model: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      return next;
    };
    if (arg === '--agent') {
      opts.agent = value();
      if (opts.agent === 'codex') throw new UsageError('codex is no longer a test agent: use --agent claude');
      if (!AGENT_SETS.has(opts.agent)) throw new UsageError('--agent must be claude');
    } else if (arg === '--runs') {
      opts.runs = positiveInt('--runs', value());
    } else if (arg === '--parallel') {
      opts.parallel = positiveInt('--parallel', value());
    } else if (arg === '--with-audit') {
      opts.withAudit = true;
    } else if (arg === '--with-world') {
      opts.withWorld = true;
    } else if (arg === '--with-atlas') {
      opts.withAtlas = true;
    } else if (arg === '--with-miniatures') {
      opts.withMiniatures = true;
    } else if (arg === '--no-purity') {
      opts.noPurity = true;
    } else if (arg === '--only') {
      opts.only = value();
    } else if (arg === '--model') {
      opts.model = value();
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown option ${arg}`);
    } else {
      throw new UsageError(`unexpected argument ${arg}`);
    }
  }
  return opts;
}

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(`run-suite: ${err.message}\n${USAGE}`);
    return 2;
  }
  let purity = null;
  if (!opts.noPurity) {
    purity = runPurity();
    console.log(purity.summary);
  }
  const agents = AGENT_SETS.get(opts.agent);
  const skippedWorld = skippedWorldCases({ casesRoot: CASES_ROOT, only: opts.only, withWorld: opts.withWorld });
  if (skippedWorld.length > 0) {
    console.error(`run-suite: ${skippedWorld.join(', ')} need --with-world; not run`);
  }
  const skippedAtlas = skippedAtlasCases({ casesRoot: CASES_ROOT, only: opts.only, withAtlas: opts.withAtlas });
  if (skippedAtlas.length > 0) {
    console.error(`run-suite: ${skippedAtlas.join(', ')} need --with-atlas; not run`);
  }
  const skippedMiniatures = skippedMiniatureCases({ casesRoot: CASES_ROOT, only: opts.only, withMiniatures: opts.withMiniatures });
  if (skippedMiniatures.length > 0) {
    console.error(`run-suite: ${skippedMiniatures.join(', ')} need --with-miniatures; not run`);
  }
  const jobs = planJobs({
    casesRoot: CASES_ROOT,
    agents,
    runs: opts.runs,
    withAudit: opts.withAudit,
    withWorld: opts.withWorld,
    withAtlas: opts.withAtlas,
    withMiniatures: opts.withMiniatures,
    only: opts.only,
  });
  if (jobs.length === 0) {
    console.error('run-suite: no cases match');
    return 2;
  }
  console.error(`run-suite: ${jobs.length} job(s), up to ${opts.parallel} at a time`);
  const results = await runPool(jobs, opts.parallel, (job) => runJob(job, { model: opts.model }));
  let summary = summarize(results);
  if (purity !== null) summary = addPurityRow(summary, purity);
  console.log(formatReport(summary));
  return summary.allPassed ? 0 : 1;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`run-suite: ${err.message}`);
      process.exitCode = 2;
    },
  );
}
