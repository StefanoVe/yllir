import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addressableBlocks, blockFingerprint, renderParts } from './markdown.js';

const opts = { docRel: 'a.md', canLink: () => true };

describe('addressableBlocks', () => {
  it('gives one item block per list item of a loose list, none for the inner paragraph', () => {
    const blocks = addressableBlocks([{ kind: 'public', source: '- one\n\n- two\n' }]);
    assert.deepEqual(blocks.map((b) => b.kind), ['item', 'item']);
    assert.deepEqual(blocks.map((b) => b.text), ['one', 'two']);
  });

  it('gives one quote block for a quote with two paragraphs', () => {
    const blocks = addressableBlocks([{ kind: 'public', source: '> first\n>\n> second\n' }]);
    assert.deepEqual(blocks.map((b) => b.kind), ['quote']);
  });

  it('gives one row block per body row and none for the header row', () => {
    const source = '| h | k |\n|---|---|\n| a | b |\n| c | d |\n';
    const blocks = addressableBlocks([{ kind: 'public', source }]);
    assert.deepEqual(blocks.map((b) => b.kind), ['row', 'row']);
  });

  it('gives one image block for an image alone on a line, with its src as text', () => {
    const blocks = addressableBlocks([{ kind: 'public', source: '![Map](maps/a.png)\n' }]);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].kind, 'image');
    assert.equal(blocks[0].text, 'maps/a.png');
  });

  it('puts the data attributes on the img, not on a p, for an image-only paragraph', () => {
    const { blocks } = renderParts([{ kind: 'public', source: '# A\n\n![Map](maps/a.png)\n' }], opts);
    const html = blocks[0].html;
    assert.match(html, /<img[^>]*data-block-anchor="a"[^>]*data-block="0"/);
    assert.doesNotMatch(html, /<p[^>]*data-block/);
  });

  it('numbers two identical list items under the same heading 0 and 1', () => {
    const blocks = addressableBlocks([{ kind: 'public', source: '# A\n\n- Treasure\n- Treasure\n' }]);
    assert.deepEqual(blocks.map((b) => [b.anchor, b.n, b.text]), [
      ['a', 0, 'treasure'],
      ['a', 1, 'treasure'],
    ]);
  });

  it('gives an empty anchor to blocks before the first heading', () => {
    const blocks = addressableBlocks([{ kind: 'public', source: 'Intro\n\n# A\n\nBody\n' }]);
    assert.deepEqual(blocks.map((b) => [b.anchor, b.n, b.text]), [
      ['', 0, 'intro'],
      ['a', 0, 'body'],
    ]);
  });

  it('continues numbering into the master part and marks its blocks as master', () => {
    const blocks = addressableBlocks([
      { kind: 'public', source: '# A\n\nOne\n' },
      { kind: 'master', source: 'Two\n' },
    ]);
    assert.deepEqual(blocks.map((b) => [b.anchor, b.n, b.part]), [
      ['a', 0, 'public'],
      ['a', 1, 'master'],
    ]);
  });
});

describe('renderParts block attributes', () => {
  it('renders data-block-anchor and data-block on the first block under a heading and keeps them', () => {
    const { blocks, headings } = renderParts([{ kind: 'public', source: '# A\n\nHello\n' }], opts);
    assert.deepEqual(headings.map((h) => h.id), ['a']);
    assert.match(blocks[0].html, /<p data-block-anchor="a" data-block="0">Hello<\/p>/);
  });

  it('keeps heading ids unique across parts', () => {
    const { headings } = renderParts(
      [{ kind: 'public', source: '# A\n' }, { kind: 'master', source: '# A\n' }],
      opts,
    );
    assert.deepEqual(headings.map((h) => h.id), ['a', 'a-2']);
  });
});

describe('blockFingerprint', () => {
  it('lowercases, removes accents, collapses whitespace and trims', () => {
    assert.equal(blockFingerprint('  Crème   Brûlée\n bar '), 'creme brulee bar');
  });

  it('cuts to 120 characters', () => {
    assert.equal(blockFingerprint('x'.repeat(200)).length, 120);
  });
});
