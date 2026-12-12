/**
 * Fuzzy word matching for typo-tolerant search.
 *
 * All inputs are expected to be already case- and accent-folded lowercase words.
 * Lengths are counted in code points, so accented or astral characters count once.
 */

/**
 * Optimal string alignment distance (Damerau-Levenshtein without repeated edits).
 * Insertion, deletion, substitution and the swap of two neighbouring letters each cost 1.
 * Returns `limit + 1` as soon as the distance is known to exceed `limit`.
 */
export function editDistance(a: string, b: string, limit: number): number {
  const x = [...a];
  const y = [...b];
  const n = x.length;
  const m = y.length;
  if (Math.abs(n - m) > limit) return limit + 1;

  let prev2: number[] = [];
  let prev: number[] = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur: number[] = new Array<number>(m + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    // Every later row can only grow from this minimum, so the answer already exceeds the limit.
    if (rowMin > limit) return limit + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m] > limit ? limit + 1 : prev[m];
}

/**
 * Maximum typo distance allowed for a word: 0 under 4 characters, 1 for 4 to 7, 2 for 8 or more.
 */
export function toleranceFor(word: string): number {
  const length = [...word].length;
  if (length < 4) return 0;
  if (length < 8) return 1;
  return 2;
}

/**
 * The vocabulary word closest to `word`, if it lies within `toleranceFor(word)`.
 * A word equal to `word` is never returned. Ties go to the smaller distance, then to the
 * alphabetically smaller word. Returns undefined when no word is close enough.
 */
export function closestWord(word: string, vocabulary: readonly string[]): string | undefined {
  const tolerance = toleranceFor(word);
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of vocabulary) {
    if (candidate === word) continue;
    const distance = editDistance(word, candidate, tolerance);
    if (distance > tolerance) continue;
    if (
      best === undefined ||
      distance < bestDistance ||
      (distance === bestDistance && candidate < best)
    ) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
