// Checks and commits one batch of campaign documents as one transaction. The
// agent writes drafts under .campaign/drafts/<campaign-relative path>, calls
// checkBatch, and after the model review calls commitBatch. Every change is made
// first on a temporary copy of the campaign (layout, links, plot maps, derived
// indexes), validated against the campaign as it was before the batch (only the
// errors the batch adds block it), then copied into the campaign and saved as one
// version. Deterministic: no model is called here.

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildSubjectIndex, compareStrings, readStructure, isPlotFlowchart } from '../subjects.mjs';
import { buildWorldIndex, writeWorldIndex } from '../world-graph.mjs';
import { planGeographicLayout, applyGeographicLayout } from '../geographic-layout.mjs';
import { validateConfig } from '../config.mjs';
import { generateInstructions } from '../instructions.mjs';
import { loadAdapter, pluginRootFromHere } from '../adapter.mjs';
import { parseYamlLite } from '../yaml-lite.mjs';
import { findMetadataBlock, parseFrontmatter, toCommentMetadata } from '../frontmatter.mjs';
import { status, saveVersion, saveManualChanges, listVersions, ensureRepo } from '../versions.mjs';
import { validateSheet, loadSceneValueCheck } from '../adapter-ops.mjs';
import { plotMap } from '../plot/plot-map.mjs';
import { checkScene } from '../plot/scene-checks.mjs';
import { writeSessionMaps } from '../plot/session-map.mjs';
import { isGenerated } from '../mentions.mjs';
import { findShortNamesInFiles } from '../short-names.mjs';
import { planLinks } from '../links/link-plan.mjs';
import { autoOutcomes } from '../links/auto-outcomes.mjs';
import { applyLinks } from '../links/apply-links.mjs';
import { checkLinks } from '../links/check-links.mjs';
import { checkSheets } from '../sheets/sheet-check.mjs';
import { checkItemSheets } from '../items/item-manager.mjs';
import { planRetiredIds, writeRetiredIds } from './retired-ids.mjs';
import { checkSheetPrices, checkEconomyDocument, findEconomyDocument } from '../economy/economy.mjs';
import { checkPlayerSheets } from '../sheets/pc-check.mjs';
import { checkEnemies } from '../plot/enemies-check.mjs';
import { findMarks, releaseEditedMarks } from '../generated-marks.mjs';

export const DRAFT_DIR = '.campaign/drafts';

const STATE_DIR = '.campaign/state';
const ENGINE_DIR = '.campaign/state/engine';
const CHECK_FILE = '.campaign/state/engine/check.json';
const REVIEW_FILE = '.campaign/state/engine/review.json';
const NOTE_FILE = '.campaign/state/work-note.md';
const SUBJECTS_FILE = '.campaign/cache/subjects.json';
// Categories whose documents are never scanned for mentions (see scanMentions).
const UNSCANNED_TYPES = new Set(['notes', 'sources', 'external']);
// The only config file a batch may write: its draft is .campaign/drafts/campaign.yaml (see configChange).
const CONFIG_FILE = 'campaign.yaml';
const CONFLICT_MESSAGE = 'changed by hand since the last saved version: read it again and redo the draft';
const REVIEW_MESSAGE = 'no model review with outcome APPLY matches the current drafts: check the batch again and review it';
const NO_GIT_MESSAGE = 'the campaign is not a git repository; the framework does not write without git';
const MANUAL_MESSAGE_IT = 'Modifiche fatte a mano';
const MANUAL_MESSAGE_EN = 'Changes made by hand';

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Checks a batch without changing the campaign. It saves nothing and writes only
 * .campaign/state/engine/check.json. A batch file that was edited by hand since the
 * last saved version is reported as manual-change (commitBatch saves those edits first).
 * @param {string} root campaign folder
 * @param {{ files?: string[], deletes?: string[], sources?: string[], tmpRoot?: string }} [options] campaign-relative
 *   posix paths. files: documents whose draft is at <root>/.campaign/drafts/<path>. deletes: documents
 *   to remove. sources: files placed in the campaign by framework scripts (copied as they are).
 * @returns {Promise<{ ok: boolean, errors: object[], reviewRequired: boolean, layoutOnly: boolean,
 *   draftsHash: string, finalFiles: string[], ambiguousMentions: object[], shortNames: object[] }>}
 *   shortNames: abbreviated names of the batch's Markdown drafts (see findShortNamesInFiles). Informational:
 *   it never sets ok or adds to errors. file is the campaign-relative final path; empty when evaluation did not run.
 */
export async function checkBatch(root, options = {}) {
  const { files, deletes, sources, promote, tmpRoot } = readArgs(root, options, false);
  const dir = path.resolve(root);
  const reviewRequired = needsReview(dir, files, deletes, sources);
  const layoutOnly = isLayoutOnly(files, deletes, sources);
  const draftsHash = hashDrafts(dir, files, deletes, sources);
  const repo = status(dir);
  if (!repo.isRepo) {
    return {
      ok: false,
      errors: [{ file: '', code: 'no-git', message: NO_GIT_MESSAGE }],
      reviewRequired,
      layoutOnly,
      draftsHash,
      finalFiles: [...files],
      ambiguousMentions: [],
      shortNames: [],
      warnings: [],
    };
  }

  const dirty = dirtyPaths(repo.changed, sources);
  const batch = new Set([...files, ...deletes]);
  const conflicts = dirty.filter((rel) => batch.has(rel));
  const evaluation = conflicts.length > 0
    ? { errors: conflicts.map(conflictError), finalFiles: [...files], ambiguousMentions: [], shortNames: [], copy: null, warnings: [] }
    : await evaluate(dir, { files, deletes, sources, promote, tmpRoot });
  try {
    const ok = evaluation.errors.length === 0;
    writeCheck(dir, {
      draftsHash,
      ok,
      reviewRequired,
      finalFiles: evaluation.finalFiles,
      checkedAt: new Date().toISOString(),
    });
    return {
      ok,
      errors: evaluation.errors,
      reviewRequired,
      layoutOnly,
      draftsHash,
      finalFiles: evaluation.finalFiles,
      ambiguousMentions: evaluation.ambiguousMentions,
      shortNames: evaluation.shortNames,
      warnings: evaluation.warnings,
    };
  } finally {
    removeCopy(evaluation.copy);
  }
}

/**
 * Saves the master's hand edits, then checks and, when clean, writes a batch into the
 * campaign and saves one version. Hand edits saved by this call are listed in manualChanges
 * even when the batch is refused, so a refused batch can be redrafted from the saved state.
 * @param {string} root campaign folder
 * @param {{ files?: string[], deletes?: string[], sources?: string[], message: string, note?: string }} options
 * @returns {Promise<{ ok: boolean, errors: object[], saved: { hash: string } | null, finalFiles: string[],
 *   manualChanges: string[], ambiguousMentions: object[], reviewRequired: boolean, layoutOnly: boolean,
 *   shortNames: object[], warnings: object[] }>}
 *   shortNames: abbreviated names of the batch's Markdown drafts (see checkBatch). Informational only: it never
 *   sets ok or adds to errors. warnings: findings on master-written event files (see sceneErrors); they never
 *   set ok or block the save. file is the campaign-relative final path; empty when evaluation did not run.
 */
