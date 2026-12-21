// Tests for the miniature scale of a character or creature sheet.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAdapter, pluginRootFromHere } from '../../../../../scripts/lib/adapter.mjs';
import { miniatureScale, propScale, PROP_MM_PER_M } from './scale.mjs';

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

test('PROP_MM_PER_M is 18 millimetres of miniature per real metre', () => {
  assert.equal(PROP_MM_PER_M, 18);
});

test('a line naming the prop gives its measure: 1,5 m is 150 cm and 27 mm', () => {
  const result = propScale({ markdown: sheet('# Mago\n\nUn bastone di quercia lungo 1,5 m.'), name: 'bastone' });
  assert.deepEqual(result, { subject: 'prop', name: 'bastone', source: 'sheet', real_cm: 150, length_mm: 27 });
});

test('the name is matched as a whole word, case-insensitively', () => {
  const result = propScale({ markdown: sheet('# Mago\n\nIl BASTONE vale 2 m.\nBastoncino: 9 m.'), name: 'bastone' });
  assert.deepEqual(result, { subject: 'prop', name: 'bastone', source: 'sheet', real_cm: 200, length_mm: 36 });
});

test('the largest measure on the line is taken', () => {
  const result = propScale({ markdown: sheet('# Mago\n\nBastone: 80 cm, arriva a 1,2 m.'), name: 'Bastone' });
  assert.equal(result.real_cm, 120);
});

test('the sheet own subject reads a labelled row Lunghezza in bold', () => {
  const result = propScale({ markdown: sheet('# Scettro\n\n**Lunghezza**: 60 cm'), name: undefined });
  assert.deepEqual(result, { subject: 'prop', name: 'Scettro', source: 'sheet', real_cm: 60, length_mm: 10.8 });
});

test('a table row Length with feet converts 3 ft to 91,4 cm', () => {
  const result = propScale({ markdown: sheet('# Lancia\n\n| Length | 3 ft |\n|---|---|\n'), name: undefined });
  assert.equal(result.real_cm, 91.4);
  assert.equal(result.length_mm, 16.5);
});

test('inches convert with 2,54 cm each: 10 in is 25,4 cm', () => {
  const result = propScale({ markdown: sheet('# Chiave\n\nDimensioni: 10 in'), name: undefined });
  assert.equal(result.real_cm, 25.4);
});

test('millimetres convert: 500 mm is 50 cm', () => {
  const result = propScale({ markdown: sheet('# Chiave\n\nAltezza: 500 mm'), name: undefined });
  assert.equal(result.real_cm, 50);
  assert.equal(result.length_mm, 9);
});

test('a labelled row is not used for a prop that is not the sheet subject', () => {
  const result = propScale({ markdown: sheet('# Mago\n\nLunghezza: 2 m'), name: 'Anello' });
  assert.deepEqual(result, { subject: 'prop', name: 'Anello', source: 'unknown' });
});

test('no measure gives source unknown with no length', () => {
  const result = propScale({ markdown: sheet('# Anello\n\nD\'argento.'), name: undefined });
  assert.deepEqual(result, { subject: 'prop', name: 'Anello', source: 'unknown' });
});

test('a measure only inside the master-only block is not read', () => {
  const result = propScale({
    markdown: sheet('# Anello\n\nD\'argento.\n\n<!-- master -->\nLunghezza: 3 m\n<!-- /master -->\n'),
    name: undefined,
  });
  assert.deepEqual(result, { subject: 'prop', name: 'Anello', source: 'unknown' });
});

test('a master value wins over the sheet and gives source master', () => {
  const result = propScale({ markdown: sheet('# Mago\n\nBastone lungo 1,5 m.'), name: 'bastone', realCm: 200 });
  assert.deepEqual(result, { subject: 'prop', name: 'bastone', source: 'master', real_cm: 200, length_mm: 36 });
});
