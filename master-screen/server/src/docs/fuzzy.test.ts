import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { closestWord, editDistance, toleranceFor } from './fuzzy.js';

describe('editDistance', () => {
  it('returns 0 for identical words', () => {
    assert.equal(editDistance('merivale', 'merivale', 2), 0);
  });

  it('counts one substitution as 1', () => {
    assert.equal(editDistance('merivale', 'merivalx', 2), 1);
  });

  it('counts one insertion as 1', () => {
    assert.equal(editDistance('merivale', 'merivaale', 2), 1);
  });

  it('counts one deletion as 1', () => {
    assert.equal(editDistance('merivale', 'mervale', 2), 1);
  });

  it('counts a swap of neighbouring letters as 1', () => {
    assert.equal(editDistance('merviale', 'merivale', 2), 1);
  });

  it('returns limit + 1 when the length difference exceeds the limit', () => {
    assert.equal(editDistance('abc', 'xyzxyz', 1), 2);
  });

  it('returns limit + 1 when every row of the matrix exceeds the limit', () => {
    assert.equal(editDistance('abcdef', 'uvwxyz', 1), 2);
  });

  it('returns the exact distance when it is within the limit', () => {
    assert.equal(editDistance('kitten', 'sitting', 3), 3);
  });
});

describe('toleranceFor', () => {
  it('allows no typo under 4 characters', () => {
    assert.equal(toleranceFor('abc'), 0);
  });

  it('allows one typo from 4 to 7 characters', () => {
    assert.equal(toleranceFor('abcd'), 1);
    assert.equal(toleranceFor('abcdefg'), 1);
  });

  it('allows two typos from 8 characters', () => {
    assert.equal(toleranceFor('abcdefgh'), 2);
  });
});

describe('closestWord', () => {
  it('returns the unique closest word within tolerance', () => {
    assert.equal(closestWord('merviale', ['merivale', 'zzzzzzz']), 'merivale');
  });

  it('breaks a distance tie by alphabetical order', () => {
    // 'kittes' and 'kittex' are both one substitution away from 'kitten'.
    assert.equal(closestWord('kitten', ['kittex', 'kittes']), 'kittes');
  });

  it('returns undefined when no word is within tolerance', () => {
    assert.equal(closestWord('mervale', ['zzz', 'qqqqqqqqq']), undefined);
  });

  it('returns undefined for a 3-letter word whatever the vocabulary', () => {
    assert.equal(closestWord('abc', ['abd', 'abx', 'ab', 'abcd']), undefined);
  });

  it('never returns the same word', () => {
    assert.equal(closestWord('merivale', ['merivale', 'merivala']), 'merivala');
    assert.equal(closestWord('merivale', ['merivale']), undefined);
  });
});