export async function commitBatch(root, options = {}) {
  const { files, deletes, sources, promote, message, note, tmpRoot } = readArgs(root, options, true);
  const dir = path.resolve(root);
  const reviewRequired = needsReview(dir, files, deletes, sources);
  const layoutOnly = isLayoutOnly(files, deletes, sources);
  const refuse = (errors, extra = {}) => ({
    ok: false,
    errors,
    saved: null,
    finalFiles: [...files],
    manualChanges: [],
    ambiguousMentions: [],
    shortNames: [],
    warnings: [],
    reviewRequired,
    layoutOnly,
    ...extra,
  });

  if (!status(dir).isRepo) {
    return refuse([{ file: '', code: 'no-git', message: NO_GIT_MESSAGE }]);
  }
  // 1. The master's own edits are saved first, so the framework never works on unsaved hand edits.
  // Only the paths dirty before ensureRepo are hand edits: the ignore rules that ensureRepo adds to
  // older campaigns belong to this commit's framework version.
  const dirty = dirtyPaths(status(dir).changed, sources);
  ensureRepo(dir);
  for (const rel of dirty) {
    if (!rel.endsWith('.md') || !isRegularFile(path.join(dir, rel))) continue;
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    const fixed = masterProvenance(text);
    if (fixed !== null) fs.writeFileSync(path.join(dir, rel), fixed);
    // A marked passage the master changed by hand is master text now: its markers are dropped.
    const current = fixed ?? text;
    const head = committedText(dir, rel);
    if (head !== null && provenanceOf(current) === 'master') {
      const released = releaseEditedMarks(current, head);
      if (released !== current) fs.writeFileSync(path.join(dir, rel), released);
    }
  }
  if (dirty.length > 0) {
    const manualMessage = campaignLanguage(dir) === 'it' ? MANUAL_MESSAGE_IT : MANUAL_MESSAGE_EN;
    saveManualChanges(dir, manualMessage);
  }

  // 2. A batch file edited by hand is refused: the draft was made from older content.
  const batch = new Set([...files, ...deletes]);
  const conflicts = dirty.filter((rel) => batch.has(rel));
  if (conflicts.length > 0) {
    return refuse(conflicts.map(conflictError), { manualChanges: dirty });
  }

  // 3. The model review must match the drafts as they are now.
  const draftsHash = hashDrafts(dir, files, deletes, sources);
  if (reviewRequired && !reviewApproved(dir, draftsHash)) {
    return refuse([{ file: '', code: 'review-missing', message: REVIEW_MESSAGE }], { manualChanges: dirty });
  }

  // 4. Same work as checkBatch, on the copy only.
  const evaluation = await evaluate(dir, { files, deletes, sources, promote, tmpRoot });
  try {
    if (evaluation.errors.length > 0) {
      return {
        ok: false,
        errors: evaluation.errors,
        saved: null,
        finalFiles: evaluation.finalFiles,
        manualChanges: dirty,
        ambiguousMentions: evaluation.ambiguousMentions,
        shortNames: evaluation.shortNames,
        warnings: evaluation.warnings,
        reviewRequired,
        layoutOnly,
      };
    }

    // 5. Write: the copy, then the saved version, then the work state.
    let saved;
    try {
      syncTree(evaluation.copy, dir, evaluation.externalLinks);
      saved = saveVersion(dir, { message, kind: 'framework' });
      removeDrafts(dir, files);
      rmIfExists(path.join(dir, REVIEW_FILE));
      rmIfExists(path.join(dir, CHECK_FILE));
      writeWorkNote(dir, evaluation.finalFiles, note);
    } catch (error) {
      return {
        ok: false,
        errors: [{ file: '', code: error.code ?? 'write-failed', message: error.message }],
        saved: null,
        finalFiles: evaluation.finalFiles,
        manualChanges: dirty,
        ambiguousMentions: evaluation.ambiguousMentions,
        shortNames: evaluation.shortNames,
        warnings: evaluation.warnings,
        reviewRequired,
        layoutOnly,
      };
    }

    return {
      ok: true,
      errors: [],
      saved: saved.saved ? { hash: saved.hash } : null,
      finalFiles: evaluation.finalFiles,
      manualChanges: dirty,
      ambiguousMentions: evaluation.ambiguousMentions,
      shortNames: evaluation.shortNames,
      warnings: evaluation.warnings,
      reviewRequired,
      layoutOnly,
    };
  } finally {
    removeCopy(evaluation.copy);
  }
}

/**
 * Records the model review of the batch that was checked last. The review is bound to the
 * drafts hash that check printed: it is refused when check.json did not pass or was written
 * for other drafts. Writes review.json as { outcome, draftsHash }; commitBatch saves only
 * an APPLY review. Nothing is written on a refusal.
 * @param {string} root campaign folder
 * @param {{ outcome: string, draftsHash?: string }} options outcome: APPLY or FIX (the reviewer's answer)
 * @returns {{ ok: true, outcome: string, draftsHash: string } | { ok: false, errors: object[] }}
 */
export function recordReview(root, { outcome, draftsHash }) {
  const dir = path.resolve(root);
  const refuse = (code, message) => ({ ok: false, errors: [{ file: '', code, message }] });
  if (outcome !== 'APPLY' && outcome !== 'FIX') {
    return refuse('bad-outcome', 'the outcome of the review must be APPLY or FIX');
  }
  if (typeof draftsHash !== 'string' || draftsHash === '') {
    return refuse('no-drafts-hash', 'the drafts hash printed by the last check is required');
  }
  const check = readJson(path.join(dir, CHECK_FILE));
  if (check === null) {
    return refuse('check-missing', 'the batch was not checked: check it first, then review it');
  }
  if (check.ok !== true) {
    return refuse('check-failed', 'the last check did not pass: fix the batch and check it again before the review');
  }
  if (check.draftsHash !== draftsHash) {
    return refuse('review-stale', 'the batch changed since the last check, check it again and review it');
  }
  fs.mkdirSync(path.join(dir, ENGINE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, REVIEW_FILE), `${JSON.stringify({ outcome, draftsHash }, null, 2)}\n`);
  return { ok: true, outcome, draftsHash };
}

// ---------------------------------------------------------------------------
// Evaluation: preflight, copy, transform, validate
// ---------------------------------------------------------------------------

/**
 * Runs everything that does not write the campaign. The returned copy (when present)
 * must be removed by the caller.
 */
