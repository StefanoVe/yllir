import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import type { ChecksResponse, DocResponse, DocsResponse, SearchResponse } from '../../../shared/src/types.js';
import { createCtx, type Ctx } from '../context.js';
import { CHECK_FAILED_MESSAGE } from '../docs/checks.js';
import {
  getSearchIndex,
  invalidateDocsIndex,
  searchIndex,
  suggestFor,
  type SearchDoc,
  type SearchIndex,
} from '../docs/index-cache.js';
import { sanitizeFragment, renderParts } from '../docs/markdown.js';
import { loadDocModules, type DocModules } from '../docs/scan.js';
import { request, startServer, type RunningServer } from '../testing.js';
import { registerDocsRoutes } from './docs.js';

// The real framework in this repository (four levels up from src/routes/).
const REAL_FRAMEWORK = fileURLToPath(new URL('../../../../yllir', import.meta.url));

const CAMPAIGN_YAML = `schema: 1
campaign:
  name: Docs Fixture
  slug: docs-fixture
  seed: seed.md
language:
  main: en
structure:
  - folder: places
    type: places
  - folder: secrets
    type: master-only
audit:
  exclusions:
    - subject: harbor
      attribute: population
      values: [40]
      reason: rounded in the text
      date: 2026-01-01
`;

const HARBOR = `<!-- yllir
id: harbor
kind: place
provenance: master
-->
# Harbor

The harbor of Oakvale is busy. See [the keep](../keep.md) and ![map](../img/map.png).
Visit [the vault](../secrets/npc.md) only with care.

<!-- master -->
Hidden truth: the harbor master is a smuggler named Quillon.
[ledger](../secrets/npc.md) hides the zephyrite route.
`;

const RUINS = `<!-- yllir
id: ruins
kind: place
provenance: master
sketch: true
-->
# Ruins
`;

const BEACON = `<!-- yllir
id: beacon
kind: place
provenance: master
-->
# Beacon

The beacon stands on the cliff.

<!-- master -->
## Master

### Indicazioni per il master

Its lamp hides the vellumkey code.
<!-- /master -->
`;

const pathTraversalTarget = (base: string) => `../${base}/x.md`;

function apiFor(ctx: Ctx): express.Express {
  const app = express();
  const api = express.Router();
  registerDocsRoutes(api, ctx);
  app.use('/api', api);
  return app;
}

