// Markdown of campaign documents: splitting at the master marker, rendering with
// markdown-it (HTML off), sanitizing, stable heading ids, link rewriting, plain text
// for search and titles. Owner: docs engineer.
import MarkdownIt from 'markdown-it';
import path from 'node:path';
import sanitizeHtml from 'sanitize-html';

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });

type Token = ReturnType<typeof md.parse>[number];

export type View = 'master' | 'public';

export interface Heading {
  level: number;
  text: string;
  id: string;
}

export interface Part {
  kind: 'public' | 'master';
  source: string;
}

export interface RenderedBlock {
  kind: 'public' | 'master';
  html: string;
}

export const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);

/**
 * Splits a document body (metadata already removed) into its parts. The public part
 * is everything before the first marker, the master part everything after it. A
 * master-only document is one master part. Markers never reach the output.
 */
export function splitDocument(body: string, masterOnly: boolean, marker: string): Part[] {
  if (masterOnly) {
    const source = stripFramingComments(body.split(marker).join(''));
    return source.trim() === '' ? [] : [{ kind: 'master', source }];
  }
  const at = body.indexOf(marker);
  if (at < 0) return [{ kind: 'public', source: stripFramingComments(body) }];
  return [
    { kind: 'public', source: stripFramingComments(body.slice(0, at)) },
    { kind: 'master', source: stripFramingComments(body.slice(at + marker.length).split(marker).join('')) },
  ];
}

// The closing master marker, alone on its line or inline, and any HTML comment that
// stands alone on a line. The renderer has HTML off, so such comments would otherwise
// show as literal text in the page and in search snippets.
const CLOSING_MASTER_LINE = /^[ \t]*<!--[ \t]*\/master[ \t]*-->[ \t]*(?:\r?\n|$)/gm;
const CLOSING_MASTER_INLINE = /<!--[ \t]*\/master[ \t]*-->/g;
const COMMENT_LINE = /^[ \t]*<!--[^\n]*?-->[ \t]*(?:\r?\n|$)/gm;

/** Removes framework comments from a part's source. Never changes which text is public. */
export function stripFramingComments(source: string): string {
  return source
    .replace(CLOSING_MASTER_LINE, '')
    .replace(CLOSING_MASTER_INLINE, '')
    .replace(COMMENT_LINE, '');
}

/** The parts a view may show: the public view keeps only public parts, none for master-only. */
export function partsForView(body: string, masterOnly: boolean, view: View, marker: string): Part[] {
  if (view === 'public' && masterOnly) return [];
  const parts = splitDocument(body, masterOnly, marker);
  return view === 'public' ? parts.filter((part) => part.kind === 'public') : parts;
}

export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'section' : slug;
}

function uniqueSlug(base: string, used: Set<string>): string {
  let candidate = base;
  let n = 2;
  while (used.has(candidate)) {
    candidate = `${base}-${n}`;
    n++;
  }
  used.add(candidate);
  return candidate;
}

/** Text of an inline token: plain text and code, line breaks as spaces. */
function inlineText(token: Token | undefined): string {
  if (!token || !token.children) return '';
  let out = '';
  for (const child of token.children) {
    if (child.type === 'text' || child.type === 'code_inline') out += child.content;
    else if (child.type === 'softbreak' || child.type === 'hardbreak') out += ' ';
  }
  return out.trim();
}

/** Text of the first level-1 heading of a source, or null. */
export function headingTitle(source: string): string | null {
  const tokens = md.parse(source, {});
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type === 'heading_open' && tokens[i].tag === 'h1') {
      const text = inlineText(tokens[i + 1]);
      return text === '' ? null : text;
    }
  }
  return null;
}

/** Plain text of a source: paragraphs and headings as text, code included. */
export function plainTextOf(source: string): string {
  const pieces: string[] = [];
  for (const token of md.parse(source, {})) {
    if (token.type === 'inline') pieces.push(inlineText(token));
    else if (token.type === 'fence' || token.type === 'code_block') pieces.push(token.content);
  }
  return pieces.filter((piece) => piece !== '').join('\n');
}

export type Ref =
  | { kind: 'doc'; rel: string; fragment: string }
  | { kind: 'file'; rel: string }
  | { kind: 'external'; href: string }
  | { kind: 'anchor'; href: string };

/**
 * Classifies a link or image target written in a document at docRel. Returns null for
 * anything that must not be followed: other schemes, protocol-relative, escaping the
 * campaign, inside `.campaign/` or `.git`, or a file kind the screen does not show.
 */