async function evaluate(dir, { files, deletes, sources, promote, tmpRoot }) {
  const draftsHash = hashDrafts(dir, files, deletes, sources);
  const preflightErrors = [...preflight(dir, files, deletes, sources), ...draftErrors(dir, { files, promote })];
  if (preflightErrors.length > 0) {
    return { errors: preflightErrors, finalFiles: [...files], ambiguousMentions: [], draftsHash, copy: null, externalLinks: new Map(), shortNames: [], warnings: [] };
  }
  const config = configChange(dir, files);
  if (config.errors.length > 0) {
    return { errors: config.errors, finalFiles: [...files], ambiguousMentions: [], draftsHash, copy: null, externalLinks: new Map(), shortNames: [], warnings: [] };
  }
  const retired = planRetiredIds(dir, { files, deletes, draftRoot: path.join(dir, DRAFT_DIR) });
  if (retired.errors.length > 0) {
    return { errors: retired.errors, finalFiles: [...files], ambiguousMentions: [], draftsHash, copy: null, externalLinks: new Map(), shortNames: [], warnings: [] };
  }

  const copy = fs.mkdtempSync(path.join(tmpRoot, 'yllir-engine-'));
  const result = { errors: [], finalFiles: [...files], ambiguousMentions: [], draftsHash, copy, externalLinks: new Map(), shortNames: [], warnings: [] };
  try {
    const existing = files.filter((rel) => lstatOrNull(path.join(dir, rel)) !== null);
    const baseline = await validate(dir, scopesFor(dir, existing, deletes));
    // validate returns { errors, warnings }: both are diffed against the baseline below.

    const transformed = await transform(dir, copy, { files, deletes, retired: retired.ids });
    result.externalLinks = transformed.externalLinks;
    result.finalFiles = transformed.finalFiles;
    result.ambiguousMentions = transformed.ambiguousMentions;
    result.shortNames = shortNamesOf(dir, files, transformed);
    if (transformed.errors.length > 0) {
      result.errors = transformed.errors;
      return result;
    }

    const after = await validate(copy, scopesFor(copy, transformed.finalFiles, deletes), { pendingPaths: config.pendingPaths });
    result.errors = newErrors(baseline.errors, after.errors, transformed.pathMap);
    result.warnings = newErrors(baseline.warnings, after.warnings, transformed.pathMap);
    if (result.errors.length === 0 && config.structureAdded > 0) {
      // What add-category does after a structure change: the instruction files are regenerated. They are
      // generated in the copy, so they are synced and saved with the batch, in the same version.
      result.errors = generateInstructions(copy).errors.map((item) => normalize('instructions', item));
    }
  } catch (error) {
    result.errors = [{ file: '', code: 'check-failed', message: error.message }];
  }
  return result;
}

/**
 * Abbreviated names of the batch's Markdown drafts. The text is the draft (.campaign/drafts/<path>); the
 * subjects are those of the evaluated copy, so subjects of the same batch count. file is the campaign-relative
 * final path (after a layout move), not the draft path. Empty when the transform did not build the index.
 */
function shortNamesOf(dir, files, transformed) {
  if (transformed.subjectIndex === null) return [];
  const markdown = files.filter((rel) => rel.endsWith('.md'));
  return findShortNamesInFiles(dir, transformed.subjectIndex, markdown, {
    readText: (rel) => fs.readFileSync(path.join(dir, DRAFT_DIR, rel), 'utf8'),
    language: campaignLanguage(dir),
  }).map((hit) => ({
    ...hit,
    file: Object.hasOwn(transformed.pathMap, hit.file) ? transformed.pathMap[hit.file] : hit.file,
  }));
}

const MARK_PROBLEMS = {
  'unclosed-mark': 'a generated mark is opened and never closed',
  'stray-close-mark': 'a closing generated mark has no opening mark',
  'nested-mark': 'a generated mark is opened inside another generated mark',
};

/**
 * Checks of the Markdown drafts that need no copy: generated marks (only in a master document, well formed),
 * promotion from generated to master (only when named in promote), sketches (never over a full document, and an
 * expansion keeps its identity and relations). Each check compares the draft with the committed version (HEAD).
 */
function draftErrors(dir, { files, promote }) {
  const errors = [];
  const add = (file, code, message) => errors.push({ file, code, message });
  for (const rel of files) {
    if (!rel.endsWith('.md') || relativeProblem(rel, false) !== null) continue;
    const draft = readText(path.join(dir, DRAFT_DIR, rel));
    if (draft === null) continue;
    const { data } = parseFrontmatter(draft);
    const provenance = data?.provenance;

    const found = findMarks(draft);
    for (const problem of found.problems) {
      add(rel, 'bad-generated-mark', `line ${problem.line}: ${MARK_PROBLEMS[problem.code]}`);
    }
    if ((found.marks.length > 0 || found.problems.length > 0) && provenance !== 'master') {
      add(rel, 'bad-generated-mark', 'generated marks are allowed only in a document whose provenance is master');
    }

    const head = committedText(dir, rel);
    if (head === null) continue;
    const headData = parseFrontmatter(head).data;
    const headProvenance = headData?.provenance;
    const headSketch = isSketch(headData);
    const sketch = isSketch(data);

    if (sketch && !headSketch) {
      add(rel, 'sketch-over-canon', 'a sketch cannot replace a full document that is already in the campaign');
    }
    const promotion = headProvenance === 'generated' && provenance === 'master';
    if (promotion && !promote.includes(rel)) {
      add(rel, 'promotion-without-statement', `${rel} was generated and becomes master: list it in promote to confirm that the master wrote it`);
    }
    if (!sketch && headSketch) {
      for (const key of ['id', 'kind', 'location', 'relations']) {
        if (JSON.stringify(headData?.[key]) !== JSON.stringify(data?.[key])) {
          add(rel, 'sketch-expansion-changed', `${key} of a sketch may not change when it is expanded into a full document`);
        }
      }
      if (provenance !== headProvenance && !promotion) {
        add(rel, 'sketch-expansion-changed', 'provenance of an expanded sketch changes only from generated to master');
      }
    }
  }
  return errors;
}

/** True for a document whose metadata says sketch: true (the adapter and the sketch checks read it the same way). */
function isSketch(data) {
  return data?.sketch === true || data?.sketch === 'true';
}

/** The provenance value of a text's metadata, or null. */
function provenanceOf(text) {
  return parseFrontmatter(text).data?.provenance ?? null;
}

/**
 * Text of a file as committed at HEAD, or null when it is not in HEAD (or there is no commit yet).
 * Reads git directly: versions.mjs keeps its git runner private.
 */
