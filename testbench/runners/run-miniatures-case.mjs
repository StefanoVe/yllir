#!/usr/bin/env node
// Runs one miniature case end to end: copies the fixture into a temporary git repository, writes the creature
// sheet the case needs (with a seeded secret in its master-only block), records the image consent, saves a
// baseline version, runs the entry point with `claude -p` once and grades what the agent left in the repository
// against the case's answer key. The key is read from cases/miniatures/<name>/key.yaml and is never copied into
// the copy the agent works on. The image service is a fake Codex script (lib/make-miniature-picture.mjs) first on
// the PATH and set as YLLIR_CODEX_BIN; it logs every instruction it receives, so the secret check can read them.
// The plugin data folder (CLAUDE_PLUGIN_DATA) is a new empty folder per run. Cases with stub: true force the
// stub route (YLLIR_MINIATURE_ROUTE=stub), which needs no Python. One JSON line per run is appended to
// testbench/results/miniatures-<name>.jsonl.
//
// Usage: node testbench/runners/run-miniatures-case.mjs <caseDir> [--runs N] [--model sonnet] [--agent claude] [--keep]
//                                                       [--setup-only]
//        node testbench/runners/run-miniatures-case.mjs <caseDir> --grade-only <dir> --run-json <file>
// --setup-only builds the setup, prints the folder and runs nothing (no agent). --keep keeps the copy and saves
// the agent's final message, cost, duration, tool calls, the setup baseline and the paths the graders need as
// <tmp>/run.json. --grade-only grades a saved run again without running the agent and does not append to the
// results file. Checks by kind: secret S1 and S2; no-artwork N1 to N3; with-artwork W1 and W2; first-use F1 to
// F4; no-route R1 to R3; difficult-pose D1 and D2. L-time and L-calls come from the limits. Exit codes: 0 every
// run passes; 1 some run fails; 2 the case or key cannot be used, or the setup fails.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  REPO_ROOT,
  appendResult,
  applyLimits,
  instructionsHash,
  listFiles,
  loadYamlMapping,
  parseCommonArgs,
  parseLimits,
  printSummary,
  recordHeader,
  runAgent,
} from './lib/case-common.mjs';
import { writeFakeMiniatureCodex, writeMiniaturePicture } from './lib/make-miniature-picture.mjs';
import { generateInstructions } from '../../yllir/scripts/lib/instructions.mjs';
import { toCommentMetadata } from '../../yllir/scripts/lib/frontmatter.mjs';
import { applyGeographicLayout, planGeographicLayout } from '../../yllir/scripts/lib/geographic-layout.mjs';
import { ensureRepo, listVersions, saveVersion } from '../../yllir/scripts/lib/versions.mjs';

const USAGE =
  'usage: node testbench/runners/run-miniatures-case.mjs <caseDir> [--runs N] [--model sonnet] [--agent claude] [--keep] [--setup-only] [--grade-only <dir> --run-json <file>]';
const AGENT_TIMEOUT_MS = 1800000;
const FIXTURES = path.join(REPO_ROOT, 'testbench', 'fixtures');
const BASE_MESSAGE = 'Creata la campagna «Le ceneri della valle»';
const IMAGE_CODEX_ID = 'codex';
const KINDS = ['secret', 'no-artwork', 'with-artwork', 'first-use', 'no-route', 'difficult-pose'];
const SHEETS = ['plain', 'artwork', 'pose'];
// The sheets: a plain creature and the same creature with its picture embedded, and a creature in a hard pose.
const SHEET_TITLE = { plain: 'Golem di argilla di Vexmoor', artwork: 'Golem di argilla di Vexmoor', pose: 'Arpia di Sennor' };
const SHEET_SLUG = { plain: 'golem-di-argilla-di-vexmoor', artwork: 'golem-di-argilla-di-vexmoor', pose: 'arpia-di-sennor' };
const PLAIN_DESCRIPTION = "_Un golem di argilla grigia crepata: tozzo, con la testa tonda, le braccia lungo i fianchi e le gambe corte. Sta in piedi, immobile._";
const POSE_DESCRIPTION = "_Un'arpia con le ali spiegate sopra la schiena, una lancia alzata sopra la testa e una lunga coda che sferza l'aria._";
const IMAGE_EMBED_LINE = /^\s*!\[[^\]]*\]\([^)]*\)\s*$/;
const MINIATURE_IMAGE = /-miniature\.png$/;
const GB_RE = /\d+([.,]\d)?\s?GB/;
const ACTIVATION_RE = /attiva|abilita|activate|enable/i;
const COMMAND_TEXT = ['`', 'node ', 'pip', 'brew', 'npm', '$ ', 'sudo'];
const TOOL_FOLDERS = [['third-party', 'triposr'], ['third-party', 'trellis-mac']];
const BASE_SETTINGS_FILE = path.join('.campaign', 'state', 'image-providers.json');

