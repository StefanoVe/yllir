// Deterministic check of the build-world outline (.campaign/drafts/outline.md):
// the shape of each line, the kinds, the ids, the locations and the relations.
// The agent writes the outline; this module only checks it against the world index.

import fs from 'node:fs';
import path from 'node:path';
import { buildWorldIndex, KINDS, RELATION_TYPES } from '../world-graph.mjs';

export const OUTLINE_FILE = '.campaign/drafts/outline.md';
const SECTIONS = { Full: 'full', Sketches: 'sketches', Seed: 'seed' };
const NUMBER_RE = /^-?\d+(\.\d+)?$/;
const FIELD_SEPARATOR = ' | ';
const FIELD_COUNT = 7;

const where = (line, id) => (id ? `line ${line} (${id})` : `line ${line}`);

/** A flow list `[a, b]` or `[]` as an array of ids, or null when the text is not one. */
function parseFlowList(text) {
  const match = /^\[(.*)\]$/.exec(text);
  if (match === null) return null;
  const inner = match[1].trim();
  if (inner === '') return [];
  const items = inner.split(',').map((item) => item.trim());
  return items.every((item) => item !== '') ? items : null;
}

/**
 * Checks the outline of the campaign.
 * @param {string} root campaign folder
 * @returns {{ ok: boolean, full: string[], sketches: string[], errors: string[], warnings: string[] }}
 */
export function outlineCheck(root) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, OUTLINE_FILE), 'utf8');
  } catch {
    return { ok: false, full: [], sketches: [], errors: [`${OUTLINE_FILE} not found`], warnings: [] };
  }

  const errors = [];
  const warnings = [];
  const seenHeadings = new Set();
  const entries = [];
  const firstLineOfId = new Map();
  let section = null;

  // Pass 1: headings, and the shape of every outline line.
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (trimmed === '') return;

    const heading = /^##\s+(.*)$/.exec(trimmed);
    if (heading !== null) {
      const name = heading[1].trim();
      section = Object.hasOwn(SECTIONS, name) ? SECTIONS[name] : 'other';
      if (section === 'full' || section === 'sketches') seenHeadings.add(section);
      return;
    }
    if (/^#(\s|$)/.test(trimmed)) return; // the title of the file
    if (section === null) {
      errors.push(`line ${line}: outline line before ## Full or ## Sketches`);
      return;
    }
    if (section === 'seed' || section === 'other' || trimmed === '- none') return;

    const fields = raw.replace(/\s+$/, '').split(FIELD_SEPARATOR).map((field) => field.trim());
    if (fields.length !== FIELD_COUNT) {
      errors.push(`${where(line)}: ${fields.length} fields, expected ${FIELD_COUNT} separated by " | "`);
      return;
    }
    const [title, id, kind, location, relations, sentence, when] = fields;
    const entry = { line, section, title, id, kind, location, relations, sentence, when };
    entries.push(entry);

    if (title === '') errors.push(`${where(line, id)}: empty title`);
    if (id === '') {
      errors.push(`${where(line)}: empty id`);
    } else if (firstLineOfId.has(id)) {
      errors.push(`${where(line, id)}: duplicate id, first used on line ${firstLineOfId.get(id)}`);
    } else {
      firstLineOfId.set(id, line);
    }
    if (sentence === '') errors.push(`${where(line, id)}: empty sentence`);
    if (!KINDS.includes(kind)) {
      errors.push(`${where(line, id)}: kind "${kind}" is not one of ${KINDS.join(', ')}`);
    }
  });

  if (!seenHeadings.has('full')) errors.push(`no "## Full" heading in ${OUTLINE_FILE}`);
  if (!seenHeadings.has('sketches')) errors.push(`no "## Sketches" heading in ${OUTLINE_FILE}`);

  // Pass 2: locations, relations and times, against the outline and the world index.
  const world = buildWorldIndex(root);
  const worldIds = new Set(world.subjects.map((subject) => subject.id));
  const worldPlaces = new Set(world.subjects.filter((subject) => subject.kind === 'place').map((subject) => subject.id));
  const outlinedPlaces = new Set(entries.filter((entry) => entry.kind === 'place').map((entry) => entry.id));
  const knownPlaces = new Set([...outlinedPlaces, ...worldPlaces]);
  const knownSubjects = new Set([...firstLineOfId.keys(), ...worldIds]);
  const worldById = new Map(world.subjects.map((subject) => [subject.id, subject]));

  for (const entry of entries) {
    const { line, id, kind, location, relations, when } = entry;
    const label = where(line, id);

    const existing = worldById.get(id);
    if (existing !== undefined) {
      if (existing.sketch === true) {
        warnings.push(`${label}: id "${id}" already exists in the campaign as a sketch; expanding it belongs to write-document, not to this outline`);
      } else {
        errors.push(`${label}: id "${id}" already exists in the campaign as a full document; reference it, do not outline it`);
      }
    }

    const places = parseFlowList(location);
    if (places === null) {
      errors.push(`${label}: location "${location}" is not a flow list [a, b] or []`);
    } else {
      for (const place of places) {
        if (!knownPlaces.has(place)) errors.push(`${label}: location "${place}" is not a place (outlined as place, or in the world)`);
      }
      if (places.length === 0 && (kind === 'character' || kind === 'creature')) {
        warnings.push(`${label}: ${kind} without a location`);
      }
    }

    if (relations === '') {
      errors.push(`${label}: relations is empty, write none`);
    } else if (relations !== 'none') {
      for (const item of relations.split(',').map((part) => part.trim())) {
        const colon = item.indexOf(':');
        if (colon < 0) {
          errors.push(`${label}: relation "${item}" is not type:to`);
          continue;
        }
        const type = item.slice(0, colon).trim();
        const to = item.slice(colon + 1).trim();
        if (!RELATION_TYPES.includes(type)) {
          errors.push(`${label}: relation type "${type}" is not one of ${RELATION_TYPES.join(', ')}`);
        }
        if (to === '') {
          errors.push(`${label}: relation "${item}" has no target`);
        } else if (!knownSubjects.has(to)) {
          errors.push(`${label}: relation target "${to}" is neither an outlined id nor a subject of the world`);
        }
      }
    }

    if (kind === 'event') {
      if (!NUMBER_RE.test(when)) errors.push(`${label}: when "${when}" must be a number for an event`);
    } else if (when !== '-') {
      errors.push(`${label}: when must be - for kind ${kind}, found "${when}"`);
    }
  }

  const full = entries.filter((entry) => entry.section === 'full').map((entry) => entry.id).filter(Boolean);
  const sketches = entries.filter((entry) => entry.section === 'sketches').map((entry) => entry.id).filter(Boolean);
  if (seenHeadings.has('sketches') && sketches.length === 0) {
    warnings.push('no sketches in the outline: every subject is a full document');
  }

  return { ok: errors.length === 0, full, sketches, errors, warnings };
}