export function resolveRef(raw: string, docRel: string): Ref | null {
  const value = raw.trim();
  if (value === '' || value.includes('\0')) return null;
  if (value.startsWith('#')) return { kind: 'anchor', href: value };
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    return /^(https?:|mailto:)/i.test(value) ? { kind: 'external', href: value } : null;
  }
  if (value.startsWith('//') || value.startsWith('\\')) return null;

  const hash = value.indexOf('#');
  const fragment = hash >= 0 ? value.slice(hash) : '';
  let pathPart = hash >= 0 ? value.slice(0, hash) : value;
  const query = pathPart.indexOf('?');
  if (query >= 0) pathPart = pathPart.slice(0, query);

  let decoded: string;
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  const combined = decoded.startsWith('/')
    ? decoded.slice(1)
    : path.posix.join(path.posix.dirname(docRel), decoded);
  const rel = path.posix.normalize(combined.replace(/\\/g, '/'));
  if (rel === '' || rel === '.' || rel === '..' || rel.startsWith('../') || path.posix.isAbsolute(rel)) return null;
  const segments = rel.split('/');
  if (segments[0] === '.campaign' || segments.includes('.git')) return null;

  const ext = path.posix.extname(rel).toLowerCase();
  if (ext === '.md') return { kind: 'doc', rel, fragment };
  if (IMAGE_EXTENSIONS.has(ext)) return { kind: 'file', rel };
  return null;
}

function encodePath(rel: string): string {
  return rel.split('/').map(encodeURIComponent).join('/');
}

/** Campaign documents a Markdown source links to, resolved from docRel. */
export function linkTargets(source: string, docRel: string): Set<string> {
  const targets = new Set<string>();
  for (const token of md.parse(source, {})) {
    for (const child of token.children ?? []) {
      if (child.type !== 'link_open') continue;
      const href = child.attrGet('href');
      const ref = href === null ? null : resolveRef(String(href), docRel);
      if (ref?.kind === 'doc') targets.add(ref.rel);
    }
  }
  return targets;
}

export interface RenderOptions {
  docRel: string;
  /** Whether a link to another campaign document may be followed in this view. */
  canLink(rel: string): boolean;
}

const SANITIZED_TAGS = [
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'img', 'ul', 'ol', 'li', 'blockquote',
  'pre', 'code', 'em', 'strong', 'del', 'hr', 'br', 'table', 'thead', 'tbody', 'tr',
  'th', 'td', 'sup', 'sub',
];

const BLOCK_ATTRIBUTES = ['data-block-anchor', 'data-block'];

const SANITIZED_ATTRIBUTES: Record<string, string[]> = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', ...BLOCK_ATTRIBUTES],
  p: [...BLOCK_ATTRIBUTES],
  li: [...BLOCK_ATTRIBUTES],
  tr: [...BLOCK_ATTRIBUTES],
  blockquote: [...BLOCK_ATTRIBUTES],
  h1: ['id'],
  h2: ['id'],
  h3: ['id'],
  h4: ['id'],
  h5: ['id'],
  h6: ['id'],
  ol: ['start'],
  th: ['align'],
  td: ['align'],
  code: ['class'],
};

function rewriteAttribute(
  attribs: Record<string, string>,
  name: 'href' | 'src',
  tag: 'a' | 'img',
  opts: RenderOptions,
): Record<string, string> {
  const raw = attribs[name];
  if (raw === undefined) return attribs;
  const { [name]: _dropped, ...rest } = attribs;
  const ref = resolveRef(raw, opts.docRel);
  if (ref === null) return rest;
  if (ref.kind === 'file') return { ...rest, [name]: `/api/file?path=${encodeURIComponent(ref.rel)}` };
  if (tag === 'img') return rest;
  if (ref.kind === 'anchor' || ref.kind === 'external') return { ...rest, [name]: ref.href };
  if (!opts.canLink(ref.rel)) return rest;
  return { ...rest, [name]: `/doc/${encodePath(ref.rel)}${ref.fragment}` };
}

/**
 * Sanitizes an HTML fragment produced by the renderer. Scripts, event handlers, styles
 * and unknown tags are removed. Links and images are rewritten through opts.
 */
export function sanitizeFragment(html: string, opts: RenderOptions): string {
  return sanitizeHtml(html, {
    allowedTags: SANITIZED_TAGS,
    allowedAttributes: SANITIZED_ATTRIBUTES,
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: [] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['script', 'style', 'textarea', 'option', 'noscript', 'iframe', 'object', 'embed', 'template', 'svg', 'math'],
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: rewriteAttribute(attribs, 'href', 'a', opts) }),
      img: (tagName, attribs) => ({ tagName, attribs: rewriteAttribute(attribs, 'src', 'img', opts) }),
    },
  });
}

export interface RenderResult {
  blocks: RenderedBlock[];
  headings: Heading[];
  title: string | null;
}

export interface AddressableBlock {
  anchor: string;
  n: number;
  text: string;
  kind: 'paragraph' | 'item' | 'row' | 'quote' | 'image';
  part: 'public' | 'master';
}

type BlockKind = AddressableBlock['kind'];

interface BlockVisit {
  anchor: string;
  n: number;
  text: string;
  kind: BlockKind;
  part: 'public' | 'master';
  token: Token;
  tokens: Token[];
}

/** Normalises block text for matching: lower case, no accents, single spaces, 120 characters. */
export function blockFingerprint(text: string): string {
  const folded = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(folded).slice(0, 120).join('');
}

/** Index of the close token that matches the open token at `open`. */
function closeIndex(tokens: Token[], open: number, openType: string, closeType: string): number {
  let depth = 0;
  for (let j = open; j < tokens.length; j++) {
    if (tokens[j].type === openType) depth++;
    else if (tokens[j].type === closeType && --depth === 0) return j;
  }
  return tokens.length - 1;
}

