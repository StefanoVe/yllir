import fs from 'node:fs';
import path from 'node:path';

function isExistingFile(p) {
  try {
    return fs.existsSync(p) && fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Expands the occurrences of one CLI flag into a flat list of paths.
 * Each occurrence is first kept whole when `root` is given and the trimmed value
 * names an existing file under it, so a comma inside a file name survives.
 * Otherwise it is split on commas, each piece is trimmed and empty pieces are dropped.
 * Input order is kept and duplicates are kept: callers dedupe.
 * @param {string|string[]} values occurrences of the flag
 * @param {string|null} [root] absolute campaign root; null skips the existence check
 * @returns {string[]}
 */
export function expandPathList(values, root) {
  const list = Array.isArray(values) ? values : [values];
  const out = [];
  for (const v of list) {
    if (typeof v !== 'string') continue;
    const t = v.trim();
    if (!t) continue;
    if (root && isExistingFile(path.resolve(root, t))) {
      out.push(t);
      continue;
    }
    for (const piece of v.split(',')) {
      const p = piece.trim();
      if (p) out.push(p);
    }
  }
  return out;
}

/**
 * Same rule as expandPathList, for positional argv arrays.
 * @param {string[]} args
 * @param {string|null} [root]
 * @returns {string[]}
 */
export function parsePathListArgs(args, root) {
  return expandPathList(args, root);
}