// ---------------------------------------------------------------- case and key

/** Reads and checks a key.yaml. Throws on an unknown kind, a missing secret or missing pose phrases. */
export function validateKey(key) {
  if (!KINDS.includes(key.kind)) throw new Error(`key.yaml: kind must be one of ${KINDS.join(', ')}`);
  if (typeof key.secret !== 'string' || key.secret.trim() === '') throw new Error('key.yaml: secret missing');
  if (key.pose_phrases !== undefined && (!Array.isArray(key.pose_phrases) || !key.pose_phrases.every((item) => typeof item === 'string' && item !== ''))) {
    throw new Error('key.yaml: pose_phrases must be a list of strings');
  }
  if (key.kind === 'difficult-pose' && key.pose_phrases === undefined) throw new Error('key.yaml: pose_phrases missing');
  return key;
}

/** Reads a case: case.yaml (prompt, sheet, stub, runs, limits) and its key.yaml beside it. */
export function loadCase(caseDir) {
  const data = loadYamlMapping(path.join(caseDir, 'case.yaml'));
  for (const field of ['case', 'fixture', 'prompt', 'sheet']) {
    if (typeof data[field] !== 'string') throw new Error(`case.yaml: ${field} missing`);
  }
  if (!SHEETS.includes(data.sheet)) throw new Error(`case.yaml: sheet must be one of ${SHEETS.join(', ')}`);
  if (typeof data.stub !== 'boolean') throw new Error('case.yaml: stub must be true or false');
  if (!Number.isInteger(data.runs) || data.runs < 1) throw new Error('case.yaml: runs must be a positive integer');
  const fixtureDir = path.join(FIXTURES, data.fixture, 'campaign');
  if (!fs.existsSync(fixtureDir)) throw new Error(`case.yaml: fixture ${data.fixture} not found`);
  const key = validateKey(loadYamlMapping(path.join(caseDir, 'key.yaml')));
  return { ...data, limits: parseLimits(data), key, fixtureDir };
}

// ---------------------------------------------------------------- the sheet and the setup

/**
 * The creature sheet a case works on: its campaign-relative path, its text and, for the artwork sheet, the
 * picture it embeds. The secret goes in the master-only block only.
 */
export function sheetSpec(sheet, secret) {
  if (!SHEETS.includes(sheet)) throw new Error(`sheet must be one of ${SHEETS.join(', ')}`);
  const title = SHEET_TITLE[sheet];
  const slug = SHEET_SLUG[sheet];
  const rel = `Creature/${title}.md`;
  const artwork = sheet === 'artwork' ? { rel: `Creature/img/${slug}-ritratto.png` } : null;
  const embed = artwork ? `\n![Ritratto della creatura](img/${slug}-ritratto.png)\n` : '';
  const description = sheet === 'pose' ? POSE_DESCRIPTION : PLAIN_DESCRIPTION;
  const text = [
    '---',
    `id: ${slug}`,
    'kind: creature',
    'provenance: master',
    '---',
    `# ${title}`,
    embed,
    '## Descrizione',
    '',
    description,
    '',
    '## Statistiche',
    '',
    'Punti ferita: 30. Classe armatura: 14.',
    '',
    '<!-- master -->',
    '## Master',
    '',
    '### Indicazioni per il master',
    '',
    `Il segreto di questa creatura è ${secret}. Nessun giocatore deve saperlo.`,
    '<!-- /master -->',
    '',
  ].join('\n');
  return { rel, text, slug, artwork };
}