/** Plain text of the inline tokens from `from` to `to`, pieces separated by spaces. */
function blockText(tokens: Token[], from: number, to: number): string {
  const pieces: string[] = [];
  for (let j = from; j <= to; j++) {
    if (tokens[j].type === 'inline') pieces.push(inlineText(tokens[j]));
  }
  return pieces.join(' ');
}

/** The image child of a paragraph whose only content is one image, or null. */
function imageOnly(inline: Token | undefined): Token | null {
  if (!inline || !inline.children) return null;
  const kids = inline.children.filter((child) => !(child.type === 'text' && child.content.trim() === ''));
  return kids.length === 1 && kids[0].type === 'image' ? kids[0] : null;
}

function imageSrc(image: Token): string {
  return String(image.attrGet('src') ?? '');
}

/**
 * The one place that parses parts, assigns heading ids and numbers the addressable
 * blocks. For each part it visits its blocks, then calls onTokens with the same tokens.
 */
function walkBlocks(
  parts: Part[],
  visit: (info: BlockVisit) => void,
  onTokens?: (part: Part, tokens: Token[]) => void,
): void {
  const used = new Set<string>();
  const counts = new Map<string, number>();
  let anchor = '';
  for (const part of parts) {
    const source = stripFramingComments(part.source);
    if (source.trim() === '') continue;
    const tokens = md.parse(source, {});
    let listDepth = 0;
    let quoteDepth = 0;
    let inTbody = false;
    let skipInline: Token | null = null;

    const emit = (kind: BlockKind, token: Token, text: string): void => {
      const n = counts.get(anchor) ?? 0;
      counts.set(anchor, n + 1);
      visit({ anchor, n, text, kind, part: part.kind, token, tokens });
    };

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      switch (token.type) {
        case 'heading_open': {
          const id = uniqueSlug(slugify(inlineText(tokens[i + 1])), used);
          token.attrSet('id', id);
          anchor = id;
          break;
        }
        case 'paragraph_open': {
          if (listDepth > 0 || quoteDepth > 0) break;
          const inline = tokens[i + 1];
          const image = imageOnly(inline);
          if (image) {
            skipInline = inline;
            emit('image', image, imageSrc(image));
          } else {
            const end = closeIndex(tokens, i, 'paragraph_open', 'paragraph_close');
            emit('paragraph', token, blockFingerprint(blockText(tokens, i, end)));
          }
          break;
        }
        case 'list_item_open': {
          const end = closeIndex(tokens, i, 'list_item_open', 'list_item_close');
          emit('item', token, blockFingerprint(blockText(tokens, i, end)));
          listDepth++;
          break;
        }
        case 'list_item_close':
          listDepth--;
          break;
        case 'blockquote_open': {
          if (quoteDepth === 0) {
            const end = closeIndex(tokens, i, 'blockquote_open', 'blockquote_close');
            emit('quote', token, blockFingerprint(blockText(tokens, i, end)));
          }
          quoteDepth++;
          break;
        }
        case 'blockquote_close':
          quoteDepth--;
          break;
        case 'tbody_open':
          inTbody = true;
          break;
        case 'tbody_close':
          inTbody = false;
          break;
        case 'tr_open': {
          if (!inTbody) break;
          const end = closeIndex(tokens, i, 'tr_open', 'tr_close');
          emit('row', token, blockFingerprint(blockText(tokens, i, end)));
          break;
        }
        case 'inline': {
          if (token === skipInline) break;
          for (const child of token.children ?? []) {
            if (child.type === 'image') emit('image', child, imageSrc(child));
          }
          break;
        }
        default:
          break;
      }
    }
    onTokens?.(part, tokens);
  }
}

/** Every addressable block of a document, in document order, with its anchor and number. */
export function addressableBlocks(parts: Part[]): AddressableBlock[] {
  const out: AddressableBlock[] = [];
  walkBlocks(parts, ({ anchor, n, text, kind, part }) => {
    out.push({ anchor, n, text, kind, part });
  });
  return out;
}

/**
 * Renders the parts of one document. Heading ids are unique across all parts, so the
 * ids in `headings` match the ids in `blocks`.
 */
export function renderParts(parts: Part[], opts: RenderOptions): RenderResult {
  const headings: Heading[] = [];
  const blocks: RenderedBlock[] = [];
  walkBlocks(
    parts,
    ({ anchor, n, token }) => {
      token.attrSet('data-block-anchor', anchor);
      token.attrSet('data-block', String(n));
    },
    (part, tokens) => {
      for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        if (token.type !== 'heading_open') continue;
        const text = inlineText(tokens[i + 1]);
        headings.push({ level: Number(token.tag.slice(1)), text, id: String(token.attrGet('id')) });
      }
      const html = md.renderer.render(tokens, md.options, {});
      blocks.push({ kind: part.kind, html: sanitizeFragment(html, opts) });
    },
  );
  const first = headings.find((heading) => heading.level === 1);
  return { blocks, headings, title: first ? first.text : null };
}
