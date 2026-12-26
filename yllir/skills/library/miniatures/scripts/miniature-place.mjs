#!/usr/bin/env node
// Places a checked miniature job under its sheet folder: 3d/<slug>.stl, 3d/<slug>-preview.png
// and 3d/<slug>.provenance.yaml, with a numbered slug when the name is taken. Nothing is
// ever overwritten. Pure Node, deterministic.
// Usage: node miniature-place.mjs <campaignRoot> --job <id> --review "<sentence>"
//          [--from-sheet "<trait>"]... [--artistic "<trait>"]... [--back-inferred yes|no]
//          [--accept-after-told]
// Output: result ok (stl, preview, provenance, name) or result refused (error, message).
// Exit codes: 0 placed, 1 refused, 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';

const USAGE = 'usage: node miniature-place.mjs <campaignRoot> --job <id> --review "<sentence>" '
  + '[--from-sheet "<trait>"]... [--artistic "<trait>"]... [--back-inferred yes|no] [--accept-after-told]';

const JOB_FILES = ['job.json', 'prepared.stl', 'preview.png', 'prepare.json', 'check.json'];

function parseArgs(argv) {
  const opts = {
    root: null, job: null, review: null, fromSheet: [], artistic: [],
    backInferred: false, acceptAfterTold: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--accept-after-told') {
      opts.acceptAfterTold = true;
    } else if (['--job', '--review', '--from-sheet', '--artistic', '--back-inferred'].includes(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value === '') return null;
      i++;
      if (arg === '--job') opts.job = value;
      else if (arg === '--review') opts.review = value;
      else if (arg === '--from-sheet') opts.fromSheet.push(value);
      else if (arg === '--artistic') opts.artistic.push(value);
      else if (value === 'yes' || value === 'no') opts.backInferred = value === 'yes';
      else return null;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null || opts.job === null || opts.review === null) return null;
  return opts;
}

function refused(error, message) {
  return { result: 'refused', error, message };
}

/** Campaign-relative path with forward slashes. */
function toPosix(file) {
  return file.split(path.sep).join('/');
}

/** Reads a JSON file, or returns null when it is missing or not valid JSON. */
function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The plain English repair list built from prepare.json (data-model Provenance). */
function repairsFrom(prepare) {
  const repairs = [];
  const removed = Array.isArray(prepare.removed) ? prepare.removed : [];
  const countKind = (word) => removed.filter((r) => String(r?.kind ?? '').includes(word)).length;
  if (prepare.holes_filled > 0) repairs.push(`closed ${prepare.holes_filled} small holes`);
  const shells = countKind('shell');
  if (shells > 0) repairs.push(`removed ${shells} internal shells`);
  const fragments = countKind('fragment');
  if (fragments > 0) repairs.push(`removed ${fragments} small fragments`);
  const flagged = Array.isArray(prepare.flagged) ? prepare.flagged.length : 0;
  if (flagged > 0) repairs.push(`kept ${flagged} separate parts as details`);
  if (prepare.normals_fixed === true) repairs.push('fixed face orientation');
  if (prepare.decimated === true) repairs.push(`reduced to ${prepare.prepared_triangles} triangles`);
  return repairs;
}

/**
 * The fidelity block of the provenance, from the job's fidelity.json (written by miniature-fidelity).
 * Scores are those of the last recorded attempt; a last retry means the loop gave up. A last refine
 * means the master kept the model although some details could be better: accept-with-gaps.
 * The attempt count is the highest running number among the entries (a retry runs as a new job whose
 * file holds one entry numbered 2, 3, ...), and never less than the number of entries.
 */
function fidelityFrom(fidelity) {
  const attempts = Array.isArray(fidelity?.attempts) ? fidelity.attempts : [];
  const last = attempts[attempts.length - 1];
  if (!last) {
    return { attempts: 0, verdict: 'not-reviewed', details: null, pose: null, style: null };
  }
  const highest = attempts.reduce(
    (max, entry) => (Number.isInteger(entry?.attempt) && entry.attempt > max ? entry.attempt : max),
    0,
  );
  return {
    attempts: Math.max(attempts.length, highest),
    verdict: last.verdict === 'accept' ? 'accept' : (last.verdict === 'refine' ? 'accept-with-gaps' : 'give-up'),
    details: last.details ?? null,
    pose: last.pose ?? null,
    style: last.style ?? null,
  };
}

/** The settings of the route run, from generate.json when present. */
function settingsFrom(generate) {
  if (!generate) return {};
  const settings = {};
  for (const key of ['seed', 'resolution', 'pipeline_type', 'tool_version']) {
    if (generate[key] !== undefined) settings[key] = generate[key];
  }
  return settings;
}

function yamlScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(String(value));
}

/** Writes a fixed-shape object as YAML: nested maps, lists of scalars, JSON-quoted strings. */
function toYaml(obj, indent = 0) {
  const pad = ' '.repeat(indent);
  const lines = [];
  for (const [key, value] of Object.entries(obj)) {
    if (Array.isArray(value)) {
      if (value.length === 0) lines.push(`${pad}${key}: []`);
      else {
        lines.push(`${pad}${key}:`);
        for (const item of value) lines.push(`${pad}  - ${yamlScalar(item)}`);
      }
    } else if (value !== null && typeof value === 'object') {
      if (Object.keys(value).length === 0) lines.push(`${pad}${key}: {}`);
      else {
        lines.push(`${pad}${key}:`);
        lines.push(...toYaml(value, indent + 2));
      }
    } else {
      lines.push(`${pad}${key}: ${yamlScalar(value)}`);
    }
  }
  return lines;
}