describe('docs routes', () => {
  let tmp: string;
  let outside: string;
  let server: RunningServer;
  let ctx: Ctx;

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ms-docs-'));
    outside = `${tmp}-outside`;
    await fs.mkdir(outside, { recursive: true });
    await fs.writeFile(path.join(outside, 'x.md'), '# Outside\n\nOutside text zephyrite.\n');
    await fs.writeFile(path.join(outside, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const write = async (rel: string, content: string | Buffer) => {
      await fs.mkdir(path.dirname(path.join(tmp, rel)), { recursive: true });
      await fs.writeFile(path.join(tmp, rel), content);
    };
    await write('campaign.yaml', CAMPAIGN_YAML);
    await write('seed.md', '# World Seed\n\nThe zephyrite vein runs under everything.\n');
    await write('places/harbor.md', HARBOR);
    await write('places/ruins.md', RUINS);
    await write('places/beacon.md', BEACON);
    await write('keep.md', '# The Keep\n\nThe keep stands above the Oakvale, facing the Océan.\n');
    await write('raw.md', '# Raw\n\n<img src=x onerror=alert(1)>\n\n<script>alert(1)</script>\n');
    await write('secrets/npc.md', '# Quillon\n\nThe smuggler Quillon keeps a ledger of zephyrite.\n');
    await write('img/map.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    await write('img/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await write('.campaign/x.md', '# Internal\n\nInternal state.\n');
    await fs.symlink(path.join(outside, 'x.md'), path.join(tmp, 'escape.md'));
    await fs.symlink(path.join(outside, 'pic.png'), path.join(tmp, 'escape.png'));

    server = await startServer((port) => {
      ctx = createCtx({ campaignRoot: tmp, frameworkRoot: REAL_FRAMEWORK, port, log: () => {} });
      return apiFor(ctx);
    });
  });

  after(async () => {
    await server.close();
    invalidateDocsIndex(tmp);
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });

  const get = (p: string, headers?: Record<string, string>) => request(server.port, { path: p, headers });
  const readDoc = async (rel: string, view?: string): Promise<DocResponse> => {
    const query = view === undefined ? '' : `&view=${view}`;
    const res = await get(`/api/docs/read?path=${encodeURIComponent(rel)}${query}`);
    assert.equal(res.status, 200, res.text);
    return res.json as DocResponse;
  };
  const search = async (q: string, view?: string): Promise<SearchResponse> => {
    const res = await get(`/api/search?q=${encodeURIComponent(q)}${view ? `&view=${view}` : ''}`);
    assert.equal(res.status, 200, res.text);
    return res.json as SearchResponse;
  };

  it('lists documents with category, master-only and master block flags', async () => {
    const res = await get('/api/docs');
    assert.equal(res.status, 200);
    const docs = (res.json as DocsResponse).docs;
    const byPath = new Map(docs.map((doc) => [doc.path, doc]));
    const harbor = byPath.get('places/harbor.md');
    assert.ok(harbor);
    assert.equal(harbor.title, 'Harbor');
    assert.equal(harbor.category, 'places');
    assert.equal(harbor.masterOnly, false);
    assert.equal(harbor.hasMasterBlock, true);
    assert.equal(byPath.get('seed.md')?.masterOnly, true);
    assert.equal(byPath.get('secrets/npc.md')?.masterOnly, true);
    assert.equal(byPath.get('secrets/npc.md')?.category, 'secrets');
    assert.equal(byPath.get('keep.md')?.category, '');
    for (const doc of docs) {
      assert.ok(!doc.path.startsWith('.campaign/'), doc.path);
      assert.notEqual(doc.path, 'escape.md');
    }
  });

  it('public view shows only the public block of a document', async () => {
    const doc = await readDoc('places/harbor.md', 'public');
    assert.equal(doc.masterOnly, false);
    assert.equal(doc.blocks.length, 1);
    assert.equal(doc.blocks[0].kind, 'public');
    const everything = JSON.stringify(doc);
    for (const secret of ['Quillon', 'smuggler', 'zephyrite', 'Hidden truth', 'secrets/npc.md']) {
      assert.ok(!everything.includes(secret), `public read leaked ${secret}`);
    }
    assert.match(doc.blocks[0].html, /href="\/doc\/keep\.md"/);
    assert.match(doc.blocks[0].html, /src="\/api\/file\?path=img%2Fmap\.png"/);
    assert.deepEqual(doc.headings, [{ level: 1, text: 'Harbor', id: 'harbor' }]);
  });

  it('master view shows both blocks and the master block is separate', async () => {
    const doc = await readDoc('places/harbor.md');
    assert.deepEqual(doc.blocks.map((block) => block.kind), ['public', 'master']);
    assert.match(doc.blocks[1].html, /Quillon/);
    assert.match(doc.blocks[1].html, /href="\/doc\/secrets\/npc\.md"/);
    assert.ok(!doc.blocks.some((block) => block.html.includes('<!-- master -->')));
  });

  it('a master-only document has no blocks in the public view', async () => {
    const seed = await readDoc('seed.md', 'public');
    assert.equal(seed.masterOnly, true);
    assert.deepEqual(seed.blocks, []);
    const npc = await readDoc('secrets/npc.md', 'public');
    assert.deepEqual(npc.blocks, []);
    assert.ok(!JSON.stringify(npc).includes('Quillon'));
    const master = await readDoc('secrets/npc.md');
    assert.match(master.blocks[0].html, /zephyrite/);
  });

  it('rejects traversal, the internal folder, symlinks escaping the campaign and non-Markdown', async () => {
    const base = path.basename(outside);
    const rejected = [
      pathTraversalTarget(base),
      '.campaign/x.md',
      'escape.md',
      'img/map.png',
      'nope.md',
      '/etc/hosts',
      `..%2F${base}%2Fx.md`,
    ];
    for (const rel of rejected) {
      const res = await get(`/api/docs/read?path=${rel}`);
      assert.equal(res.status, 404, `${rel} should be rejected`);
      assert.equal(typeof (res.json as { error?: unknown }).error, 'string');
    }
  });

  it('a link to a document outside the public view is not followed', async () => {
    const doc = await readDoc('places/harbor.md', 'public');
    assert.ok(!doc.blocks[0].html.includes('secrets/npc'));
    assert.match(doc.blocks[0].html, /vault/);
  });

  it('raw HTML in a document is never rendered as tags', async () => {
    const doc = await readDoc('raw.md');
    const html = doc.blocks.map((block) => block.html).join('');
    assert.ok(!/<script/i.test(html));
    assert.ok(!/<img/i.test(html));
    assert.ok(!/<[^>]*onerror/i.test(html));
  });

  it('sanitization strips script, event handlers and javascript links', () => {
    const html = sanitizeFragment(
      '<p>ok</p><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)" onclick="x()">link</a>',
      { docRel: 'a.md', canLink: () => true },
    );
    assert.match(html, /ok/);
    assert.ok(!html.includes('<script'));
    assert.ok(!html.includes('onerror'));
    assert.ok(!html.includes('onclick'));
    assert.ok(!html.includes('javascript:'));
  });

  it('headings get stable ids, unique across blocks', () => {
    const parts = [
      { kind: 'public' as const, source: '# Same\n\n## Same\n' },
      { kind: 'master' as const, source: '## Same\n' },
    ];
    const rendered = renderParts(parts, { docRel: 'a.md', canLink: () => true });
    assert.deepEqual(rendered.headings.map((h) => h.id), ['same', 'same-2', 'same-3']);
  });

  it('serves images only from inside the campaign, SVG as a sandboxed attachment', async () => {
    const png = await get('/api/file?path=img/map.png');
    assert.equal(png.status, 200);
    assert.equal(png.headers['content-type'], 'image/png');

    const svg = await get('/api/file?path=img/icon.svg');
    assert.equal(svg.status, 200);
    assert.equal(svg.headers['content-security-policy'], 'sandbox');
    assert.match(String(svg.headers['content-disposition']), /^attachment/);

    const base = path.basename(outside);
    for (const rel of [`../${base}/pic.png`, '.campaign/x.md', 'escape.png', 'harbor.md', 'places/harbor.md']) {
      const res = await get(`/api/file?path=${encodeURIComponent(rel)}`);
      assert.equal(res.status, 404, `${rel} should not be served`);
    }
  });

  it('images carry validators, always revalidate and answer 304 to conditional requests', async () => {
    const first = await get('/api/file?path=img/map.png');
    assert.equal(first.status, 200);
    assert.equal(first.headers['cache-control'], 'private, no-cache');
    assert.match(String(first.headers.etag), /^W\/"\d+-\d+"$/);
    assert.ok(first.headers['last-modified'], 'Last-Modified missing');
    const size = (await fs.stat(path.join(tmp, 'img/map.png'))).size;
    assert.equal(first.headers['content-length'], String(size));
    const etag = String(first.headers.etag);

    const cached = await get('/api/file?path=img/map.png', { 'If-None-Match': etag });
    assert.equal(cached.status, 304);
    assert.equal(cached.text, '');

    const since = await get('/api/file?path=img/map.png', {
      'If-Modified-Since': String(first.headers['last-modified']),
    });
    assert.equal(since.status, 304);
    assert.equal(since.text, '');

    const stale = await get('/api/file?path=img/map.png', { 'If-None-Match': 'W/"0-0"' });
    assert.equal(stale.status, 200);
    assert.equal(stale.text, first.text);

    const svg = await get('/api/file?path=img/icon.svg', { 'If-None-Match': 'W/"0-0"' });
    assert.equal(svg.status, 200);
    assert.equal(svg.headers['content-security-policy'], 'sandbox');
    assert.match(String(svg.headers['content-disposition']), /^attachment/);

    const outsideRes = await get(`/api/file?path=${encodeURIComponent(`../${path.basename(outside)}/pic.png`)}`, {
      'If-None-Match': etag,
    });
    assert.equal(outsideRes.status, 404);
  });

  it('search is case and accent insensitive, prefix based, not substring based', async () => {
    const ocean = await search('OCEAN');
    assert.ok(ocean.hits.some((hit) => hit.path === 'keep.md'));
    assert.ok((await search('océ')).hits.some((hit) => hit.path === 'keep.md'));
    assert.ok((await search('oak')).hits.some((hit) => hit.path === 'places/harbor.md'));
    assert.deepEqual((await search('akval')).hits, []);
  });

  it('search ranks title matches first and keeps the match in a short snippet', async () => {
    const res = await search('keep', 'public');
    assert.equal(res.hits[0].path, 'keep.md');
    const harbor = res.hits.find((hit) => hit.path === 'places/harbor.md');
    assert.ok(harbor);
    assert.ok(harbor.snippet.toLowerCase().includes('keep'));
    assert.ok(harbor.snippet.length <= 150);
  });

  it('public search never matches master-only text', async () => {
    for (const q of ['zephyrite', 'quillon', 'smuggler', 'ledger', 'hidden', 'truth', 'route', 'npc']) {
      const res = await search(q, 'public');
      assert.deepEqual(res.hits, [], `public search for ${q} leaked`);
    }
    const master = await search('quillon');
    assert.ok(master.hits.some((hit) => hit.path === 'places/harbor.md' && hit.masterOnly === false));
    assert.ok(master.hits.some((hit) => hit.path === 'secrets/npc.md' && hit.masterOnly === true));
  });

  it('the closing master marker never renders as literal text', async () => {
    const master = await readDoc('places/beacon.md');
    const html = master.blocks.map((block) => block.html).join('');
    assert.match(html, /vellumkey/);
    assert.ok(!html.includes('&lt;!--'), 'a comment rendered as text');
    assert.ok(!/master\s*--/.test(html), 'closing marker rendered as text');
    const pub = await readDoc('places/beacon.md', 'public');
    assert.ok(!JSON.stringify(pub).includes('vellumkey'));
  });

  it('search snippets of the master block contain no marker', async () => {
    const res = await search('vellumkey');
    const hit = res.hits.find((h) => h.path === 'places/beacon.md');
    assert.ok(hit, 'master block text is searchable in the master view');
    assert.ok(hit.snippet.includes('vellumkey'));
    assert.ok(!/<!--|master\s*-->/.test(hit.snippet), hit.snippet);
    assert.deepEqual((await search('vellumkey', 'public')).hits, []);
  });

  it('a new document appears in search after the campaign changes', async () => {
    assert.deepEqual((await search('lighthouse')).hits, []);
    await fs.writeFile(path.join(tmp, 'lighthouse.md'), '# Beacon\n\nA lighthouse on the cliff.\n');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const hits = (await search('lighthouse')).hits;
    assert.ok(hits.some((hit) => hit.path === 'lighthouse.md'));
    await fs.rm(path.join(tmp, 'lighthouse.md'));
  });

  it('backlinks list the documents that link to this one, public view only public ones', async () => {
    const pub = await readDoc('keep.md', 'public');
    assert.deepEqual(pub.backlinks.map((b) => b.path), ['places/harbor.md']);
    const hidden = await readDoc('secrets/npc.md', 'public');
    assert.deepEqual(hidden.backlinks, []);
  });

  it('checks run the engine and report sketches and exclusions in plain language', async () => {
    const res = await request(server.port, { method: 'POST', path: '/api/checks/run' });
    assert.equal(res.status, 200, res.text);
    const checks = res.json as ChecksResponse;
    assert.ok(Array.isArray(checks.brokenLinks));
    assert.ok(checks.sketches.includes('Ruins'));
    assert.deepEqual(checks.exclusions, ['harbor, population: 40 (rounded in the text)']);
    assert.match(checks.checkedAt, /^\d{4}-\d{2}-\d{2}T/);

    const cached = await get('/api/checks');
    assert.equal(cached.status, 200);
    assert.equal((cached.json as ChecksResponse).checkedAt, checks.checkedAt);
  });

  it('a failing engine gives a plain 500 error', async () => {
    const broken = await startServer((port) =>
      apiFor(createCtx({ campaignRoot: tmp, frameworkRoot: '/nonexistent/yllir', port, log: () => {} })),
    );
    try {
      const res = await request(broken.port, { method: 'POST', path: '/api/checks/run' });
      assert.equal(res.status, 500);
      assert.deepEqual(res.json, { error: CHECK_FAILED_MESSAGE });
    } finally {
      await broken.close();
    }
  });
});

// Typo-tolerant search: a synthetic campaign with names one letter apart, an alias and a
// master-only homonym. Searched through the real index (getSearchIndex) and the route.
const FUZZY_CAMPAIGN_YAML = `schema: 1
campaign:
  name: Typo Fixture
  slug: typo-fixture
  seed: seed.md
language:
  main: en
structure:
  - folder: places
    type: places
  - folder: secrets
    type: master-only
`;

const placeDoc = (id: string, title: string, body: string, aliases?: string) => `<!-- yllir
id: ${id}
kind: place
provenance: master
${aliases === undefined ? '' : `aliases: [${aliases}]\n`}-->
# ${title}

${body}
`;

const WORD_RE = /[\p{L}\p{N}]+/gu;

/** A search document built by hand, with the same folding the real index uses. */
function handDoc(fold: DocModules['fold'], docPath: string, title: string, aliases: string[] = [], text = ''): SearchDoc {
  const { folded, map } = fold.foldText(text);
  const words = [...folded.matchAll(WORD_RE)].map((match) => ({ word: match[0], pos: match.index ?? 0 }));
  return {
    path: docPath,
    title,
    masterOnly: false,
    text,
    folded,
    map,
    words,
    titleWords: fold.foldText(title).folded.match(WORD_RE) ?? [],
    aliasWords: aliases.flatMap((alias) =>
      (fold.foldText(alias).folded.match(WORD_RE) ?? []).map((word) => ({ word, alias })),
    ),
  };
}

function handIndex(docs: SearchDoc[]): SearchIndex {
  return { view: 'master', docs, vocabulary: [] };
}

describe('typo-tolerant search', () => {
  let tmp: string;
  let server: RunningServer;
  let ctx: Ctx;
  let fold: DocModules['fold'];
  let master: SearchIndex;
  let publicIndex: SearchIndex;

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ms-fuzzy-'));
    const write = async (rel: string, content: string) => {
      await fs.mkdir(path.dirname(path.join(tmp, rel)), { recursive: true });
      await fs.writeFile(path.join(tmp, rel), content);
    };
    await write('campaign.yaml', FUZZY_CAMPAIGN_YAML);
    await write('seed.md', '# Seed\n\nA quiet world.\n');
    await write('places/merivale.md', placeDoc('merivale', 'Merivale', 'The old port of Merivale stands on the bay.'));
    await write('places/merivala.md', placeDoc('merivala', 'Merivala', 'A quiet village inland.'));
    await write('places/thornwick.md', placeDoc('thornwick', 'Thornwick Keep', 'A keep of grey stone.', 'Vellara Hold'));
    await write('places/corvana.md', placeDoc('corvana', 'Corvana', 'A hill fort.'));
    await write('places/dunmere.md', placeDoc('dunmere', 'Dunmere', 'A mill town.', 'Corvanne'));
    await write('secrets/shadow.md', placeDoc('shadow', 'Mervala Ledger', 'A ledger of debts.'));
    server = await startServer((port) => {
      ctx = createCtx({ campaignRoot: tmp, frameworkRoot: REAL_FRAMEWORK, port, log: () => {} });
      return apiFor(ctx);
    });
    const mods = await loadDocModules(ctx);
    fold = mods.fold;
    master = await getSearchIndex(ctx, 'master', mods);
    publicIndex = await getSearchIndex(ctx, 'public', mods);
  });

  after(async () => {
    await server.close();
    invalidateDocsIndex(tmp);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const find = (index: SearchIndex, q: string, limit?: number) => searchIndex(index, q, fold, limit);
  const hitOf = (index: SearchIndex, q: string, title: string) => find(index, q).find((hit) => hit.title === title);

  it('a typo finds the document as similar to its title', () => {
    const hit = hitOf(master, 'Mervale', 'Merivale');
    assert.ok(hit, 'Mervale finds Merivale');
    assert.equal(hit.similarTo, 'Merivale');
  });

  it('an exact match ranks before a similar one and carries no similarTo', () => {
    const hits = find(master, 'Merivale');
    assert.equal(hits[0].title, 'Merivale');
    assert.equal(hits[0].similarTo, undefined);
    assert.ok('similarTo' in hits[1] && hits[1].similarTo === 'Merivala', 'Merivala follows as similar');
  });

  it('a typo of an alias finds the document, labelled with the alias as written', () => {
    const hit = hitOf(master, 'Velara', 'Thornwick Keep');
    assert.ok(hit, 'Velara finds the document through its alias');
    assert.equal(hit.similarTo, 'Vellara Hold');
  });

  it('a wrong word of 3 letters finds nothing', () => {
    assert.deepEqual(find(master, 'Ulk'), []);
  });

  it('a correct prefix is never marked similar', () => {
    const hits = find(master, 'Meri');
    assert.deepEqual(hits.map((hit) => hit.title).sort(), ['Merivala', 'Merivale']);
    for (const hit of hits) assert.equal(hit.similarTo, undefined, hit.title);
  });

  it('accent and capital differences are not typos', () => {
    const hit = hitOf(master, 'MÉRIVALE', 'Merivale');
    assert.ok(hit, 'accented capitals find the document');
    assert.equal(hit.similarTo, undefined);
    assert.equal(find(master, 'mérivale')[0].title, 'Merivale');
    assert.equal(find(master, 'mérivale')[0].similarTo, undefined);
  });

  it('a half-typed word with a typo matches the start of a title', () => {
    const hit = hitOf(master, 'Merivl', 'Merivale');
    assert.ok(hit, 'Merivl finds Merivale');
    assert.equal(hit.similarTo, 'Merivale');
  });

  it('a half-typed correct word of 3 letters is an exact prefix, never a similar match', () => {
    for (const hit of find(master, 'Mer')) assert.equal(hit.similarTo, undefined, hit.title);
  });

  it('a two-word query with one exact word and one typo finds the document through the typo', () => {
    const hit = hitOf(master, 'Thornwik Keep', 'Thornwick Keep');
    assert.ok(hit, 'Thornwik Keep finds Thornwick Keep');
    assert.equal(hit.similarTo, 'Thornwick Keep');
  });

  it('a master-only document never appears in the public search, and does in the master one', async () => {
    const publicHits = find(publicIndex, 'Mervale');
    assert.ok(!publicHits.some((hit) => hit.title === 'Mervala Ledger'), 'homonym leaked to the public index');
    assert.ok(find(master, 'Mervale').some((hit) => hit.title === 'Mervala Ledger'));

    const res = await request(server.port, { path: `/api/search?q=${encodeURIComponent('Mervale')}&view=public` });
    assert.equal(res.status, 200);
    const hits = (res.json as SearchResponse).hits;
    assert.ok(hits.some((hit) => hit.title === 'Merivale'), 'public route finds the public document');
    assert.ok(!hits.some((hit) => hit.path.startsWith('secrets/')), 'public route leaked a master-only document');
  });

  it('the limit holds: similar results never push out exact ones', () => {
    assert.deepEqual(find(master, 'Merivale', 1).map((hit) => hit.title), ['Merivale']);
    assert.deepEqual(find(master, 'Merivale', 2).map((hit) => hit.title), ['Merivale', 'Merivala']);
    assert.equal(find(master, 'Merivale', 2)[1].similarTo, 'Merivala');
  });

  it('similar results: a one-letter difference comes before a two-letter difference', () => {
    const index = handIndex([
      handDoc(fold, 'two.md', 'Meriwala'),
      handDoc(fold, 'one.md', 'Merivala'),
      handDoc(fold, 'exact.md', 'Merivale'),
    ]);
    assert.deepEqual(find(index, 'Merivale').map((hit) => hit.title), ['Merivale', 'Merivala', 'Meriwala']);
    assert.equal(find(index, 'Merivale')[2].similarTo, 'Meriwala');
  });

  it('similar results: at equal distance a title match comes before an alias match', () => {
    const index = handIndex([
      handDoc(fold, 'alias.md', 'Dunmere', ['Corvanne']),
      handDoc(fold, 'title.md', 'Corvana'),
    ]);
    const hits = find(index, 'Corvane');
    assert.deepEqual(hits.map((hit) => hit.title), ['Corvana', 'Dunmere']);
    assert.equal(hits[1].similarTo, 'Corvanne');
  });

  it('answers a typo query on 2,000 documents in under one second', () => {
    const syllables = ['mer', 'iva', 'le', 'cor', 'van', 'ne', 'dun', 'mo', 'ra', 'thorn', 'wick', 'vel'];
    const docs: SearchDoc[] = [];
    for (let i = 0; i < 2000; i++) {
      const name = `${syllables[i % 12]}${syllables[(i * 7) % 12]}${syllables[(i * 13) % 12]}${i}`;
      docs.push(handDoc(fold, `gen/${i}.md`, name, [`${name}x`], 'A generated place with some body text.'));
    }
    docs.push(handDoc(fold, 'target.md', 'Merivale', [], 'The old port.'));
    const index = handIndex(docs);
    const started = performance.now();
    const hits = find(index, 'Mervale');
    const elapsed = performance.now() - started;
    assert.ok(hits.some((hit) => hit.title === 'Merivale'));
    assert.ok(elapsed < 1000, `typo query took ${elapsed.toFixed(1)} ms`);
  });
});

describe('similar names stay separate', () => {
  let fold: DocModules['fold'];

  before(async () => {
    fold = (await loadDocModules({ frameworkRoot: REAL_FRAMEWORK })).fold;
  });

  const find = (index: SearchIndex, q: string) => searchIndex(index, q, fold);
  const twins = () =>
    handIndex([
      handDoc(fold, 'places/merivale.md', 'Merivale'),
      handDoc(fold, 'places/merivala.md', 'Merivala'),
      handDoc(fold, 'people/aldric-a.md', 'Aldric'),
      handDoc(fold, 'people/aldric-b.md', 'Aldric'),
    ]);

  it('searching Merivale lists both, the exact one first and the other as similar', () => {
    const hits = find(twins(), 'Merivale');
    assert.deepEqual(hits.map((hit) => [hit.title, hit.similarTo]), [
      ['Merivale', undefined],
      ['Merivala', 'Merivala'],
    ]);
  });

  it('searching Merivala lists both, the exact one first and the other as similar', () => {
    const hits = find(twins(), 'Merivala');
    assert.deepEqual(hits.map((hit) => [hit.title, hit.similarTo]), [
      ['Merivala', undefined],
      ['Merivale', 'Merivale'],
    ]);
  });

  it('two documents with the same title are both listed', () => {
    const hits = find(twins(), 'Aldric');
    assert.deepEqual(hits.map((hit) => hit.path).sort(), ['people/aldric-a.md', 'people/aldric-b.md']);
    for (const hit of hits) assert.equal(hit.similarTo, undefined, hit.path);
  });

  it('across the suite queries, no similar result is listed before an exact one', () => {
    const index = handIndex([
      ...twins().docs,
      handDoc(fold, 'places/meriva.md', 'Meriva', ['Merivalo']),
      handDoc(fold, 'places/elders.md', 'Elders', [], 'Merivale is mentioned in the body.'),
    ]);
    const queries = ['Merivale', 'Merivala', 'Mervale', 'Meriva', 'Meri', 'Aldric', 'Aldrik', 'Merivale Aldric', 'Merivlo'];
    for (const query of queries) {
      let sawSimilar = false;
      for (const hit of find(index, query)) {
        if (hit.similarTo !== undefined) sawSimilar = true;
        else assert.ok(!sawSimilar, `"${query}": exact "${hit.title}" listed after a similar result`);
      }
    }
  });
});

describe('did you mean', () => {
  let fold: DocModules['fold'];
  let index: SearchIndex;

  before(async () => {
    fold = (await loadDocModules({ frameworkRoot: REAL_FRAMEWORK })).fold;
    // An index whose vocabulary is built as the real index builds it: distinct title and alias words.
    const docs = [
      handDoc(fold, 'places/merivale.md', 'Merivale', [], 'The capitano keeps the old port.'),
      handDoc(fold, 'places/thornwick.md', 'Thornwick Keep', ['Vellara Hold']),
    ];
    index = handIndex(docs);
    index.vocabulary = [
      ...new Set(docs.flatMap((doc) => [...doc.titleWords, ...doc.aliasWords.map((entry) => entry.word)])),
    ].sort();
  });

  it('a misspelled word suggests the closest real word', () => {
    assert.equal(suggestFor(index, 'Mervale', fold, 0), 'Merivale');
  });

  it('the other words of the query are kept as typed', () => {
    assert.equal(suggestFor(index, 'capitano Mervale', fold, 0), 'capitano Merivale');
  });

  it('a query with 3 or more exact results gets no suggestion', () => {
    assert.equal(suggestFor(index, 'Mervale', fold, 3), undefined);
  });

  it('a 3-letter unknown word gets no suggestion', () => {
    assert.equal(suggestFor(index, 'Ulk', fold, 0), undefined);
  });

  it('a query whose words are all known gets no suggestion', () => {
    assert.equal(suggestFor(index, 'Merivale', fold, 0), undefined);
    assert.equal(suggestFor(index, 'Meri', fold, 0), undefined);
  });

  it('an unknown word with nothing close gets no suggestion', () => {
    assert.equal(suggestFor(index, 'Zzqxwvut', fold, 0), undefined);
  });
});

// The did-you-mean suggestion on the /search route: a synthetic campaign on disk, searched over HTTP.
describe('did you mean on the search route', () => {
  let tmp: string;
  let server: RunningServer;

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ms-didyoumean-'));
    const write = async (rel: string, content: string) => {
      await fs.mkdir(path.dirname(path.join(tmp, rel)), { recursive: true });
      await fs.writeFile(path.join(tmp, rel), content);
    };
    await write('campaign.yaml', FUZZY_CAMPAIGN_YAML);
    await write('seed.md', '# Seed\n\nA quiet world.\n');
    await write('places/merivale.md', placeDoc('merivale', 'Merivale', 'The old port of Merivale stands on the bay.'));
    await write('places/capitano.md', placeDoc('capitano', 'Capitano Brask', 'A captain of the guard.'));
    server = await startServer((port) => {
      const ctx = createCtx({ campaignRoot: tmp, frameworkRoot: REAL_FRAMEWORK, port, log: () => {} });
      return apiFor(ctx);
    });
  });

  after(async () => {
    await server.close();
    invalidateDocsIndex(tmp);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const search = async (q: string) => {
    const res = await request(server.port, { path: `/api/search?q=${encodeURIComponent(q)}` });
    assert.equal(res.status, 200);
    return res.json as SearchResponse;
  };

  it('a typo sends didYouMean with the corrected word, and the hit is similar', async () => {
    const body = await search('Mervale');
    const hit = body.hits.find((h) => h.title === 'Merivale');
    assert.ok(hit, 'Mervale finds Merivale');
    assert.equal(hit.similarTo, 'Merivale');
    assert.equal(body.didYouMean, 'Merivale');
  });

  it('an exact query has no didYouMean key and its hit has no similarTo key', async () => {
    const body = await search('Merivale');
    assert.equal('didYouMean' in body, false);
    const hit = body.hits.find((h) => h.title === 'Merivale');
    assert.ok(hit, 'Merivale is found');
    assert.equal('similarTo' in hit, false);
  });

  it('a two-word query keeps the known word and corrects only the unknown one', async () => {
    const body = await search('capitano Mervale');
    assert.equal(body.didYouMean, 'capitano Merivale');
  });
});

// Whole-title first: inside the exact tier, a document whose title has a word equal to every
// query term comes before a document that only matches by prefix or in the body.
describe('whole title word first', () => {
  let fold: DocModules['fold'];

  before(async () => {
    fold = (await loadDocModules({ frameworkRoot: REAL_FRAMEWORK })).fold;
  });

  const find = (index: SearchIndex, q: string) => searchIndex(index, q, fold);

  it('query Meri lists the title equal to it, then the title with a longer prefix match, then the body-only match', () => {
    const index = handIndex([
      handDoc(fold, 'places/merivale.md', 'Merivale', [], 'The port of Merivale stands on the bay.'),
      handDoc(fold, 'places/meri.md', 'Meri', [], 'A quiet place by the water.'),
      handDoc(fold, 'places/hollow.md', 'Hollow Vale', [], 'Travellers once spoke of meri at the inn.'),
    ]);
    assert.deepEqual(
      find(index, 'Meri').map((hit) => hit.title),
      ['Meri', 'Merivale', 'Hollow Vale'],
    );
  });

  it('query Merivale lists the document titled Merivale first, with Merivale Keep also before a body-only match', () => {
    const index = handIndex([
      handDoc(fold, 'places/hollow.md', 'Hollow Vale', [], 'Travellers once spoke of merivale at the inn.'),
      handDoc(fold, 'places/keep.md', 'Merivale Keep', [], 'A tower above the harbour.'),
      handDoc(fold, 'places/merivale.md', 'Merivale', [], 'A tower above the harbour.'),
    ]);
    const hits = find(index, 'Merivale').map((hit) => hit.title);
    assert.equal(hits[0], 'Merivale');
    assert.deepEqual(hits.slice(0, 2).sort(), ['Merivale', 'Merivale Keep']);
    assert.equal(hits[2], 'Hollow Vale');
  });
});
