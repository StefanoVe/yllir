import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findMarks, stripMarks, releaseEditedMarks } from './generated-marks.mjs';

const OPEN = '<!-- generated -->';
const CLOSE = '<!-- /generated -->';

test('no marks: text without markers has no marks and no problems', () => {
  const text = 'Plain master text.\nSecond line.\n';
  assert.deepEqual(findMarks(text), { marks: [], problems: [] });
  assert.equal(stripMarks(text), text);
  assert.equal(releaseEditedMarks(text, text), text);
});

test('one mark: span covers both markers and inner is the text between', () => {
  const text = `Before ${OPEN}invented tavern${CLOSE} after`;
  const { marks, problems } = findMarks(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(marks, [
    { start: 7, end: 7 + OPEN.length + 'invented tavern'.length + CLOSE.length, inner: 'invented tavern' },
  ]);
  assert.equal(text.slice(marks[0].start, marks[0].end), `${OPEN}invented tavern${CLOSE}`);
});

test('two marks: both returned in order', () => {
  const text = `${OPEN}first${CLOSE} master ${OPEN}second${CLOSE}`;
  const { marks, problems } = findMarks(text);
  assert.deepEqual(problems, []);
  assert.equal(marks.length, 2);
  assert.equal(marks[0].inner, 'first');
  assert.equal(marks[1].inner, 'second');
  assert.ok(marks[0].end <= marks[1].start);
});

test('unclosed mark is reported at the line of its opening marker', () => {
  const text = `line one\nline two ${OPEN}never closed\nline three\n`;
  const { marks, problems } = findMarks(text);
  assert.deepEqual(marks, []);
  assert.deepEqual(problems, [{ code: 'unclosed-mark', line: 2 }]);
});

test('stray close mark is reported and not returned', () => {
  const text = `ok\n\nmiddle ${CLOSE} end`;
  const { marks, problems } = findMarks(text);
  assert.deepEqual(marks, []);
  assert.deepEqual(problems, [{ code: 'stray-close-mark', line: 3 }]);
});

test('nested mark is reported at the inner opening line and the enclosing span is not returned', () => {
  // The first close pairs with the outer opener; the second close is then stray.
  const text = `${OPEN}outer\n${OPEN}inner${CLOSE}\nstill outer${CLOSE}`;
  const { marks, problems } = findMarks(text);
  assert.deepEqual(marks, []);
  assert.deepEqual(problems, [
    { code: 'nested-mark', line: 2 },
    { code: 'stray-close-mark', line: 3 },
  ]);
});

test('stripMarks keeps the inner text exactly and removes only the two markers', () => {
  const inner = '  spaced\n\ttabbed <b>x</b> ';
  const text = `A${OPEN}${inner}${CLOSE}B`;
  assert.equal(stripMarks(text), `A${inner}B`);
});

test('stripMarks leaves problem markers in place', () => {
  const text = `${OPEN}valid${CLOSE} and ${OPEN}unclosed`;
  assert.equal(stripMarks(text), `valid and ${OPEN}unclosed`);
});

test('releaseEditedMarks keeps an unchanged mark, removes the markers of an edited one, and keeps another unchanged one in the same text', () => {
  const oldText = `${OPEN}the old tavern${CLOSE} and ${OPEN}the harbor${CLOSE}`;
  const newText = `${OPEN}the old tavern${CLOSE} and ${OPEN}the new harbor${CLOSE} and ${OPEN}the harbor${CLOSE}`;
  const result = releaseEditedMarks(newText, oldText);
  assert.equal(
    result,
    `${OPEN}the old tavern${CLOSE} and the new harbor and ${OPEN}the harbor${CLOSE}`,
  );
});

test('releaseEditedMarks leaves problem markers untouched', () => {
  const oldText = `${OPEN}kept${CLOSE}`;
  const newText = `${OPEN}changed${CLOSE} ${OPEN}broken`;
  assert.equal(releaseEditedMarks(newText, oldText), `changed ${OPEN}broken`);
});

test('marks spanning several lines: inner keeps its newlines and line numbers count them', () => {
  const inner = 'first line\nsecond line\n\nfourth line after a gap';
  const text = `intro\n${OPEN}${inner}${CLOSE}\nouter tail\n${OPEN}bad\n`;
  const { marks, problems } = findMarks(text);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].inner, inner);
  assert.deepEqual(problems, [{ code: 'unclosed-mark', line: 7 }]);
  assert.equal(stripMarks(text), `intro\n${inner}\nouter tail\n${OPEN}bad\n`);
  assert.equal(releaseEditedMarks(text, `${OPEN}${inner}${CLOSE}`), text);
});

test('markers with other spacing are not markers', () => {
  const text = '<!--generated--> x <!-- /generated--> y <!-- Generated -->';
  assert.deepEqual(findMarks(text), { marks: [], problems: [] });
});
