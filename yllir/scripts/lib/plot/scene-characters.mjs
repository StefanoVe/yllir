// Characters of a plot scene or event, derived from the character sheets it links to.
// Only Markdown links count: a character named in plain text does not. Links in the
// master-only block are ignored unless the caller asks for them. Read-only, no model.

import fs from 'node:fs';
import path from 'node:path';
import { buildWorldIndex } from '../world-graph.mjs';
import { canonicalInternalPath } from '../subjects.mjs';
import { parseFrontmatter } from '../frontmatter.mjs';
import { analyzeMarkdown } from '../zones.mjs';

// Templates of character sheets (in addition to kind: character).
const CHARACTER_TEMPLATES = new Set(['npc', 'vendor', 'enemy', 'creature']);
const CHARACTER_KINDS = new Set(['character', 'creature']);
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Character ids of the character sheets linked from the body of a scene file, unique and in
 * order of first appearance.
 * @param {string} root absolute path to the campaign folder
 * @param {string} sceneFile campaign-relative path of the scene or event file
 * @param {{ includeMaster?: boolean, index?: { subjects: object[] } }} [opts] includeMaster counts the
 *   links of the master-only block; index is a prebuilt buildWorldIndex(root) result, used instead of
 *   building the index again
 * @returns {string[]} character ids; [] when the file is unreadable or the index is broken
 */
export function sceneCharacters(root, sceneFile, opts = {}) {
  const text = readText(root, sceneFile);
  if (text === null) return [];
  return sceneCharactersFromText(root, sceneFile, text, opts);
}

/**
 * Same as sceneCharacters, for a file whose text is already read.
 * @param {string} root absolute path to the campaign folder
 * @param {string} sceneFile campaign-relative path of the scene or event file (base of its relative links)
 * @param {string} text full content of the file
 * @param {{ includeMaster?: boolean, index?: { subjects: object[] } }} [opts] index is a prebuilt
 *   buildWorldIndex(root) result: when given it is used as is, so a caller that reads many files
 *   builds the index once. Without it, the index is built from disk on each call.
 * @returns {string[]}
 */
export function sceneCharactersFromText(root, sceneFile, text, opts = {}) {
  const includeMaster = opts?.includeMaster === true;
  const parsed = parseFrontmatter(String(text));
  const zones = analyzeMarkdown(parsed.body ?? '', parsed.bodyStartLine ?? 1);

  const linkedSheets = [];
  for (const line of zones.lines) {
    if (line.inMaster && !includeMaster) continue;
    for (const span of Array.isArray(line.spans) ? line.spans : []) {
      if (span.kind !== 'link' || typeof span.target !== 'string') continue;
      const sheet = resolveLinkedSheet(root, sceneFile, span.target);
      if (sheet !== null) linkedSheets.push(sheet);
    }
  }
  if (linkedSheets.length === 0) return [];

  const subjectBySheet = characterSubjectsBySheet(root, opts?.index);
  const ids = [];
  for (const sheet of linkedSheets) {
    const subject = subjectBySheet.get(sheet);
    if (subject !== undefined && !ids.includes(subject.id)) ids.push(subject.id);
  }
  return ids;
}

/**
 * True for a character subject: kind character or creature, or a character template
 * (npc, vendor, enemy, creature) in the metadata of its sheet.
 * @param {string} root absolute path to the campaign folder
 * @param {{ kind?: string|null, file: string }} subject an entry of buildWorldIndex(root).subjects
 * @returns {boolean}
 */
export function isCharacterSubject(root, subject) {
  if (CHARACTER_KINDS.has(subject.kind)) return true;
  const text = readText(root, subject.file);
  if (text === null) return false;
  const { data } = parseFrontmatter(text);
  return data !== null && typeof data === 'object' && CHARACTER_TEMPLATES.has(data.template);
}

/**
 * Campaign-relative canonical path a link target points to, or null when the target is not a
 * campaign file (URLs, absolute paths, empty paths, paths outside the campaign).
 * @param {string} root absolute path to the campaign folder
 * @param {string} fromFile campaign-relative path of the file that holds the link
 * @param {string} target the raw link target, possibly with a #anchor
 * @returns {string|null}
 */
export function resolveLinkedSheet(root, fromFile, target) {
  if (SCHEME.test(target) || target.startsWith('/')) return null;
  const hash = target.indexOf('#');
  const rawPath = hash < 0 ? target : target.slice(0, hash);
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (decoded === '') return null;
  const rel = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), decoded));
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) return null;
  return canonicalInternalPath(root, rel);
}

/**
 * Character subjects of the campaign keyed by the canonical path of their sheet.
 * Uses the prebuilt index when one with a subjects array is given, otherwise builds it once per
 * call; a broken index gives an empty map.
 * @param {string} root absolute path to the campaign folder
 * @param {{ subjects: object[] }} [prebuilt] a buildWorldIndex(root) result
 * @returns {Map<string, { id: string }>}
 */
function characterSubjectsBySheet(root, prebuilt) {
  const bySheet = new Map();
  let index = prebuilt;
  if (!Array.isArray(prebuilt?.subjects)) {
    try {
      index = buildWorldIndex(root);
    } catch {
      return bySheet;
    }
  }
  const subjects = Array.isArray(index?.subjects) ? index.subjects : [];
  for (const subject of subjects) {
    if (!isCharacterSubject(root, subject)) continue;
    bySheet.set(canonicalInternalPath(root, subject.file), subject);
  }
  return bySheet;
}

/** Text of a campaign file, or null when it cannot be read. */
function readText(root, rel) {
  try {
    return fs.readFileSync(path.join(root, rel), 'utf8');
  } catch {
    return null;
  }
}
