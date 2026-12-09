import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expandPathList, parsePathListArgs } from './path-list.mjs';

describe('expandPathList', () => {
  let root;

  before(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-'));
    fs.writeFileSync(path.join(root, 'a.md'), '');
    fs.writeFileSync(path.join(root, 'b.md'), '');
    fs.writeFileSync(path.join(root, 'Name, subtitle.md'), '');
    fs.mkdirSync(path.join(root, 'd, e.md'));
  });

  after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('splits a comma list of plain names', () => {
    assert.deepEqual(expandPathList('a.md,b.md', root), ['a.md', 'b.md']);
  });

  test('keeps an existing file name with a comma as one entry', () => {
    assert.deepEqual(expandPathList('Name, subtitle.md', root), ['Name, subtitle.md']);
  });

  test('array of occurrences keeps order and whole names', () => {
    assert.deepEqual(
      expandPathList(['Name, subtitle.md', 'a.md'], root),
      ['Name, subtitle.md', 'a.md'],
    );
  });

  test('trims spaces around split pieces', () => {
    assert.deepEqual(expandPathList('a.md, b.md', root), ['a.md', 'b.md']);
  });

  test('splits a nonexistent name that contains a comma', () => {
    assert.deepEqual(expandPathList('x, y.md', root), ['x', 'y.md']);
  });

  test('empty and blank values give an empty list', () => {
    assert.deepEqual(expandPathList(['', '   '], root), []);
    assert.deepEqual(expandPathList('  ', root), []);
    assert.deepEqual(expandPathList(undefined, root), []);
  });

  test('without root the value is always split', () => {
    assert.deepEqual(expandPathList('Name, subtitle.md', null), ['Name', 'subtitle.md']);
  });

  test('a directory named like the value is not kept whole', () => {
    assert.deepEqual(expandPathList('d, e.md', root), ['d', 'e.md']);
  });

  test('parsePathListArgs is the same rule for argv arrays', () => {
    assert.deepEqual(
      parsePathListArgs(['Name, subtitle.md', 'a.md,b.md'], root),
      ['Name, subtitle.md', 'a.md', 'b.md'],
    );
  });
});
