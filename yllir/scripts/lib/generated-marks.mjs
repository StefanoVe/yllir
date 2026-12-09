// Generated marks of a master document: an inline span the framework invented is
// wrapped in <!-- generated --> ... <!-- /generated -->. Marks are balanced and never
// nested; only the exact marker strings count. Pure functions, no file access.
// A marked span whose inner text contains a problem marker is not a valid mark.

const OPEN = '<!-- generated -->';
const CLOSE = '<!-- /generated -->';
const MARKER_RE = /<!-- generated -->|<!-- \/generated -->/g;

// 1-based line of a string offset.
function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Finds the well-formed generated marks of a text and the problems of the others.
 * @param {string} text
 * @returns {{ marks: Array<{ start: number, end: number, inner: string }>,
 *   problems: Array<{ code: 'unclosed-mark' | 'stray-close-mark' | 'nested-mark', line: number }> }}
 */
export function findMarks(text) {
  const marks = [];
  const problems = [];
  let open = null; // { start, innerStart, line, nested }
  let match;
  MARKER_RE.lastIndex = 0;
  while ((match = MARKER_RE.exec(text)) !== null) {
    const isOpen = match[0] === OPEN;
    const at = match.index;
    if (isOpen) {
      if (open !== null) {
        // Nested opener: reported, and the enclosing span is no longer a valid mark.
        problems.push({ code: 'nested-mark', line: lineOf(text, at) });
        open.nested = true;
      } else {
        open = { start: at, innerStart: at + OPEN.length, line: lineOf(text, at), nested: false };
      }
    } else if (open === null) {
      problems.push({ code: 'stray-close-mark', line: lineOf(text, at) });
    } else {
      if (!open.nested) {
        marks.push({ start: open.start, end: at + CLOSE.length, inner: text.slice(open.innerStart, at) });
      }
      open = null;
    }
  }
  if (open !== null) {
    problems.push({ code: 'unclosed-mark', line: open.line });
  }
  return { marks, problems };
}

// Rebuilds the text replacing each well-formed mark with the callback result.
function rewriteMarks(text, marks, replacementOf) {
  let out = '';
  let cursor = 0;
  for (const mark of marks) {
    out += text.slice(cursor, mark.start) + replacementOf(mark);
    cursor = mark.end;
  }
  return out + text.slice(cursor);
}

/**
 * Removes the two marker strings of every well-formed mark, keeping the inner text.
 * @param {string} text
 * @returns {string}
 */
export function stripMarks(text) {
  const { marks } = findMarks(text);
  return rewriteMarks(text, marks, (mark) => mark.inner);
}

/**
 * Removes the markers of each marked passage of newText whose inner text is not equal
 * to the inner text of some marked passage of oldText: the master changed it, so it is
 * master text now. Unchanged passages keep their markers; problem markers are untouched.
 * @param {string} newText
 * @param {string} oldText
 * @returns {string}
 */
export function releaseEditedMarks(newText, oldText) {
  const oldInners = new Set(findMarks(oldText).marks.map((mark) => mark.inner));
  const { marks } = findMarks(newText);
  return rewriteMarks(newText, marks, (mark) => (oldInners.has(mark.inner)
    ? newText.slice(mark.start, mark.end)
    : mark.inner));
}