/** The first name in <slug>, <slug>-2, ... with none of its three files present. */
function freeName(placedDir, slug) {
  for (let n = 1; ; n++) {
    const name = n === 1 ? slug : `${slug}-${n}`;
    const taken = [
      `${name}.stl`, `${name}-preview.png`, `${name}.provenance.yaml`,
    ].some((file) => fs.existsSync(path.join(placedDir, file)));
    if (!taken) return name;
  }
}

/** Lowercase ASCII words joined by '-': accents removed, every other run of characters becomes one '-'. */
function slugify(text) {
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Places one checked job under the sheet folder. Returns { result: 'ok', name, stl, preview,
 * provenance } with campaign-relative paths, or { result: 'refused', error, message }.
 */
export function placeMiniature({
  root, job, review, fromSheet = [], artistic = [], backInferred = false,
  acceptAfterTold = false, now = () => new Date(),
}) {
  const jobDir = path.join(root, '.campaign', 'state', 'miniatures', job);
  const missing = JOB_FILES.filter((file) => !fs.existsSync(path.join(jobDir, file)));
  if (missing.length > 0) return refused('incomplete-job', `missing in the job: ${missing.join(', ')}`);
  if (typeof review !== 'string' || review.trim() === '') {
    return refused('incomplete-job', 'the review sentence is empty');
  }

  const jobData = readJson(path.join(jobDir, 'job.json'));
  const prepare = readJson(path.join(jobDir, 'prepare.json'));
  const check = readJson(path.join(jobDir, 'check.json'));
  if (!jobData || !prepare || !check || !jobData.document) {
    return refused('incomplete-job', 'job.json, prepare.json or check.json is not valid');
  }
  if (check.outcome === 'fail' && !acceptAfterTold) {
    return refused('check-failed', 'the printability check failed and the master was not told');
  }

  const sheetFile = path.join(root, jobData.document);
  const sheetDir = path.dirname(sheetFile);
  const slug = path.basename(jobData.document, '.md');
  const isProp = jobData.scale?.subject === 'prop';
  const propName = isProp && jobData.scale.name !== null && jobData.scale.name !== undefined ? jobData.scale.name : null;
  // A prop named in the job gets its own files next to the sheet's, so both can be placed.
  const baseName = propName === null ? slug : `${slug}-${slugify(propName) || 'prop'}`;
  const placedDir = path.join(sheetDir, '3d');
  fs.mkdirSync(placedDir, { recursive: true });
  const name = freeName(placedDir, baseName);

  const stlFile = path.join(placedDir, `${name}.stl`);
  const previewFile = path.join(placedDir, `${name}-preview.png`);
  const provenanceFile = path.join(placedDir, `${name}.provenance.yaml`);

  const provenance = {
    document: jobData.document,
    starting_image: jobData.image
      ? toPosix(path.relative(sheetDir, path.resolve(root, jobData.image)))
      : null,
    route: {
      id: jobData.route ?? null,
      code_commit: jobData.code_commit ?? null,
      weights_revision: jobData.weights_revision ?? null,
      fallback_from: jobData.fallback_from ?? null,
    },
    settings: settingsFrom(readJson(path.join(jobDir, 'generate.json'))),
    fidelity: fidelityFrom(readJson(path.join(jobDir, 'fidelity.json'))),
    scale: {
      size: jobData.scale?.size ?? null,
      height_mm: jobData.scale?.height_mm ?? null,
      base_mm: jobData.scale?.base_mm ?? null,
      source: jobData.scale?.source ?? null,
      // Only a prop records what it is and its length; a creature keeps the block above as it is.
      ...(isProp ? { subject: 'prop', name: propName, length_mm: jobData.scale.length_mm ?? null } : {}),
    },
    date: now().toISOString(),
    repairs: repairsFrom(prepare),
    check: {
      outcome: check.outcome ?? null,
      failures: check.failures ?? [],
      warnings: check.warnings ?? [],
    },
    visual: {
      from_sheet: fromSheet,
      artistic,
      review,
      back_inferred: backInferred,
    },
  };

  // Exclusive creation: a file that appeared meanwhile makes the copy fail, never overwrite.
  fs.copyFileSync(path.join(jobDir, 'prepared.stl'), stlFile, fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(path.join(jobDir, 'preview.png'), previewFile, fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(provenanceFile, `${toYaml(provenance).join('\n')}\n`, { flag: 'wx' });

  const rel = (file) => toPosix(path.relative(root, file));
  return {
    result: 'ok',
    name,
    stl: rel(stlFile),
    preview: rel(previewFile),
    provenance: rel(provenanceFile),
  };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const result = placeMiniature({
    root: path.resolve(args.root),
    job: args.job,
    review: args.review,
    fromSheet: args.fromSheet,
    artistic: args.artistic,
    backInferred: args.backInferred,
    acceptAfterTold: args.acceptAfterTold,
    now: () => new Date(),
  });
  if (result.result === 'refused') {
    process.stdout.write(`result: refused\nerror: ${result.error}\nmessage: ${result.message}\n`);
    exitWith(1);
    return;
  }
  process.stdout.write(`result: ok\nstl: ${result.stl}\npreview: ${result.preview}\n`
    + `provenance: ${result.provenance}\nname: ${result.name}\n`);
  exitWith(0);
}

// Run the command only when this file is the entry point, so tests can import placeMiniature.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli(main);
}
