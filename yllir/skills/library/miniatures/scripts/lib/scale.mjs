// Reads the miniature scale of a character or creature sheet: the size of the
// creature and the height and base of its miniature, from the adapter's
// miniature_scale block. Only the public part of the sheet is read.

import { publicBody } from '../../../../../scripts/lib/public-text.mjs';

const SECTION_HEADINGS = ['statistiche', 'statistics'];

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Whole-word match: the word is not part of a longer letter or digit run.
function wordRe(word) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, 'iu');
}

function fallbackOf(scale) {
  const fb = scale?.fallback ?? { height_mm: 32, base_mm: 25 };
  return { size: 'unknown', height_mm: fb.height_mm, base_mm: fb.base_mm, source: 'fallback' };
}

function entryOf(scale, entry) {
  return { size: entry.id, height_mm: entry.height_mm, base_mm: entry.base_mm, source: 'adapter' };
}

// Returns { label, value } when a line is a `Label: value` row, with the bold markers removed.
function labelRow(line) {
  const plain = line.replace(/\*/g, '').replace(/^\s*[-+]\s+/, '').trim();
  const match = /^([^:|]+):\s*(.+)$/.exec(plain);
  return match ? { label: match[1].trim().toLowerCase(), value: match[2].trim() } : null;
}

// Returns { label, value } when a line is a two-cell table row, or null.
function tableRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.replace(/\*/g, '').trim());
  if (cells.length < 2 || cells[0] === '' || /^:?-+:?$/.test(cells[0])) return null;
  return { label: cells[0].toLowerCase(), value: cells[1] };
}

function sizeFromValue(scale, value) {
  for (const entry of scale.sizes) {
    const names = [entry.id, entry.label_it, entry.label_en].filter(Boolean);
    if (names.some((name) => wordRe(name).test(value))) return entry;
  }
  return null;
}

// Step 1: a labelled row whose label is the size label of the adapter.
function fromLabelledRow(scale, lines) {
  const labels = [scale.size.label_it, scale.size.label_en].filter(Boolean).map((l) => l.trim().toLowerCase());
  for (const line of lines) {
    const row = labelRow(line) ?? tableRow(line);
    if (!row || !labels.includes(row.label)) continue;
    const entry = sizeFromValue(scale, row.value);
    if (entry) return entryOf(scale, entry);
  }
  return null;
}

// Lines the type search may read: the statistics sections and the line right below the title.
function typeSearchLines(markdown) {
  const lines = publicBody(markdown).split(/\r?\n/);
  const picked = [];
  let titleSeen = false;
  let belowTitle = false;
  let section = null; // level of the statistics heading being read
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      if (section !== null && level <= section) section = null;
      if (section === null && SECTION_HEADINGS.includes(heading[2].trim().toLowerCase())) section = level;
      if (!titleSeen && level === 1) { titleSeen = true; belowTitle = true; }
      continue;
    }
    if (belowTitle && line.trim() !== '') { picked.push(line); belowTitle = false; continue; }
    if (section !== null) picked.push(line);
  }
  return picked;
}

// Step 2: the first whole-word size label in the type lines, longest labels first.
function fromTypeLine(scale, markdown) {
  const names = [];
  for (const entry of scale.sizes) {
    for (const name of [entry.label_it, entry.label_en]) {
      if (name) names.push({ name, entry });
    }
  }
  names.sort((a, b) => b.name.length - a.name.length);
  const text = typeSearchLines(markdown).join('\n');
  for (const { name, entry } of names) {
    if (wordRe(name).test(text)) return entryOf(scale, entry);
  }
  return null;
}

/**
 * Returns the miniature scale of a sheet from the adapter's miniature_scale block.
 * The language is accepted for the calling convention; both label languages are always tried.
 * @param {{ markdown: string, adapter: object|null, language?: string }} input
 * @returns {{ size: string, height_mm: number, base_mm: number, source: 'adapter'|'fallback' }}
 */
export function miniatureScale({ markdown, adapter }) {
  const scale = adapter?.miniature_scale;
  if (!scale) return { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' };
  const lines = publicBody(String(markdown)).split(/\r?\n/);
  return fromLabelledRow(scale, lines) ?? fromTypeLine(scale, markdown) ?? fallbackOf(scale);
}

// Prop mode: the length of a prop (a staff, an object, a place) in the miniature.
// 1 m of the real object is PROP_MM_PER_M mm of the miniature.
export const PROP_MM_PER_M = 18;

const LABELS_OF_MEASURE = ['lunghezza', 'altezza', 'length', 'height', 'dimensioni', 'size'];
const UNIT_TO_CM = {
  mm: 0.1,
  cm: 1,
  m: 100,
  in: 2.54,
  inch: 2.54,
  inches: 2.54,
  pollici: 2.54,
  ft: 30.48,
  feet: 30.48,
  piedi: 30.48,
};
// A number (decimal comma or point) followed by a unit that is not a longer word.
const MEASURE_RE = new RegExp(
  `(\\d+(?:[.,]\\d+)?)\\s*(${Object.keys(UNIT_TO_CM).join('|')})(?![\\p{L}\\p{N}])`,
  'giu',
);

// Largest measure in a text, in cm, or null when there is none.
function largestCm(text) {
  let best = null;
  for (const match of String(text).matchAll(MEASURE_RE)) {
    const value = Number.parseFloat(match[1].replace(',', '.'));
    const cm = value * UNIT_TO_CM[match[2].toLowerCase()];
    if (best === null || cm > best) best = cm;
  }
  return best === null ? null : Math.round(best * 10) / 10;
}

function titleOf(lines) {
  for (const line of lines) {
    const heading = /^#\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) return heading[1].replace(/\*/g, '').trim();
  }
  return '';
}

function lengthMmOf(realCm) {
  return Math.round((realCm * PROP_MM_PER_M) / 100 * 10) / 10;
}

function propResult(name, source, realCm) {
  if (realCm === null) return { subject: 'prop', name, source: 'unknown' };
  return { subject: 'prop', name, source, real_cm: realCm, length_mm: lengthMmOf(realCm) };
}

/**
 * Returns the length of a prop for the miniature.
 * A positive realCm from the master wins. Otherwise the public text of the sheet is read:
 * first the lines that name the prop, then, when the prop is the sheet's own subject,
 * the labelled rows (Lunghezza, Altezza, Length, Height, Dimensioni, Size).
 * @param {{ markdown: string, name?: string, realCm?: number }} input
 * @returns {{ subject: 'prop', name: string, source: 'sheet'|'master'|'unknown', real_cm?: number, length_mm?: number }}
 */
export function propScale({ markdown, name, realCm }) {
  const lines = publicBody(String(markdown)).split(/\r?\n/);
  const title = titleOf(lines);
  const propName = name || title;

  if (typeof realCm === 'number' && realCm > 0) {
    return { subject: 'prop', name: propName, source: 'master', real_cm: realCm, length_mm: lengthMmOf(realCm) };
  }

  const named = propName !== '' ? wordRe(propName) : null;
  if (named) {
    for (const line of lines) {
      if (!named.test(line)) continue;
      const cm = largestCm(line);
      if (cm !== null) return propResult(propName, 'sheet', cm);
    }
  }

  const ownSubject = !named || wordRe(propName).test(title);
  if (ownSubject) {
    for (const line of lines) {
      const row = labelRow(line) ?? tableRow(line);
      if (!row || !LABELS_OF_MEASURE.includes(row.label)) continue;
      const cm = largestCm(row.value);
      if (cm !== null) return propResult(propName, 'sheet', cm);
    }
  }

  return propResult(propName, 'unknown', null);
}
