// In-memory search index of the campaign documents, one per view. Rebuilt when the
// set of Markdown files or their modification times change; the check runs at most
// once per second per campaign. invalidateDocsIndex() forces a rebuild. Owner: docs engineer.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Ctx } from '../context.js';
import {
  listCampaignDocuments,
  readCampaignConfig,
  type CampaignConfig,
  type CampaignDocFile,
  type DocModules,
} from './scan.js';
import { headingTitle, partsForView, plainTextOf, type Part, type View } from './markdown.js';
import { closestWord, editDistance, toleranceFor } from './fuzzy.js';

export interface SearchDoc {
  path: string;
  title: string;
  masterOnly: boolean;
  /** Plain text of the indexed parts of the document (original case and accents). */
  text: string;
  /** Folded text of `text`, and the map from folded positions to positions in `text`. */
  folded: string;
  map: number[];
  /** Folded word list of the body and of the title. */
  words: Array<{ word: string; pos: number }>;
  titleWords: string[];
  /** Folded words of each alias, with the alias as written. */
  aliasWords: Array<{ word: string; alias: string }>;
}

export interface SearchIndex {
  view: View;
  docs: SearchDoc[];
  /** Distinct folded words of all titles and aliases. */
  vocabulary: string[];
}

interface CacheEntry {
  checkedAt: number;
  stamp: string;
  docs: CampaignDocFile[];
  config: CampaignConfig;
  indexes: Map<View, Promise<SearchIndex>>;
}

const caches = new Map<string, CacheEntry>();
const CHECK_INTERVAL_MS = 1000;
const WORD = /[\p{L}\p{N}]+/gu;

/** Drops the cached index of one campaign, or of every campaign when none is given. */
export function invalidateDocsIndex(campaignRoot?: string): void {
  if (campaignRoot === undefined) caches.clear();
  else caches.delete(campaignRoot);
}

function stampOf(docs: CampaignDocFile[]): string {
  return docs.map((doc) => `${doc.rel}@${doc.mtimeMs}`).join('\n');
}

function fileTitle(rel: string): string {
  return path.posix.basename(rel, path.posix.extname(rel));
}

function wordsOf(folded: string): Array<{ word: string; pos: number }> {
  const out: Array<{ word: string; pos: number }> = [];
  for (const match of folded.matchAll(WORD)) out.push({ word: match[0], pos: match.index ?? 0 });
  return out;
}

/** The `aliases` of a parsed frontmatter: non-empty trimmed strings only, [] when absent or invalid. */
function aliasesOf(data: unknown): string[] {
  if (typeof data !== 'object' || data === null) return [];
  const aliases = (data as { aliases?: unknown }).aliases;
  if (!Array.isArray(aliases)) return [];
  const out: string[] = [];
  for (const item of aliases) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed !== '') out.push(trimmed);
  }
  return out;
}

async function buildIndex(
  ctx: Ctx,
  view: View,
  mods: DocModules,
  docs: CampaignDocFile[],
  config: CampaignConfig,
): Promise<SearchIndex> {
  const out: SearchDoc[] = [];
  for (const doc of docs) {
    const masterOnly = !config.isPublic(doc.rel);
    if (view === 'public' && masterOnly) continue;
    let text: string;
    try {
      text = await fs.readFile(path.join(ctx.campaignRoot, doc.rel), 'utf8');
    } catch {
      continue;
    }
    const parsed = mods.frontmatter.parseFrontmatter(text) as { body: string; data?: unknown };
    const body = parsed.body;
    const aliases = aliasesOf(parsed.data);
    const marker = mods.publicText.MASTER_MARKER;
    const parts: Part[] = partsForView(body, masterOnly, view, marker);
    const plain = parts.map((part) => plainTextOf(part.source)).join('\n');
    const title = parts.map((part) => headingTitle(part.source)).find((t) => t !== null) ?? fileTitle(doc.rel);
    const { folded, map } = mods.fold.foldText(plain);
    const titleFolded = mods.fold.foldText(title).folded;
    out.push({
      path: doc.rel,
      title,
      masterOnly,
      text: plain,
      folded,
      map,
      words: wordsOf(folded),
      titleWords: titleFolded.match(WORD) ?? [],
      aliasWords: aliases.flatMap((alias) =>
        (mods.fold.foldText(alias).folded.match(WORD) ?? []).map((word) => ({ word, alias })),
      ),
    });
  }
  const vocabulary = [
    ...new Set(out.flatMap((doc) => [...doc.titleWords, ...doc.aliasWords.map((entry) => entry.word)])),
  ].sort();
  return { view, docs: out, vocabulary };
}