function committedText(dir, rel) {
  const env = { ...process.env };
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[name];
  try {
    return execFileSync('git', ['show', `HEAD:${rel}`], {
      cwd: dir,
      encoding: 'utf8',
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 512 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/** Checks that do not need the copy. Returns error objects. */
function preflight(dir, files, deletes, sources) {
  const errors = [];
  const add = (file, code, message) => errors.push({ file, code, message });
  const draftRoot = path.join(dir, DRAFT_DIR);

  for (const rel of files) {
    const why = relativeProblem(rel, rel !== CONFIG_FILE);
    if (why !== null) {
      add(rel, 'bad-path', `${rel} ${why}`);
      continue;
    }
    const draft = path.join(draftRoot, rel);
    const draftStat = lstatOrNull(draft);
    if (symlinkAbove(draftRoot, rel) || (draftStat !== null && draftStat.isSymbolicLink())) {
      add(rel, 'symlink-draft', `the draft of ${rel} must not be a symbolic link or pass through one`);
      continue;
    }
    if (draftStat === null || !draftStat.isFile()) {
      add(rel, 'missing-draft', `there is no draft for ${rel}`);
      continue;
    }
    if (draftStat.size === 0) {
      add(rel, 'empty-draft', `the draft of ${rel} is empty`);
      continue;
    }
    if (symlinkAbove(dir, rel)) {
      add(rel, 'symlink-target', `${rel} must not be a symbolic link or pass through one`);
      continue;
    }
    const target = lstatOrNull(path.join(dir, rel));
    if (target !== null && target.isSymbolicLink()) add(rel, 'symlink-target', `${rel} must not be a symbolic link`);
    else if (target !== null && target.isDirectory()) add(rel, 'bad-target', `${rel} is a folder in the campaign`);
  }

  for (const rel of deletes) {
    const why = relativeProblem(rel, false);
    if (why !== null) {
      add(rel, 'bad-path', `${rel} ${why}`);
      continue;
    }
    if (rel === CONFIG_FILE) {
      add(rel, 'bad-path', `${CONFIG_FILE} cannot be deleted`);
      continue;
    }
    if (symlinkAbove(dir, rel)) {
      add(rel, 'symlink-target', `${rel} must not pass through a symbolic link`);
      continue;
    }
    const target = lstatOrNull(path.join(dir, rel));
    if (target === null) add(rel, 'missing-file', `${rel} does not exist, so it cannot be deleted`);
    else if (target.isDirectory()) add(rel, 'bad-target', `${rel} is a folder, not a document`);
  }

  for (const rel of sources) {
    const why = relativeProblem(rel, false, { source: true });
    if (why !== null) {
      add(rel, 'bad-path', `${rel} ${why}`);
      continue;
    }
    if (rel === CONFIG_FILE) {
      add(rel, 'bad-path', `${CONFIG_FILE} is written only as a batch file`);
      continue;
    }
    if (symlinkAbove(dir, rel)) {
      add(rel, 'symlink-target', `${rel} must not pass through a symbolic link`);
      continue;
    }
    const target = lstatOrNull(path.join(dir, rel));
    if (target === null) add(rel, 'missing-source', `${rel} is not in the campaign`);
    else if (target.isDirectory()) add(rel, 'bad-target', `${rel} is a folder, not a file`);
  }

  for (const rel of files) {
    if (deletes.includes(rel)) add(rel, 'bad-path', `${rel} is both written and deleted`);
    if (sources.includes(rel)) add(rel, 'bad-path', `${rel} is both written and a source`);
  }
  for (const rel of deletes) {
    if (sources.includes(rel)) add(rel, 'bad-path', `${rel} is both deleted and a source`);
  }
  return errors;
}

/**
 * Builds the copy, applies the batch to it, and runs the transform steps in order:
 * layout, links, plot maps, derived indexes. Errors returned here always block.
 */
async function transform(dir, copy, { files, deletes, retired }) {
  const out = { errors: [], finalFiles: [...files], pathMap: {}, ambiguousMentions: [], externalLinks: new Map(), subjectIndex: null };
  out.externalLinks = copyCampaign(dir, copy);

  const copyStructure = readStructure(copy).structure ?? [];
  for (const rel of files) {
    const dest = path.join(copy, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(dir, DRAFT_DIR, rel), dest);
    // The plot flowchart keeps its own frontmatter (type: plot-map): it is not a sheet, so no metadata comment is added.
    if (rel.endsWith('.md') && !isPlotFlowchart(copyStructure, rel)) {
      // Every saved document uses the comment form, even when an agent wrote a dashes block.
      const converted = toCommentMetadata(fs.readFileSync(dest, 'utf8'));
      if (converted !== null) fs.writeFileSync(dest, converted);
    }
  }
  for (const rel of deletes) fs.rmSync(path.join(copy, rel), { force: true });
  writeRetiredIds(copy, retired);

  // 1. Geographic layout. A plan that is blocked by an error is left to validation.
  const layout = planGeographicLayout(copy);
  if (layout.status === 'ready') {
    const applied = applyGeographicLayout(copy, layout, { files });
    if (applied.status !== 'applied') {
      const errors = (applied.errors ?? []).map((item) => normalize('geographic-layout', item));
      out.errors = errors.length > 0 ? errors : [{ file: '', code: 'geographic-layout', message: `layout ${applied.status}` }];
      return out;
    }
    out.finalFiles = applied.finalFiles;
    out.pathMap = layout.pathMap ?? {};
  }

  // 2. Links: safe proposals are applied, uncertain ones are reported as ambiguous.
  const linkable = linkableFiles(copy, out.finalFiles);
  const plan = planLinks(copy, { files: linkable });
  const auto = autoOutcomes(copy, plan);
  const applied = applyLinks(copy, plan, auto.outcomes);
  const pidFile = new Map(plan.proposals.map((p) => [p.pid, p.file]));
  for (const rejected of applied.rejected) {
    out.errors.push({ file: '', code: 'links', message: `link outcome rejected: ${rejected.reason}` });
  }
  for (const skipped of applied.skipped) {
    out.errors.push({
      file: pidFile.get(skipped.pid) ?? '',
      code: 'links',
      message: `link could not be inserted: ${skipped.reason}`,
    });
  }
  const uncertain = new Set(auto.uncertain);
  out.ambiguousMentions = plan.proposals
    .filter((p) => uncertain.has(p.pid))
    .map((p) => ({ file: p.file, line: p.line, text: p.text, candidates: [p.subject] }));

  // 3. Plot maps, when a plot document or a plot session changed.
  const structure = readStructure(copy).structure ?? [];
  const plotFolders = folderPaths(structure, (type) => type === 'plot');
  if ([...out.finalFiles, ...deletes].some((rel) => plotFolders.some((folder) => isInside(rel, folder)))) {
    const map = plotMap(copy);
    if (!map.errors.some((error) => error.code === 'campaign-config')) {
      // Only the sessions of this batch (their folder holds a touched path) are rebuilt; a main file with hand-written text is blocked.
      const touched = [...out.finalFiles, ...deletes];
      const batchSessions = map.sessions.filter((session) =>
        touched.some((rel) => isInside(rel, path.posix.dirname(session.file))));
      const maps = writeSessionMaps(copy, map.sessions, {
        only: batchSessions.map((session) => session.file),
        keepHandText: true,
        rewritable: out.finalFiles,
      });
      out.errors.push(...maps.blocked);
    }
  }

  // 4. Derived indexes.
  fs.mkdirSync(path.join(copy, '.campaign', 'cache'), { recursive: true });
  out.subjectIndex = buildSubjectIndex(copy);
  fs.writeFileSync(path.join(copy, SUBJECTS_FILE), `${JSON.stringify(out.subjectIndex, null, 2)}\n`);
  writeWorldIndex(copy, buildWorldIndex(copy));

  return out;
}

/**
 * Runs every validator on a campaign folder. Each validator that throws is reported
 * as an error with the validator name as code, so one broken validator never hides the rest.
 * @param {string} dir campaign folder (the real one, or the copy)
 * @param {{ files: string[], checkFiles: string[]|null, planFiles: string[]|null }} scope
 * @returns {Promise<{ errors: object[], warnings: object[] }>} warnings: scene findings of master-written event files.
 */
async function validate(dir, { files, checkFiles, planFiles }, { pendingPaths = new Set() } = {}) {
  const out = [];
  const run = (code, produce, fallbackFile = '') => {
    try {
      for (const item of produce()) out.push(normalize(code, item, fallbackFile));
    } catch (error) {
      out.push({ file: fallbackFile, code, message: error.message });
    }
  };

  run('world', () => buildWorldIndex(dir).errors);
  run('links', () => checkLinks(dir, { files: checkFiles }).errors);
  run('links', () => planLinks(dir, { files: planFiles }).errors);
  if (files.length > 0) {
    run('sheets', () => checkSheets(dir, { files }).errors);
    run('items', () => checkItemSheets(dir, { files }).errors);
    run('economy', () => checkSheetPrices(dir, { files }).errors);
    const economyFile = findEconomyDocument(dir);
    if (economyFile !== null && files.includes(economyFile)) {
      run('economy', () => checkEconomyDocument(dir, economyFile).errors, economyFile);
    }
    run('pc-sheet', () => checkPlayerSheets(dir, { files }).errors);
    run('enemies', () => checkEnemies(dir, { files }).errors);
  }
  // A folder of a category that this batch appends may not exist yet: it appears when its documents are written.
  run('config', () => validateConfig(dir).errors
    .filter((e) => !(e.code === 'missing-folder' && pendingPaths.has(e.path)))
    .map((e) => ({ ...e, message: e.path ? `${e.path}: ${e.message}` : e.message })), CONFIG_FILE);
  run('plot', () => plotMap(dir).errors);
  run('geographic-layout', () => planGeographicLayout(dir).errors);
  out.push(...(await adapterErrors(dir, files)));
  let warnings = [];
  if (files.length > 0) {
    try {
      const scenes = await sceneErrors(dir, files);
      out.push(...scenes.errors);
      warnings = scenes.warnings;
    } catch (error) {
      out.push(normalize('scene-checks', { message: error.message }));
    }
  }
  return { errors: out, warnings };
}

/**
 * Scene-check findings of the plot event files in the batch (see plot/scene-checks.mjs). A file whose metadata
 * says provenance: master is the master's own text: its findings are warnings, which never block a check or a
 * commit. Every other event file's findings are errors.
 */
async function sceneErrors(dir, files) {
  const structure = readStructure(dir).structure ?? [];
  const plotFolders = folderPaths(structure, (type) => type === 'plot');
  const eventFiles = files.filter((rel) => isSceneEventFile(rel, plotFolders));
  const errors = [];
  const warnings = [];
  if (eventFiles.length === 0) return { errors, warnings };

  const config = readConfig(dir);
  const lang = typeof config?.language?.main === 'string' ? config.language.main : 'en';
  const checkValue = await sceneValueCheck(config);
  for (const file of eventFiles) {
    const text = readText(path.join(dir, file));
    if (text === null) continue;
    const target = parseFrontmatter(text).data?.provenance === 'master' ? warnings : errors;
    for (const entry of checkScene(text, lang, { checkValue })) {
      target.push(normalize('scene-checks', { file, message: `line ${entry.line}: ${entry.message}` }, file));
    }
  }
  return { errors, warnings };
}

/** An event file: inside a plot folder, in an Eventi or Events folder, and not a session main file. */
function isSceneEventFile(rel, plotFolders) {
  if (!rel.endsWith('.md') || !plotFolders.some((folder) => isInside(rel, folder))) return false;
  const parent = path.posix.basename(path.posix.dirname(rel));
  if (parent !== 'Eventi' && parent !== 'Events') return false;
  return path.posix.basename(rel, '.md') !== parent;
}

/** The adapter's scene check of check values, or undefined when no game-rules adapter loads. */
async function sceneValueCheck(config) {
  const adapterId = config?.system?.adapter;
  if (typeof adapterId !== 'string' || adapterId === '' || adapterId === 'none') return undefined;
  const loaded = loadAdapter(pluginRootFromHere(), adapterId);
  if (!loaded.ok || !loaded.adapter) return undefined;
  return (await loadSceneValueCheck(loaded.adapter)) ?? undefined;
}

/** Errors of the system adapter: its own load errors, and each sheet of a kind it checks. */
async function adapterErrors(dir, files) {
  const config = readConfig(dir);
  const adapterId = config?.system?.adapter;
  if (typeof adapterId !== 'string' || adapterId === '' || adapterId === 'none') return [];

  const loaded = loadAdapter(pluginRootFromHere(), adapterId);
  const out = loaded.errors.map((e) =>
    normalize('adapter', { code: e.code, message: e.path ? `${e.path}: ${e.message}` : e.message }),
  );
  if (!loaded.ok || !loaded.adapter) return out;

  const lang = typeof config.language?.main === 'string' ? config.language.main : 'en';
  const itemFolders = folderPaths(readStructure(dir).structure ?? [], (type) => type === 'objects');
  for (const file of files) {
    const text = readText(path.join(dir, file));
    if (text === null) continue;
    const { data } = parseFrontmatter(text);
    // A sketch is not checked by the adapter: it has no statistics yet.
    const sketch = data?.sketch === true || data?.sketch === 'true';
    const kind = sketch
      ? null
      : ['enemy', 'npc', 'vendor'].includes(data?.template)
        ? 'creature'
        : itemFolders.some((f) => isInside(file, f)) ? 'item' : null;
    if (kind === null) continue;
    const checked = await validateSheet(loaded.adapter, kind, text, lang);
    for (const error of checked.errors) out.push(normalize('adapter', error, file));
  }
  return out;
}

/** Scope of the validators: the batch files, and the whole campaign when a file is deleted. */
function scopesFor(dir, files, deletes) {
  // campaign.yaml is checked by validate's config run, not by the per-document checks.
  const structure = readStructure(dir).structure ?? [];
  const documents = files.filter((rel) => rel !== CONFIG_FILE && !isPlotFlowchart(structure, rel));
  return {
    files: documents,
    checkFiles: deletes.length > 0 ? null : documents,
    planFiles: deletes.length > 0 ? null : linkableFiles(dir, documents),
  };
}

/**
 * Errors of the copy that were not already in the campaign before the batch.
 * Each error is identified by its file (after the layout moves), its code and its message.
 */
function newErrors(baseline, after, pathMap) {
  const counts = new Map();
  for (const error of baseline) {
    const file = Object.hasOwn(pathMap, error.file) ? pathMap[error.file] : error.file;
    const key = keyOf({ ...error, file });
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const fresh = [];
  for (const error of after) {
    const key = keyOf(error);
    const seen = counts.get(key) ?? 0;
    if (seen > 0) counts.set(key, seen - 1);
    else fresh.push(error);
  }
  return fresh;
}

function keyOf(error) {
  return JSON.stringify([error.file, error.code, error.message]);
}

function normalize(code, item, fallbackFile = '') {
  const error = {
    file: typeof item.file === 'string' ? item.file : fallbackFile,
    code: typeof item.code === 'string' ? item.code : code,
    message: typeof item.message === 'string' ? item.message : String(item.message ?? ''),
  };
  if (item.ids !== undefined) error.ids = item.ids;
  return error;
}

function conflictError(file) {
  return { file, code: 'manual-change', message: CONFLICT_MESSAGE };
}

// ---------------------------------------------------------------------------
// campaign.yaml guard
// ---------------------------------------------------------------------------

/**
 * Guard of the campaign.yaml draft. The draft must parse, and compared with the current file it may only
 * append entries: new structure entries at the end of structure, and new entries at the end of
 * audit.exclusions, and a change, addition or removal of workflow.auto_accept or workflow.auto_item_images (their type is checked by the
 * config validator). Any other difference is refused with config-change-refused, naming the first differing
 * key path. The full validation of the resulting config is done on the copy by validate.
 * @returns {{ errors: object[], structureAdded: number, pendingPaths: Set<string> }} pendingPaths: the
 *   structure[i].folder paths of the appended entries (their folders may not exist yet).
 */
function configChange(dir, files) {
  const none = { errors: [], structureAdded: 0, pendingPaths: new Set() };
  if (!files.includes(CONFIG_FILE)) return none;
  const fail = (errors) => ({ ...none, errors });
  const refuse = (message, at) => fail([{ file: CONFIG_FILE, code: 'config-change-refused', path: at, message }]);

  const draftText = readText(path.join(dir, DRAFT_DIR, CONFIG_FILE));
  if (draftText === null) return fail([{ file: CONFIG_FILE, code: 'missing-draft', message: `there is no draft for ${CONFIG_FILE}` }]);
  const draft = parseYamlLite(draftText);
  if (draft.errors.length > 0) {
    return fail(draft.errors.map((error) => ({ file: CONFIG_FILE, code: 'config-yaml', message: `line ${error.line}: ${error.message}` })));
  }
  if (!isMapping(draft.data)) {
    return fail([{ file: CONFIG_FILE, code: 'config-yaml', message: `${CONFIG_FILE} must be a mapping of settings` }]);
  }

  const currentText = readText(path.join(dir, CONFIG_FILE));
  const current = currentText === null ? { errors: [], data: null } : parseYamlLite(currentText);
  if (current.errors.length > 0 || !isMapping(current.data)) {
    return refuse(`the current ${CONFIG_FILE} cannot be read, so the draft cannot be compared with it`, CONFIG_FILE);
  }

  const diff = compareConfig(current.data, draft.data);
  if (diff.at !== null) {
    return refuse(
      `${diff.at} may not change in a batch: only new entries at the end of structure and of audit.exclusions, and the values of workflow.auto_accept and workflow.auto_item_images, are allowed`,
      diff.at,
    );
  }
  return { errors: [], structureAdded: diff.structureAdded, pendingPaths: diff.pendingPaths };
}

/** Where the draft first differs from the current config in a way a batch may not make, and what it appends. */
function compareConfig(current, draft) {
  const none = { at: null, structureAdded: 0, pendingPaths: new Set() };
  const keys = [...new Set([...Object.keys(current), ...Object.keys(draft)])];
  for (const key of keys) {
    if (key === 'structure' || key === 'audit' || key === 'workflow') continue;
    const at = firstDifference(current[key], draft[key], key);
    if (at !== null) return { ...none, at };
  }

  const currentWorkflow = current.workflow ?? {};
  const draftWorkflow = draft.workflow ?? {};
  if (!isMapping(currentWorkflow) || !isMapping(draftWorkflow)) return { ...none, at: 'workflow' };
  const workflowKeys = [...new Set([...Object.keys(currentWorkflow), ...Object.keys(draftWorkflow)])]
    .filter((key) => key !== 'auto_accept' && key !== 'auto_item_images');
  for (const key of workflowKeys) {
    const at = firstDifference(currentWorkflow[key], draftWorkflow[key], `workflow.${key}`);
    if (at !== null) return { ...none, at };
  }

  const currentStructure = current.structure ?? [];
  const draftStructure = draft.structure ?? [];
  if (!Array.isArray(currentStructure) || !Array.isArray(draftStructure)) return { ...none, at: 'structure' };
  for (let i = 0; i < currentStructure.length; i++) {
    const at = firstDifference(currentStructure[i], draftStructure[i], `structure[${i}]`);
    if (at !== null) return { ...none, at };
  }
  const appended = draftStructure.length - currentStructure.length;
  const pendingPaths = new Set();
  for (let i = currentStructure.length; i < draftStructure.length; i++) pendingPaths.add(`structure[${i}].folder`);

  const currentAudit = current.audit ?? {};
  const draftAudit = draft.audit ?? {};
  if (!isMapping(currentAudit) || !isMapping(draftAudit)) return { ...none, at: 'audit' };
  const auditKeys = [...new Set([...Object.keys(currentAudit), ...Object.keys(draftAudit)])].filter((key) => key !== 'exclusions');
  for (const key of auditKeys) {
    const at = firstDifference(currentAudit[key], draftAudit[key], `audit.${key}`);
    if (at !== null) return { ...none, at };
  }
  const currentExclusions = currentAudit.exclusions ?? [];
  const draftExclusions = draftAudit.exclusions ?? [];
  if (!Array.isArray(currentExclusions) || !Array.isArray(draftExclusions)) return { ...none, at: 'audit.exclusions' };
  for (let i = 0; i < currentExclusions.length; i++) {
    const at = firstDifference(currentExclusions[i], draftExclusions[i], `audit.exclusions[${i}]`);
    if (at !== null) return { ...none, at };
  }

  return { at: null, structureAdded: appended, pendingPaths };
}

/** The path of the first place where two parsed values differ (a missing value differs), or null when they are equal. */
function firstDifference(a, b, at) {
  if (a === undefined && b === undefined) return null;
  if (a === undefined || b === undefined) return at;
  if (isMapping(a) && isMapping(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const found = firstDifference(a[key], b[key], `${at}.${key}`);
      if (found !== null) return found;
    }
    return null;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i++) {
      const found = firstDifference(a[i], b[i], `${at}[${i}]`);
      if (found !== null) return found;
    }
    return null;
  }
  return a === b ? null : at;
}

function isMapping(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Copy and tree synchronisation
// ---------------------------------------------------------------------------

/**
 * Copies the campaign, without .git and the transient folders. Relative symlinks inside the
 * campaign stay relative. Relative symlinks that point outside the campaign are made absolute in
 * the copy, because a relative target would resolve to another place there; syncTree restores
 * them. Returns the rewritten links by campaign-relative path: { absolute, original }.
 */
function copyCampaign(dir, copy) {
  const restored = new Map();
  fs.cpSync(dir, copy, {
    recursive: true,
    dereference: false,
    verbatimSymlinks: true,
    filter: (src) => {
      const rel = path.relative(dir, src).split(path.sep).join('/');
      return !isExcludedFromTree(rel);
    },
  });
  for (const [rel, kind] of listTree(copy)) {
    if (kind !== 'link') continue;
    const original = fs.readlinkSync(path.join(dir, rel));
    if (path.isAbsolute(original)) continue;
    const resolved = path.resolve(path.dirname(path.join(dir, rel)), original);
    const inside = path.relative(dir, resolved);
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) continue;
    fs.rmSync(path.join(copy, rel), { force: true });
    fs.symlinkSync(resolved, path.join(copy, rel));
    restored.set(rel, { absolute: resolved, original });
  }
  return restored;
}

/** Makes the campaign tree equal to the copy: writes what differs, deletes what is gone. */
function syncTree(from, to, externalLinks = new Map()) {
  const source = listTree(from);
  const target = listTree(to);
  const emptied = new Set();

  for (const rel of target.keys()) {
    if (source.has(rel)) continue;
    fs.rmSync(path.join(to, rel), { force: true });
    for (let parent = path.posix.dirname(rel); parent !== '.'; parent = path.posix.dirname(parent)) {
      emptied.add(parent);
    }
  }

  for (const [rel, kind] of source) {
    const fromFull = path.join(from, rel);
    const toFull = path.join(to, rel);
    const current = target.get(rel);
    if (kind === 'link') {
      let linkTarget = fs.readlinkSync(fromFull);
      const external = externalLinks.get(rel);
      if (external && linkTarget === external.absolute) linkTarget = external.original;
      if (current === 'link' && fs.readlinkSync(toFull) === linkTarget) continue;
      if (current !== undefined) fs.rmSync(toFull, { force: true });
      fs.mkdirSync(path.dirname(toFull), { recursive: true });
      fs.symlinkSync(linkTarget, toFull);
    } else {
      if (current === 'file' && fs.readFileSync(fromFull).equals(fs.readFileSync(toFull))) continue;
      if (current !== undefined) fs.rmSync(toFull, { force: true });
      fs.mkdirSync(path.dirname(toFull), { recursive: true });
      fs.copyFileSync(fromFull, toFull);
    }
  }

  // Folders that the removals left empty go away; folders that were already empty stay.
  for (const dirRel of [...emptied].sort((a, b) => b.length - a.length)) {
    if (isInside(dirRel, '.campaign') || isInside(dirRel, '.git')) continue;
    const full = path.join(to, dirRel);
    if (isEmptyDir(full)) fs.rmdirSync(full);
  }
}

/** Files and symlinks of a tree, by campaign-relative path. Directories are not listed. */
function listTree(base) {
  const found = new Map();
  const walk = (rel) => {
    const full = rel === '' ? base : path.join(base, rel);
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (isExcludedFromTree(child)) continue;
      if (entry.isSymbolicLink()) found.set(child, 'link');
      else if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) found.set(child, 'file');
    }
  };
  walk('');
  return found;
}

// ---------------------------------------------------------------------------
// Drafts, review, notes
// ---------------------------------------------------------------------------

/**
 * Sorted hash of the batch: each file with its draft content, each delete by its path,
 * each source by its path and the sha256 of its content.
 */
function hashDrafts(dir, files, deletes, sources) {
  const parts = [];
  for (const rel of files) {
    const content = readBytes(path.join(dir, DRAFT_DIR, rel)) ?? Buffer.alloc(0);
    parts.push(Buffer.concat([Buffer.from(`${rel}\0`), content, Buffer.from('\0')]));
  }
  for (const rel of deletes) parts.push(Buffer.from(`delete\0${rel}\0`));
  for (const rel of sources) {
    const content = readFollowing(path.join(dir, rel)) ?? Buffer.alloc(0);
    const digest = crypto.createHash('sha256').update(content).digest('hex');
    parts.push(Buffer.from(`source\0${rel}\0${digest}\0`));
  }
  parts.sort(Buffer.compare);
  const hash = crypto.createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

/**
 * A review is needed for drafts, deletes, and Markdown sources. Two cases need none: a layout-only
 * batch, and a batch whose drafts differ from the campaign only by Markdown link markup or image
 * embeds (the author adding links to ambiguous mentions, or images, which add no facts).
 */
function needsReview(dir, files, deletes, sources) {
  // A campaign.yaml draft that only appends structure or audit exclusions, or sets workflow.auto_accept or workflow.auto_item_images (see configChange) adds no facts: it is not reviewed.
  // The plot flowchart is drawn by an agent from sheets that were already reviewed: it adds no facts.
  const structure = readStructure(dir).structure ?? [];
  const documents = files.filter((rel) => !isPlotFlowchart(structure, rel));
  const reviewed = documents.includes(CONFIG_FILE) && configChange(dir, files).errors.length === 0
    ? documents.filter((rel) => rel !== CONFIG_FILE)
    : documents;
  // Image styles and image providers are configuration, not canon: their Markdown prompts need no review.
  const markdownSources = sources.some((rel) => rel.endsWith('.md') && !isCampaignContentSource(rel));
  if (reviewed.length > 0 && deletes.length === 0 && !markdownSources && onlyLinksOrImagesChanged(dir, reviewed)) return false;
  return reviewed.length > 0 || deletes.length > 0 || markdownSources;
}

/**
 * True when every draft equals its campaign file once link and image markup is removed and blank
 * lines are collapsed (see normalizeText).
 */
function onlyLinksOrImagesChanged(dir, files) {
  return files.every((rel) => {
    const draft = readText(path.join(dir, DRAFT_DIR, rel));
    const current = readText(path.join(dir, rel));
    return draft !== null && current !== null && comparable(draft) === comparable(current);
  });
}

/** The text used to compare a draft with its campaign file: no map sections, no links, no images, normalized blank lines. */
function comparable(text) {
  return normalizeText(stripLinks(stripImages(stripMapSections(text))));
}

const MAP_OPEN = '<!-- yllir:map -->';
const MAP_CLOSE = '<!-- /yllir:map -->';

/**
 * Removes each generated map section: from a line that is exactly the opening marker to the next line
 * that is exactly the closing marker, both included. An opening marker without a closing one removes nothing.
 */
function stripMapSections(text) {
  const lines = text.split('\n');
  const kept = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].trim() === MAP_OPEN) {
      const close = lines.findIndex((line, at) => at > i && line.trim() === MAP_CLOSE);
      if (close >= 0) {
        i = close + 1;
        continue;
      }
    }
    kept.push(lines[i]);
    i += 1;
  }
  return kept.join('\n');
}