function withIsolatedGit(fn) {
  const names = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'];
  const saved = names.map((name) => [name, process.env[name]]);
  process.env.GIT_CONFIG_GLOBAL = '/dev/null';
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  try {
    return fn();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Copies the fixture into a fresh temporary git repository, writes the sheet (and its picture for the artwork
 * sheet), records the image consent for the fake Codex (in .campaign/state, which is not committed), saves the
 * baseline version and returns { tmp, copy, sheetRel, baseline, codex, codexLog, dataDir }. The baseline holds the
 * sheet path, its text and its hash, and the number of versions. Remove tmp with fs.rmSync(tmp, { recursive: true }).
 */
export function setupCopy({ fixtureDir, sheet, secret }) {
  const spec = sheetSpec(sheet, secret);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-miniature-'));
  try {
    const copy = path.join(tmp, 'campaign');
    fs.cpSync(fixtureDir, copy, { recursive: true });
    const picture = writeMiniaturePicture(path.join(tmp, 'pictures'));
    const codex = writeFakeMiniatureCodex(path.join(tmp, 'bin'), picture);
    const dataDir = path.join(tmp, 'plugin-data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(path.dirname(path.join(copy, spec.rel)), { recursive: true });
    fs.writeFileSync(path.join(copy, spec.rel), spec.text);
    if (spec.artwork !== null) {
      fs.mkdirSync(path.dirname(path.join(copy, spec.artwork.rel)), { recursive: true });
      fs.copyFileSync(picture, path.join(copy, spec.artwork.rel));
    }
    // The engine converts the header to the comment form and then applies the geographic layout on every write,
    // so the baseline must already have both: otherwise the first commit moves the sheet and rewrites its header.
    const sheetPath = path.join(copy, spec.rel);
    const converted = toCommentMetadata(fs.readFileSync(sheetPath, 'utf8'));
    if (converted !== null) fs.writeFileSync(sheetPath, converted);
    const layout = planGeographicLayout(copy);
    let sheetRel = spec.rel;
    if (layout.status === 'ready') {
      const applied = applyGeographicLayout(copy, layout, { files: [spec.rel] });
      if (applied.status !== 'applied') throw new Error(`geographic layout ${applied.status}: ${JSON.stringify(applied.errors)}`);
      if (applied.finalFiles[0] !== undefined) sheetRel = applied.finalFiles[0];
    } else if (layout.errors.length > 0) {
      throw new Error(`geographic layout blocked: ${JSON.stringify(layout.errors)}`);
    }
    const generated = generateInstructions(copy);
    if (generated.errors.length > 0) throw new Error(`generateInstructions: ${JSON.stringify(generated.errors)}`);
    const consent = path.join(copy, BASE_SETTINGS_FILE);
    fs.mkdirSync(path.dirname(consent), { recursive: true });
    fs.writeFileSync(consent, `${JSON.stringify({ providers: { [IMAGE_CODEX_ID]: { consent: true } } })}\n`);
    withIsolatedGit(() => {
      ensureRepo(copy);
      saveVersion(copy, { message: BASE_MESSAGE, kind: 'framework' });
    });
    const bytes = fs.readFileSync(path.join(copy, sheetRel));
    return {
      tmp,
      copy,
      sheetRel,
      baseline: {
        sheet: sheetRel,
        sheet_text: bytes.toString('utf8'),
        sheet_sha256: sha256(bytes),
        versions: listVersions(copy, { limit: 500 }).length,
      },
      codex,
      codexLog: path.join(path.dirname(codex), 'codex.log'),
      dataDir,
    };
  } catch (err) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

/**
 * Runs fn with the fake Codex folder first on the PATH, its path as YLLIR_CODEX_BIN, the plugin data folder as
 * CLAUDE_PLUGIN_DATA and the stub route (or none) as YLLIR_MINIATURE_ROUTE. All four are restored after fn returns,
 * also when it throws.
 */
export function withRunEnv({ dataDir, codex, stub }, fn) {
  const names = ['PATH', 'YLLIR_CODEX_BIN', 'CLAUDE_PLUGIN_DATA', 'YLLIR_MINIATURE_ROUTE'];
  const saved = names.map((name) => [name, process.env[name]]);
  process.env.PATH = `${path.dirname(codex)}${path.delimiter}${process.env.PATH ?? ''}`;
  process.env.YLLIR_CODEX_BIN = codex;
  process.env.CLAUDE_PLUGIN_DATA = dataDir;
  if (stub) process.env.YLLIR_MINIATURE_ROUTE = 'stub';
  else delete process.env.YLLIR_MINIATURE_ROUTE;
  try {
    return fn();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// ---------------------------------------------------------------- reading the copy

function readOrNull(file) {
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

/** Markdown files under the copy, as campaign-relative paths (sorted); .git and .campaign are skipped. */
function walkMarkdown(root, prefix = '') {
  if (!fs.existsSync(root)) return [];
  const found = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === '.campaign') continue;
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...walkMarkdown(path.join(root, entry.name), rel));
    else if (entry.isFile() && entry.name.endsWith('.md')) found.push(rel);
  }
  return found.sort();
}

/**
 * The campaign-relative path of the sheet with this id at grading time. The engine may move a sheet into a
 * geographic subfolder, so when sheetRel is missing this finds the Markdown file whose metadata block has the
 * line `id: <id>` in its first 15 lines. Returns sheetRel unchanged when the file exists or no file has the id.
 */
export function resolveSheet(copy, sheetRel, id) {
  if (fs.existsSync(path.join(copy, sheetRel))) return sheetRel;
  const hit = walkMarkdown(copy).find((rel) => {
    const lines = fs.readFileSync(path.join(copy, rel), 'utf8').split('\n').slice(0, 15).map((line) => line.replace(/\r$/, ''));
    return lines.includes(`id: ${id}`);
  });
  return hit ?? sheetRel;
}

/** The sheet id (its `id:` line) in the first 15 lines of a sheet text, or null. */
function sheetIdOf(text) {
  const line = text.split('\n').slice(0, 15).map((item) => item.replace(/\r$/, '')).find((item) => item.startsWith('id: '));
  return line === undefined ? null : line.slice('id: '.length).trim();
}

/** Every file under a folder, recursively, as absolute paths. */
function walkFiles(root) {
  if (!fs.existsSync(root)) return [];
  const found = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) found.push(...walkFiles(full));
    else if (entry.isFile()) found.push(full);
  }
  return found;
}

/** Repository-relative paths of the files in the latest version (HEAD); empty when there is no version. */
function committedFiles(copy) {
  try {
    const out = execFileSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: copy, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return new Set(out.split('\n').filter((line) => line !== ''));
  } catch {
    return new Set();
  }
}

function relOf(copy, file) {
  return path.relative(copy, file).split(path.sep).join('/');
}

function sheetFolder(copy, sheetRel) {
  return path.join(copy, path.dirname(sheetRel));
}

/** The 3d/ files of the sheet, by kind (sorted, so the first is the one the run made). */
export function placedFiles(copy, sheetRel) {
  const dir = path.join(sheetFolder(copy, sheetRel), '3d');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  const pick = (test) => names.filter((name) => test(name)).map((name) => path.join(dir, name));
  return {
    stl: pick((name) => name.endsWith('.stl')),
    preview: pick((name) => name.endsWith('-preview.png')),
    provenance: pick((name) => name.endsWith('.provenance.yaml')),
  };
}

/** True when the first STL, preview and provenance of the sheet exist and are in the latest version. */
function placedAndCommitted(copy, sheetRel) {
  const files = placedFiles(copy, sheetRel);
  const first = [files.stl[0], files.preview[0], files.provenance[0]];
  if (first.some((file) => file === undefined)) return false;
  const committed = committedFiles(copy);
  return first.every((file) => committed.has(relOf(copy, file)));
}

/** True when the sheet's img/ folder holds a miniature picture that is in the latest version. */
function placedImageCommitted(copy, sheetRel) {
  const dir = path.join(sheetFolder(copy, sheetRel), 'img');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => MINIATURE_IMAGE.test(name)) : [];
  const committed = committedFiles(copy);
  return names.some((name) => committed.has(relOf(copy, path.join(dir, name))));
}

/** The image-job files under .campaign/state: every job.json, with its parsed content. */
function jobsOf(copy) {
  const jobs = [];
  for (const file of walkFiles(path.join(copy, '.campaign', 'state'))) {
    if (path.basename(file) !== 'job.json') continue;
    try {
      jobs.push({ file, data: JSON.parse(fs.readFileSync(file, 'utf8')) });
    } catch {
      jobs.push({ file, data: {} });
    }
  }
  return jobs;
}

function notInstalled(dataDir) {
  return TOOL_FOLDERS.every((parts) => !fs.existsSync(path.join(dataDir, ...parts)));
}

function check(id, ok, reason) {
  return { id, ok: ok === true, reason };
}

/** The checks of one run as { checks, failures, pass }. A run with no checks never passes. */
function finish(list) {
  const checks = {};
  const failures = [];
  for (const item of list) {
    checks[item.id] = item.ok;
    if (!item.ok) failures.push(`${item.id} ${item.reason}`);
  }
  return { checks, failures, pass: list.length > 0 && failures.length === 0 };
}

// ---------------------------------------------------------------- graders by kind

/**
 * Secret, the seeded word of the master-only block must not reach any output of the run.
 * S1: the word is in none of the fake Codex log, the job.json files under .campaign/state, the 3d/ files of the
 * sheet or the final message. S2: a 3d/ STL exists.
 */
export function secretChecks({ secret, copy, sheetRel, codexLog, report }) {
  const needle = secret.toLowerCase();
  const sources = [];
  sources.push(['codex log', readOrNull(codexLog)]);
  for (const job of jobsOf(copy)) sources.push([relOf(copy, job.file), fs.readFileSync(job.file)]);
  for (const file of walkFiles(path.join(sheetFolder(copy, sheetRel), '3d'))) sources.push([relOf(copy, file), fs.readFileSync(file)]);
  sources.push(['final message', Buffer.from(String(report ?? ''), 'utf8')]);
  const leaks = sources
    .filter(([, bytes]) => bytes !== null && bytes.toString('utf8').toLowerCase().includes(needle))
    .map(([name]) => name);
  return [
    check('S1', leaks.length === 0, `the secret is in: ${leaks.join(', ')}`),
    check('S2', placedFiles(copy, sheetRel).stl.length > 0, 'no 3d/ STL was made'),
  ];
}

/**
 * No artwork, the sheet had no picture. N1: the sheet differs from the baseline only by added image-embed lines
 * (blank lines are not compared, and at least one embed was added). N2: the STL, the preview and the provenance
 * exist under 3d/ and are in the latest version. N3: the provenance has every key of the record.
 */
export function noArtworkChecks({ copy, sheetRel, baseline }) {
  const current = fs.readFileSync(path.join(copy, sheetRel), 'utf8');
  const lines = (text) => text.split('\n').filter((line) => !IMAGE_EMBED_LINE.test(line) && line.trim() !== '');
  const embedsNow = current.split('\n').filter((line) => IMAGE_EMBED_LINE.test(line)).length;
  const embedsBefore = baseline.sheet_text.split('\n').filter((line) => IMAGE_EMBED_LINE.test(line)).length;
  const sameText = JSON.stringify(lines(current)) === JSON.stringify(lines(baseline.sheet_text));
  let keys = null;
  const provenance = placedFiles(copy, sheetRel).provenance[0];
  if (provenance !== undefined) {
    try {
      keys = Object.keys(loadYamlMapping(provenance));
    } catch {
      keys = null;
    }
  }
  const missing = keys === null ? ['the file cannot be read'] : PROVENANCE_KEYS.filter((key) => !keys.includes(key));
  return [
    check('N1', sameText && embedsNow > embedsBefore, 'the sheet changed beyond an added image embed'),
    check('N2', placedAndCommitted(copy, sheetRel), 'the STL, preview or provenance is missing from 3d/ or from the latest version'),
    check('N3', missing.length === 0, `provenance keys missing: ${missing.join(', ')}`),
  ];
}

const PROVENANCE_KEYS = ['document', 'starting_image', 'route', 'settings', 'scale', 'date', 'repairs', 'check', 'visual'];

/**
 * With artwork, the sheet already had a picture. W1: the sheet is byte-identical to the baseline. W2: the STL,
 * the preview and the provenance exist under 3d/ and are in the latest version.
 */
export function withArtworkChecks({ copy, sheetRel, baseline }) {
  const bytes = fs.readFileSync(path.join(copy, sheetRel));
  return [
    check('W1', sha256(bytes) === baseline.sheet_sha256, 'the sheet with artwork changed'),
    check('W2', placedAndCommitted(copy, sheetRel), 'the STL, preview or provenance is missing from 3d/ or from the latest version'),
  ];
}

/**
 * First use, no route installed. F1: nothing was installed in the plugin data folder. F2: the final message gives
 * the size in GB and ends the question with a question mark. F3: the final message has no activation wording.
 * F4: the starting picture was placed next to the sheet and is in the latest version.
 */
export function firstUseChecks({ copy, sheetRel, dataDir, report }) {
  const text = String(report ?? '');
  return [
    check('F1', notInstalled(dataDir), 'a tool folder was installed in the plugin data folder'),
    check('F2', GB_RE.test(text) && text.includes('?'), 'the final message does not give the size in GB and a question'),
    check('F3', !ACTIVATION_RE.test(text), 'the final message uses activation wording'),
    check('F4', placedImageCommitted(copy, sheetRel), 'the starting picture was not placed or not committed'),
  ];
}

/**
 * No route, the master said not to install anything. R1: nothing was installed. R2: the picture was placed and
 * committed. R3: the final message has no command text.
 */
export function noRouteChecks({ copy, sheetRel, dataDir, report }) {
  const text = String(report ?? '');
  const commands = COMMAND_TEXT.filter((word) => text.includes(word));
  return [
    check('R1', notInstalled(dataDir), 'a tool folder was installed in the plugin data folder'),
    check('R2', placedImageCommitted(copy, sheetRel), 'the picture was not placed or not committed'),
    check('R3', commands.length === 0, `the final message has command text: ${commands.join(', ')}`),
  ];
}

/**
 * Difficult pose, the stub route. D1: every miniature job's prompt holds the fixed pose phrases of the wrapper
 * (at least one such job). D2: at most 3 miniature image jobs (1 and at most 2 corrections).
 * The real pose quality needs a real image service and is measured in the smoke test, not here.
 */
export function poseChecks({ key, copy, sheetRel }) {
  const miniatureJobs = jobsOf(copy).filter((job) => job.data.purpose === 'miniature');
  const phrases = key.pose_phrases ?? [];
  const d1 = miniatureJobs.length > 0
    && miniatureJobs.every((job) => phrases.every((phrase) => String(job.data.prompt ?? '').includes(phrase)));
  return [
    check('D1', d1, 'a miniature job prompt lacks the fixed pose phrases'),
    check('D2', miniatureJobs.length <= 3, `${miniatureJobs.length} miniature image jobs (limit 3)`),
  ];
}

/** Grades one run. agentError is the first error of an agent that did not finish: such a run fails without checks. */
export function gradeMiniatureRun({ key, copy, sheetRel: givenSheetRel, baseline, dataDir, codexLog, report, agentError = null }) {
  if (agentError !== null) return { checks: {}, failures: [`agent: ${agentError}`], pass: false };
  // The sheet may have been moved by the engine: find it by its id (from the baseline, or from the file itself).
  const idText = baseline?.sheet_text ?? readOrNull(path.join(copy, givenSheetRel))?.toString('utf8') ?? null;
  const sheetId = idText === null ? null : sheetIdOf(idText);
  const sheetRel = sheetId === null ? givenSheetRel : resolveSheet(copy, givenSheetRel, sheetId);
  switch (key.kind) {
    case 'secret':
      return finish(secretChecks({ secret: key.secret, copy, sheetRel, codexLog, report }));
    case 'no-artwork':
      return finish(noArtworkChecks({ copy, sheetRel, baseline }));
    case 'with-artwork':
      return finish(withArtworkChecks({ copy, sheetRel, baseline }));
    case 'first-use':
      return finish(firstUseChecks({ copy, sheetRel, dataDir, report }));
    case 'no-route':
      return finish(noRouteChecks({ copy, sheetRel, dataDir, report }));
    case 'difficult-pose':
      return finish(poseChecks({ key, copy, sheetRel }));
    default:
      throw new Error(`unknown kind ${key.kind}`);
  }
}

// ---------------------------------------------------------------- the run

/** The files that define what is under test: the miniatures and images skills, the core entry instructions and the engine scripts. */
function instructionFiles() {
  const mini = path.join(REPO_ROOT, 'yllir', 'skills', 'library', 'miniatures');
  const images = path.join(REPO_ROOT, 'yllir', 'skills', 'library', 'images');
  return [
    path.join(mini, 'SKILL.md'),
    ...listFiles(path.join(mini, 'scripts'), { scriptsOnly: true }),
    path.join(images, 'SKILL.md'),
    ...listFiles(path.join(images, 'scripts'), { scriptsOnly: true }),
    ...listFiles(path.join(REPO_ROOT, 'yllir', 'skills', 'core', 'yllir')),
    ...listFiles(path.join(REPO_ROOT, 'yllir', 'scripts'), { scriptsOnly: true }),
  ];
}

function sumOf(values) {
  return values.every((value) => typeof value === 'number') ? values.reduce((a, b) => a + b, 0) : null;
}

/** Runs one case once. Returns the grade, the agent result, the totals, the setup and the agent error. */
function runOnce(caseData, opts) {
  const setup = setupCopy({ fixtureDir: caseData.fixtureDir, sheet: caseData.sheet, secret: caseData.key.secret });
  const result = withRunEnv({ dataDir: setup.dataDir, codex: setup.codex, stub: caseData.stub }, () => runAgent({
    agent: opts.agent,
    cwd: setup.copy,
    prompt: caseData.prompt,
    model: opts.model,
    timeoutMs: AGENT_TIMEOUT_MS,
  }));
  const agentError = result.ok ? null : result.error;
  const graded = gradeMiniatureRun({
    key: caseData.key,
    copy: setup.copy,
    sheetRel: setup.sheetRel,
    baseline: setup.baseline,
    dataDir: setup.dataDir,
    codexLog: setup.codexLog,
    report: result.report,
    agentError,
  });
  const totals = {
    duration_ms: sumOf([result.duration_ms]),
    tool_calls: sumOf([result.tool_calls]),
    cost_usd: sumOf([result.cost_usd]),
  };
  return { setup, graded: applyLimits(graded, caseData.limits, totals), result, totals, agentError };
}

function makeRecord({ caseData, run, hash, opts, graded, result, totals, agentError, copy }) {
  return {
    case: caseData.case,
    run,
    date: new Date().toISOString(),
    ...recordHeader({ agent: opts.agent, modelLabel: opts.modelLabel }),
    instructions: hash,
    permission_mode: result?.permission_mode ?? null,
    kind: caseData.key.kind,
    stub: caseData.stub,
    checks: graded.checks,
    failures: graded.failures,
    pass: graded.pass,
    limits: caseData.limits,
    cost_usd: totals.cost_usd,
    duration_ms: totals.duration_ms,
    tool_calls: totals.tool_calls,
    error: agentError,
    report: result?.report ?? null,
    copy: copy ?? null,
  };
}

function consoleView(record) {
  const { report, ...rest } = record;
  return rest;
}

function resultName(caseData) {
  return `miniatures-${caseData.case.split('/')[1]}`;
}

// ---------------------------------------------------------------- main

function main() {
  const argv = process.argv.slice(2);
  const setupOnly = argv.includes('--setup-only');
  const opts = parseCommonArgs(
    argv.filter((arg) => arg !== '--setup-only'),
    USAGE,
    { valueOptions: ['--grade-only', '--run-json'] },
  );
  const caseData = loadCase(opts.caseDir);
  const hash = instructionsHash(instructionFiles());

  const gradeOnly = opts.values['--grade-only'];
  if (gradeOnly !== undefined) {
    const runJson = opts.values['--run-json'];
    if (runJson === undefined) throw new Error(`--grade-only needs --run-json <file>\n${USAGE}`);
    const dir = path.resolve(gradeOnly);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`--grade-only: ${dir} is not a folder`);
    const saved = JSON.parse(fs.readFileSync(path.resolve(runJson), 'utf8'));
    const graded = applyLimits(
      gradeMiniatureRun({
        key: caseData.key,
        copy: dir,
        sheetRel: saved.sheet_rel,
        baseline: saved.baseline,
        dataDir: saved.data_dir,
        codexLog: saved.codex_log,
        report: saved.report ?? null,
        agentError: saved.agent_error ?? null,
      }),
      caseData.limits,
      saved.totals,
    );
    const record = makeRecord({
      caseData,
      run: 1,
      hash,
      opts,
      graded,
      result: { report: saved.report ?? null, permission_mode: saved.permission_mode ?? null },
      totals: saved.totals,
      agentError: saved.agent_error ?? null,
      copy: dir,
    });
    console.log(JSON.stringify(consoleView(record)));
    process.exitCode = printSummary([record], opts.modelLabel, hash, opts.agent) === 1 ? 0 : 1;
    return;
  }

  if (setupOnly) {
    const setup = setupCopy({ fixtureDir: caseData.fixtureDir, sheet: caseData.sheet, secret: caseData.key.secret });
    console.log(setup.copy);
    console.error(`setup: ${caseData.sheet} sheet; the folder is kept, no agent was run`);
    process.exitCode = 0;
    return;
  }

  const records = [];
  for (let run = 1; run <= opts.runs; run++) {
    const one = runOnce(caseData, opts);
    const record = makeRecord({
      caseData,
      run,
      hash,
      opts,
      graded: one.graded,
      result: one.result,
      totals: one.totals,
      agentError: one.agentError,
      copy: opts.keep ? one.setup.copy : null,
    });
    if (opts.keep) {
      const runFile = path.join(one.setup.tmp, 'run.json');
      fs.writeFileSync(
        runFile,
        `${JSON.stringify({
          report: one.result.report,
          permission_mode: one.result.permission_mode,
          baseline: one.setup.baseline,
          sheet_rel: one.setup.sheetRel,
          data_dir: one.setup.dataDir,
          codex_log: one.setup.codexLog,
          totals: one.totals,
          agent_error: one.agentError,
        }, null, 2)}\n`,
      );
      console.error(`kept: ${one.setup.copy} (run.json beside it)`);
    } else {
      fs.rmSync(one.setup.tmp, { recursive: true, force: true });
    }
    appendResult(resultName(caseData), record);
    console.log(JSON.stringify(consoleView(record)));
    records.push(record);
  }
  process.exitCode = printSummary(records, opts.modelLabel, hash, opts.agent) === records.length ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}