/** The search index of a view, rebuilt when the campaign documents changed. */
export async function getSearchIndex(ctx: Ctx, view: View, mods: DocModules): Promise<SearchIndex> {
  const key = ctx.campaignRoot;
  const now = Date.now();
  let entry = caches.get(key);
  if (!entry || now - entry.checkedAt >= CHECK_INTERVAL_MS) {
    const docs = await listCampaignDocuments(ctx.campaignRoot);
    const stamp = stampOf(docs);
    if (!entry || entry.stamp !== stamp) {
      entry = {
        checkedAt: now,
        stamp,
        docs,
        config: await readCampaignConfig(ctx, mods),
        indexes: new Map(),
      };
      caches.set(key, entry);
    } else {
      entry.checkedAt = now;
    }
  }
  let index = entry.indexes.get(view);
  if (!index) {
    index = buildIndex(ctx, view, mods, entry.docs, entry.config);
    entry.indexes.set(view, index);
  }
  return index;
}

/** Text of a snippet of about 140 characters around the position `at` of `text`. */
function snippetAt(text: string, at: number): string {
  const start = Math.max(0, at - 60);
  const end = Math.min(text.length, at + 80);
  let snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (start > 0) snippet = `…${snippet}`;
  if (end < text.length) snippet = `${snippet}…`;
  return snippet;
}

export interface SearchResult {
  path: string;
  title: string;
  snippet: string;
  masterOnly: boolean;
  /** Title or alias as written that the query resembles; absent for exact and prefix results. */
  similarTo?: string;
}

/** The title or alias word closest to one query term that no exact or prefix hit covers. */
interface FuzzyCandidate {
  distance: number;
  /** The title, or the alias as written, that the word belongs to. */
  text: string;
  fromAlias: boolean;
}

/**
 * Distance between a query term and a word of a title or alias. For terms of 5 letters or
 * more, the term is also compared with the first letters of the word (as many as the term),
 * so a half-typed word with a typo still matches. Shorter terms use whole words only.
 */
function termDistance(term: string, word: string, tolerance: number): number {
  const whole = editDistance(term, word, tolerance);
  const length = [...term].length;
  if (length < 5) return whole;
  const head = [...word].slice(0, length).join('');
  return Math.min(whole, editDistance(term, head, tolerance));
}

/**
 * The title or alias word of a document closest to a query term, within `tolerance`.
 * Title words are read first, so on equal distance a title wins over an alias.
 * Returns undefined when no word of the document is close enough.
 */
function closestTitleOrAlias(doc: SearchDoc, term: string, tolerance: number): FuzzyCandidate | undefined {
  let best: FuzzyCandidate | undefined;
  for (const word of doc.titleWords) {
    const distance = termDistance(term, word, tolerance);
    if (distance <= tolerance && (best === undefined || distance < best.distance)) {
      best = { distance, text: doc.title, fromAlias: false };
    }
  }
  for (const entry of doc.aliasWords) {
    const distance = termDistance(term, entry.word, tolerance);
    if (distance <= tolerance && (best === undefined || distance < best.distance)) {
      best = { distance, text: entry.alias, fromAlias: true };
    }
  }
  return best;
}

/**
 * Searches an index. Every term of the query must match a word (whole word or prefix),
 * case and accent insensitive. Title matches weigh more than body matches.
 * Documents that match every term exactly or by prefix come first (tier 0), and among them those
 * whose title has a whole word equal to every term come before the others. Documents where
 * some term only matches a title or alias through a typo follow (tier 1), with `similarTo`.
 */