/** Removes each whole line that is only an image embed, and every inline image embed. */
function stripImages(text) {
  return text.replace(/^[ \t]*!\[[^\]]*\]\([^)]*\)[ \t]*\r?\n?/gm, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '');
}

/** Replaces every Markdown link (not an image) with its text. */
function stripLinks(text) {
  return text.replace(/(?<!!)\[([^\]]*)\]\([^)]*\)/g, '$1');
}

/** Collapses every run of two or more blank lines into one blank line. */
function normalizeText(text) {
  return text.replace(/\n[ \t]*\r?\n(?:[ \t]*\r?\n)+/g, '\n\n');
}

function isLayoutOnly(files, deletes, sources) {
  return files.length === 0 && deletes.length === 0 && sources.length === 0;
}

/** Changed paths that are the master's own edits: framework state and sources excluded. */
function dirtyPaths(changed, sources) {
  return changed
    .map((entry) => entry.path)
    .filter((rel) => !isExcludedFromTree(rel) && !sources.includes(rel))
    .sort(compareStrings);
}

function writeCheck(dir, record) {
  fs.mkdirSync(path.join(dir, ENGINE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, CHECK_FILE), `${JSON.stringify(record, null, 2)}\n`);
}

/**
 * True when review.json says APPLY, check.json passed for these drafts, and the review is not older than the check.
 * A review that carries a draftsHash (written by `engine review`) must name these drafts too; one without it
 * (older flows, the master screen's live-table review) is accepted on the outcome and the check alone.
 */
