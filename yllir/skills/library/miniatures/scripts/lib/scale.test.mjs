// Tests for the miniature scale of a character or creature sheet.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapter, pluginRootFromHere } from '../../../../../scripts/lib/adapter.mjs';
import { miniatureScale } from './scale.mjs';

const dnd = loadAdapter(pluginRootFromHere(), 'dnd-2024');
assert.equal(dnd.ok, true, 'the dnd-2024 adapter must load for these tests');
const adapter = dnd.adapter;

const sheet = (body) => `---\nkind: creature\n---\n${body}`;

test('labelled row "Taglia: Grande" gives large with the adapter measures', () => {
  const result = miniatureScale({
    markdown: sheet('# Orco\n\nTaglia: Grande\n\n## Statistiche\n\nCA 13.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'large', height_mm: 56, base_mm: 50, source: 'adapter' });
});

test('bold label and case-insensitive value still match the labelled row', () => {
  const result = miniatureScale({
    markdown: sheet('# Orco\n\n**Taglia**: grande\n'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'large', height_mm: 56, base_mm: 50, source: 'adapter' });
});

test('table row "| Size | Huge |" gives huge', () => {
  const result = miniatureScale({
    markdown: sheet('# Gigante\n\n| Size | Huge |\n|---|---|\n| AC | 15 |\n'),
    adapter,
    language: 'en',
  });
  assert.deepEqual(result, { size: 'huge', height_mm: 80, base_mm: 75, source: 'adapter' });
});

test('type line under Statistiche "Bestia Mastodontica" gives gargantuan', () => {
  const result = miniatureScale({
    markdown: sheet('# Drago\n\nUn essere antico.\n\n## Statistiche\n\nBestia Mastodontica, caotica.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'gargantuan', height_mm: 110, base_mm: 100, source: 'adapter' });
});

test('type line in the line right below the title is read', () => {
  const result = miniatureScale({
    markdown: sheet('# Drago\n\nBestia Enorme.\n\n## Natura\n\nGargantuan, a suo dire.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'huge', height_mm: 80, base_mm: 75, source: 'adapter' });
});

test('a size word outside Statistiche and outside the title line is ignored', () => {
  const result = miniatureScale({
    markdown: sheet('# Ombra\n\nCreatura nota.\n\n## Natura\n\nUn posto grande e buio.\n\n## Statistiche\n\nNessuna statistica.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});

test('whole words only: Grandissima does not match Grande', () => {
  const result = miniatureScale({
    markdown: sheet('# Ombra\n\n## Statistiche\n\nGrandissima bestia.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});

test('no size anywhere gives the adapter fallback with size unknown', () => {
  const result = miniatureScale({
    markdown: sheet('# Ombra\n\n## Statistiche\n\nNessuna statistica.'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});

test('"Grande" only inside the master-only block gives the fallback', () => {
  const result = miniatureScale({
    markdown: sheet('# Ombra\n\n## Statistiche\n\nNiente.\n\n<!-- master -->\nTaglia: Grande\nBestia Grande.\n<!-- /master -->\n'),
    adapter,
    language: 'it',
  });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});

test('an adapter without miniature_scale gives the core fallback 32 / 25', () => {
  const result = miniatureScale({
    markdown: sheet('# Orco\n\nTaglia: Grande\n'),
    adapter: { id: 'no-scale' },
    language: 'it',
  });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});

test('a missing adapter gives the core fallback 32 / 25', () => {
  const result = miniatureScale({ markdown: sheet('# Orco\n'), adapter: null, language: 'it' });
  assert.deepEqual(result, { size: 'unknown', height_mm: 32, base_mm: 25, source: 'fallback' });
});