export function searchIndex(index: SearchIndex, query: string, fold: DocModules['fold'], limit = 30): SearchResult[] {
  const terms = fold
    .foldForm(query.slice(0, 200))
    .split(/[^\p{L}\p{N}]+/u)
    .filter((term) => term !== '');
  if (terms.length === 0) return [];

  const exact: Array<{ score: number; wholeTitle: boolean; result: SearchResult }> = [];
  const similar: Array<{ score: number; distance: number; aliasMatches: number; result: SearchResult }> = [];
  for (const doc of index.docs) {
    let score = 0;
    let firstBodyPos = -1;
    let matchesAll = true;
    let distance = 0;
    let aliasMatches = 0;
    let similarTo: { distance: number; text: string } | undefined;
    let wholeTitle = true;
    for (const term of terms) {
      const titleHit = doc.titleWords.some((word) => word.startsWith(term));
      let bodyCount = 0;
      for (const { word, pos } of doc.words) {
        if (!word.startsWith(term)) continue;
        bodyCount++;
        if (firstBodyPos < 0 || pos < firstBodyPos) firstBodyPos = pos;
      }
      if (!titleHit && bodyCount === 0) {
        const tolerance = toleranceFor(term);
        const candidate = tolerance > 0 ? closestTitleOrAlias(doc, term, tolerance) : undefined;
        if (candidate === undefined) {
          matchesAll = false;
          break;
        }
        distance += candidate.distance;
        if (candidate.fromAlias) aliasMatches++;
        if (similarTo === undefined || candidate.distance < similarTo.distance) {
          similarTo = { distance: candidate.distance, text: candidate.text };
        }
        continue;
      }
      if (!doc.titleWords.includes(term)) wholeTitle = false;
      if (titleHit) score += 5;
      score += Math.min(bodyCount, 20);
    }
    if (!matchesAll) continue;
    // firstBodyPos is a folded position of the first body match of any exactly matched term.
    const snippet =
      firstBodyPos >= 0
        ? snippetAt(doc.text, doc.map[firstBodyPos] ?? 0)
        : snippetAt(doc.text, 0);
    const result: SearchResult = { path: doc.path, title: doc.title, snippet, masterOnly: doc.masterOnly };
    if (similarTo === undefined) {
      exact.push({ score, wholeTitle, result });
    } else {
      result.similarTo = similarTo.text;
      similar.push({ score, distance, aliasMatches, result });
    }
  }

  exact.sort(
    (a, b) =>
      Number(b.wholeTitle) - Number(a.wholeTitle) ||
      b.score - a.score ||
      a.result.title.localeCompare(b.result.title) ||
      (a.result.path < b.result.path ? -1 : 1),
  );
  similar.sort(
    (a, b) =>
      a.distance - b.distance ||
      a.aliasMatches - b.aliasMatches ||
      b.score - a.score ||
      a.result.title.localeCompare(b.result.title) ||
      (a.result.path < b.result.path ? -1 : 1),
  );
  // Exact results fill the limit first, so similar results never displace them.
  const out = exact.slice(0, limit).map((entry) => entry.result);
  for (const entry of similar) {
    if (out.length >= limit) break;
    out.push(entry.result);
  }
  return out;
}

const SEPARATOR = /[^\p{L}\p{N}]+/u;

/** True when some word of the title or alias vocabulary, or of any document body, starts with `term`. Stops at the first hit. */
function isKnownTerm(index: SearchIndex, term: string): boolean {
  for (const word of index.vocabulary) if (word.startsWith(term)) return true;
  for (const doc of index.docs) {
    for (const { word } of doc.words) if (word.startsWith(term)) return true;
  }
  return false;
}

/** The word as written in a title or alias whose folded form equals `folded`; the first one found. */
function writtenFormOf(index: SearchIndex, folded: string, fold: DocModules['fold']): string | undefined {
  for (const doc of index.docs) {
    for (const word of [...doc.title.split(SEPARATOR), ...doc.aliasWords.flatMap((entry) => entry.alias.split(SEPARATOR))]) {
      if (word !== '' && fold.foldForm(word) === folded) return word;
    }
  }
  return undefined;
}

/**
 * "Did you mean" suggestion for a query with few exact results. Returns undefined when
 * `exactCount` is 3 or more, when every query word is known, or when the first unknown word
 * has no close word in the vocabulary. Otherwise returns the whole query, typed as the master
 * wrote it, with that unknown word replaced by the closest real word as written in a title or alias.
 */
export function suggestFor(
  index: SearchIndex,
  query: string,
  fold: DocModules['fold'],
  exactCount: number,
): string | undefined {
  if (exactCount >= 3) return undefined;
  const text = query.slice(0, 200);
  const terms = fold
    .foldForm(text)
    .split(SEPARATOR)
    .filter((term) => term !== '');
  const unknownAt = terms.findIndex((term) => !isKnownTerm(index, term));
  if (unknownAt < 0) return undefined;
  const closest = closestWord(terms[unknownAt], index.vocabulary);
  if (closest === undefined) return undefined;
  const replacement = writtenFormOf(index, closest, fold) ?? closest;
  const typed = text.split(SEPARATOR).filter((word) => word !== '');
  const words = typed.length === terms.length ? typed : terms;
  return words.map((word, i) => (i === unknownAt ? replacement : word)).join(' ');
}
