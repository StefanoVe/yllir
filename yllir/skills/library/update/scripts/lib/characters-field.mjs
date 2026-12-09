// Resumable inventory and removal of the `characters` field of the plot event files (scenes)
// for characters-field-v1. The characters of a scene are derived from the character sheets its
// body links to (scene-characters.mjs), so the field is removed only when every id in it is
// linked: then no information is lost. A scene with an unlinked id stays pending until the master
// answers (link the character, or drop the field with dropUnlinked). Git is the backup.
import fs from 'node:fs';
import path from 'node:path';
import { readStructure } from '../../../../../scripts/lib/subjects.mjs';
import { findMetadataBlock } from '../../../../../scripts/lib/frontmatter.mjs';
import { parseYamlLite } from '../../../../../scripts/lib/yaml-lite.mjs';
import { sceneCharactersFromText } from '../../../../../scripts/lib/plot/scene-characters.mjs';
import { buildWorldIndex } from '../../../../../scripts/lib/world-graph.mjs';

const FIELD_LINE = /^characters:(.*)$/;
const INDENTED = /^\s+\S/;

const stripCr = (raw) => (raw.endsWith('\r') ? raw.slice(0, -1) : raw);

/**
 * Event files (scenes) of the campaign: <plot folder>/<Session>/Eventi/*.md and
 * <plot folder>/<Session>/Events/*.md, regular files only.
 * @returns {{ files: string[], errors: object[] }}
 */
export function sceneFiles(root) {
  const { structure, errors } = readStructure(root);
  if (structure === null) return { files: [], errors };
  const found = new Set();
  for (const category of structure.filter((c) => c.type === 'plot' && typeof c.folder === 'string')) {
    const plotDir = path.join(root, category.folder);
    for (const session of entries(plotDir)) {
      if (!session.isDirectory()) continue;
      for (const sub of ['Eventi', 'Events']) {
        for (const entry of entries(path.join(plotDir, session.name, sub))) {
          if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
          found.add(path.relative(root, path.join(plotDir, session.name, sub, entry.name)).split(path.sep).join('/'));
        }
      }
    }
  }
  return { files: [...found].sort(), errors: [] };
}

function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return [];
    throw err;
  }
}

/**
 * The `characters` fields of the metadata block of a text, in either metadata form.
 * An unclosed block has no readable fields. Each field is { start, end, ids, error }, where
 * [start, end) are the line indexes of the field (its key line and its block list items).
 * @param {string} text full file content
 * @returns {Array<{ start: number, end: number, ids: string[], error: string|null }>}
 */
export function findCharactersFields(text) {
  const rawLines = text.split('\n');
  const lines = rawLines.map(stripCr);
  const block = findMetadataBlock(lines);
  if (!block || block.close < 0) return [];
  const fields = [];
  for (let i = 1; i < block.close; i++) {
    const match = FIELD_LINE.exec(lines[i]);
    if (!match) continue;
    let end = i + 1;
    if (match[1].trim() === '') {
      while (end < block.close && INDENTED.test(lines[end])) end++;
    }
    const parsed = parseYamlLite(lines.slice(i, end).join('\n'));
    const value = parsed.data?.characters;
    let ids = null;
    let error = null;
    if (parsed.errors.length > 0) error = parsed.errors[0].message;
    else if (value === null || value === undefined) ids = [];
    else if (typeof value === 'string') ids = [value.trim()];
    else if (Array.isArray(value) && value.every((item) => typeof item === 'string')) ids = value.map((item) => item.trim());
    else error = 'characters must be a list of ids';
    if (ids !== null && ids.some((id) => id === '')) error = 'empty character id';
    fields.push({ start: i, end, ids: error === null ? ids : [], error });
    i = end - 1;
  }
  return fields;
}

/**
 * Characters of one scene: the ids of its field, the ones linked in its body, and the unlinked ones.
 * @param {string} root absolute path to the campaign folder
 * @param {string} file campaign-relative scene path
 * @param {string} text full content of the file
 */
export function inspectScene(root, file, text) {
  const fields = findCharactersFields(text);
  if (fields.length === 0) return { file, present: false, ids: [], linked: [], unlinked: [], readable: true, removable: false };
  const readable = fields.every((field) => field.error === null);
  const ids = [...new Set(fields.flatMap((field) => field.ids))];
  const linked = ids.length === 0 ? [] : sceneCharactersFromText(root, file, text, { includeMaster: true });
  const unlinked = ids.filter((id) => !linked.includes(id));
  return { file, present: true, ids, linked, unlinked, readable, removable: readable && unlinked.length === 0 };
}

/**
 * The text without its `characters` fields: only their lines are removed, every other byte is kept.
 * @param {string} text full file content
 * @returns {string}
 */