function reviewApproved(dir, draftsHash) {
  const reviewPath = path.join(dir, REVIEW_FILE);
  const checkPath = path.join(dir, CHECK_FILE);
  const review = readJson(reviewPath);
  const check = readJson(checkPath);
  if (!review || review.outcome !== 'APPLY') return false;
  if (review.draftsHash !== undefined && review.draftsHash !== draftsHash) return false;
  if (!check || check.draftsHash !== draftsHash || check.ok !== true) return false;
  return fs.statSync(reviewPath).mtimeMs >= fs.statSync(checkPath).mtimeMs;
}

function writeWorkNote(dir, finalFiles, note) {
  const [latest] = listVersions(dir, { limit: 1 });
  const lastSaved = latest ? `${latest.hash} ${latest.message}` : 'none';
  const trimmedNote = note.trim() === '' ? 'none' : note.trim();
  const lines = [
    '# Work in progress',
    `updated: ${new Date().toISOString()}`,
    `last saved: ${lastSaved}`,
    `files: ${finalFiles.join(', ')}`,
    `note: ${trimmedNote}`,
  ];
  fs.mkdirSync(path.join(dir, STATE_DIR), { recursive: true });
  fs.writeFileSync(path.join(dir, NOTE_FILE), `${lines.join('\n')}\n`);
}