export function removeCharactersFields(text) {
  const fields = findCharactersFields(text);
  if (fields.length === 0) return text;
  const drop = new Set();
  for (const field of fields) for (let i = field.start; i < field.end; i++) drop.add(i);
  return text.split('\n').filter((_, i) => !drop.has(i)).join('\n');
}

/**
 * Inventory of the scenes that still carry the field, with their unlinked ids.
 * @returns {{ status: 'complete'|'pending'|'failed', scenes: Array<object>, errors: object[] }}
 */
export function scanCharacters(root) {
  root = path.resolve(root);
  const { files, errors } = sceneFiles(root);
  if (errors.length > 0) return { status: 'failed', scenes: [], errors };
  const scenes = [];
  const scanErrors = [];
  let sheets = null;
  for (const file of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, file), 'utf8');
    } catch (err) {
      scanErrors.push({ file, message: err.message });
      continue;
    }
    const inspected = inspectScene(root, file, text);
    if (!inspected.present) continue;
    if (sheets === null) sheets = sheetsById(root);
    scenes.push({
      file,
      characters: inspected.ids,
      linked: inspected.linked,
      unlinked: inspected.unlinked.map((id) => ({ id, sheet: sheets.get(id) ?? null })),
      readable: inspected.readable,
    });
  }
  if (scanErrors.length > 0) return { status: 'failed', scenes, errors: scanErrors };
  return { status: scenes.length === 0 ? 'complete' : 'pending', scenes, errors: [] };
}

/**
 * Removes the field from every scene whose ids are all linked. Idempotent: a scene without the
 * field is left alone. Pending while a scene still has the field (an unlinked id, or an unreadable one).
 * @param {string} root campaign folder
 * @param {{ dryRun?: boolean }} [opts] a dry run writes nothing and reports what would change
 * @returns {{ status: 'complete'|'pending'|'failed', changed: string[], errors: object[] }}
 */
export function applyCharactersField(root, { dryRun = false } = {}) {
  root = path.resolve(root);
  const { files, errors } = sceneFiles(root);
  if (errors.length > 0) return { status: 'failed', changed: [], errors: errors.map((e) => ({ code: 'characters-scan-failed', message: e.message, file: e.file })) };
  const changed = [];
  let pending = false;
  for (const file of files) {
    const abs = path.join(root, file);
    let text;
    try {
      text = fs.readFileSync(abs, 'utf8');
    } catch (err) {
      return { status: 'failed', changed, errors: [{ code: 'characters-scan-failed', message: err.message, file }] };
    }
    const inspected = inspectScene(root, file, text);
    if (!inspected.present) continue;
    if (!inspected.removable) {
      pending = true;
      continue;
    }
    if (!dryRun) fs.writeFileSync(abs, removeCharactersFields(text));
    changed.push(file);
  }
  return { status: pending ? 'pending' : 'complete', changed, errors: [] };
}

/**
 * Removes the field from one scene. Without dropUnlinked the field goes only when every id is
 * linked; with dropUnlinked (the master said the unlinked characters are not in the scene) it goes anyway.
 * @param {string} root campaign folder
 * @param {string} file campaign-relative scene path
 * @param {{ dropUnlinked?: boolean }} [opts]
 * @returns {{ status: 'removed'|'not-present'|'pending'|'failed', changed: string[], unlinked: string[], errors: object[] }}
 */
export function removeCharactersField(root, file, { dropUnlinked = false } = {}) {
  root = path.resolve(root);
  const { files, errors } = sceneFiles(root);
  if (errors.length > 0) return { status: 'failed', changed: [], unlinked: [], errors };
  const rel = String(file).split(path.sep).join('/');
  if (!files.includes(rel)) {
    return { status: 'failed', changed: [], unlinked: [], errors: [{ code: 'not-a-scene', message: `${rel} is not a scene of the campaign`, file: rel }] };
  }
  const abs = path.join(root, rel);
  let text;
  try {
    text = fs.readFileSync(abs, 'utf8');
  } catch (err) {
    return { status: 'failed', changed: [], unlinked: [], errors: [{ code: 'characters-scan-failed', message: err.message, file: rel }] };
  }
  const inspected = inspectScene(root, rel, text);
  if (!inspected.present) return { status: 'not-present', changed: [], unlinked: [], errors: [] };
  if (!inspected.removable && !dropUnlinked) {
    return { status: 'pending', changed: [], unlinked: inspected.unlinked, errors: [] };
  }
  fs.writeFileSync(abs, removeCharactersFields(text));
  return { status: 'removed', changed: [rel], unlinked: inspected.unlinked, errors: [] };
}

/** Character id -> campaign-relative sheet path, for the ids the scan reports. */
function sheetsById(root) {
  const map = new Map();
  let index;
  try {
    index = buildWorldIndex(root);
  } catch {
    return map;
  }
  for (const subject of Array.isArray(index?.subjects) ? index.subjects : []) {
    if (!map.has(subject.id)) map.set(subject.id, subject.file);
  }
  return map;
}