function removeDrafts(dir, files) {
  const draftRoot = path.join(dir, DRAFT_DIR);
  for (const rel of files) {
    const full = path.join(draftRoot, rel);
    fs.rmSync(full, { force: true });
    let parent = path.dirname(full);
    while (parent.startsWith(`${draftRoot}${path.sep}`) && isEmptyDir(parent)) {
      fs.rmdirSync(parent);
      parent = path.dirname(parent);
    }
  }
}

/**
 * Rewrites `provenance: generated` to `provenance: master` in the frontmatter of a
 * document the master edited by hand. Returns the new text, or null when nothing changes.
 */
function masterProvenance(text) {
  const lines = text.split('\n');
  const block = findMetadataBlock(lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line)));
  if (block === null || block.close === -1) return null;
  for (let i = 1; i < block.close; i++) {
    const fixed = lines[i].replace(/^provenance:[ \t]*generated([ \t]*\r?)$/, 'provenance: master$1');
    if (fixed !== lines[i]) {
      lines[i] = fixed;
      return lines.join('\n');
    }
  }
  return null;
}

function campaignLanguage(dir) {
  const main = readConfig(dir)?.language?.main;
  return typeof main === 'string' ? main : '';
}

function removeCopy(copy) {
  if (copy) fs.rmSync(copy, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function readArgs(root, options, requireMessage) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new TypeError('root must be the path of the campaign folder');
  }
  if (options === null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  const { files = [], deletes = [], sources = [], promote = [], message, note = '', tmpRoot = os.tmpdir() } = options;
  if (typeof tmpRoot !== 'string' || tmpRoot === '') {
    throw new TypeError('tmpRoot must be a folder path');
  }
  for (const [name, list] of [['files', files], ['deletes', deletes], ['sources', sources], ['promote', promote]]) {
    if (!Array.isArray(list) || list.some((item) => typeof item !== 'string')) {
      throw new TypeError(`${name} must be a list of campaign-relative paths`);
    }
  }
  if (requireMessage && (typeof message !== 'string' || message.trim() === '')) {
    throw new TypeError('message must be a non-empty string');
  }
  if (typeof note !== 'string') {
    throw new TypeError('note must be a string');
  }
  return {
    files: [...new Set(files)],
    deletes: [...new Set(deletes)],
    sources: [...new Set(sources)],
    promote: [...new Set(promote)],
    message,
    note,
    tmpRoot,
  };
}

/**
 * Folders under .campaign/ whose files a batch may name as sources: image styles
 * (.campaign/styles/<id>/<file>) and campaign image providers (.campaign/image-providers/<id>/<file>).
 * Nothing else under .campaign/ is allowed, and files and deletes are never allowed there.
 */
const CAMPAIGN_CONTENT_DIRS = ['.campaign/styles/', '.campaign/image-providers/'];

/** True for a file inside one of CAMPAIGN_CONTENT_DIRS, at least one level below it. */
function isCampaignContentSource(rel) {
  return CAMPAIGN_CONTENT_DIRS.some((dir) => rel.startsWith(dir) && rel.length > dir.length);
}

/**
 * Null when the path may be used, otherwise the reason it may not. A source may also be a file of
 * a campaign content folder (see isCampaignContentSource); files and deletes may not.
 */
function relativeProblem(rel, markdown, { source = false } = {}) {
  if (rel === '') return 'must not be empty';
  if (rel.includes('\\') || path.posix.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) {
    return 'must be a relative path with forward slashes';
  }
  const parts = rel.split('/');
  if (parts.some((part) => part === '' || part === '.' || part === '..')) {
    return 'must be a plain relative path without . or ..';
  }
  if (parts.includes('.git')) return 'is inside a folder the framework owns';
  if (parts.includes('.campaign') && !(source && isCampaignContentSource(rel))) {
    return 'is inside a folder the framework owns';
  }
  if (markdown && !rel.endsWith('.md')) return 'must be a Markdown file ending in .md';
  return null;
}

/** Campaign-relative folders of the categories whose type passes the predicate. */
function folderPaths(structure, predicate) {
  return structure
    .filter((category) => typeof category.folder === 'string' && predicate(category.type))
    .map((category) => path.posix.normalize(category.folder).replace(/\/+$/, ''));
}

/** Files that the linker scans: those inside a scanned category and not generated (the linker never scans those). */
function linkableFiles(dir, files) {
  const structure = readStructure(dir).structure ?? [];
  const scanned = folderPaths(structure, (type) => !UNSCANNED_TYPES.has(type));
  return files.filter((rel) => scanned.some((folder) => isInside(rel, folder))
    && !isPlotFlowchart(structure, rel) && !isGenerated(dir, rel));
}

function isInside(rel, folder) {
  return rel === folder || rel.startsWith(`${folder}/`);
}

function isExcludedFromTree(rel) {
  return rel === '.git' || isInside(rel, '.git') || isInside(rel, DRAFT_DIR) || isInside(rel, STATE_DIR);
}

/** True when an existing folder between the base and the file is a symbolic link. */
function symlinkAbove(base, rel) {
  let current = base;
  for (const part of rel.split('/').slice(0, -1)) {
    current = path.join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null) return false;
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

function lstatOrNull(full) {
  try {
    return fs.lstatSync(full);
  } catch {
    return null;
  }
}

function isRegularFile(full) {
  const stat = lstatOrNull(full);
  return stat !== null && stat.isFile();
}

function isEmptyDir(full) {
  try {
    return fs.statSync(full).isDirectory() && fs.readdirSync(full).length === 0;
  } catch {
    return false;
  }
}

function readText(full) {
  try {
    return fs.readFileSync(full, 'utf8');
  } catch {
    return null;
  }
}

function readBytes(full) {
  if (!isRegularFile(full)) return null;
  return fs.readFileSync(full);
}

/** Contents of a file, following symbolic links (sources may be links to originals kept outside). */
function readFollowing(full) {
  try {
    return fs.readFileSync(full);
  } catch {
    return null;
  }
}

function readJson(full) {
  const text = readText(full);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function readConfig(dir) {
  const text = readText(path.join(dir, 'campaign.yaml'));
  if (text === null) return null;
  return parseYamlLite(text).data ?? null;
}

function rmIfExists(full) {
  fs.rmSync(full, { force: true });
}
