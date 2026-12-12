import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Ctx } from '../context.js';
import { getSearchIndex, searchIndex } from '../docs/index-cache.js';
import { loadDocModules } from '../docs/scan.js';
import { createArchive } from './archive.js';
import { CampaignCategories, loadCategoryEntries } from './categories.js';
import { contextFor, removeCampaign } from './test-support.js';

const CAMPAIGN_YAML = `schema: 1
campaign:
  name: Similar Fixture
  slug: similar-fixture
  seed: seed.md
language:
  main: en
structure:
  - folder: places
    type: places
`;

const placeDoc = (id: string, title: string, body: string) => `<!-- yllir
id: ${id}
kind: place
provenance: master
-->
# ${title}

${body}
`;

let root: string;
let ctx: Ctx;
let archive: ReturnType<typeof createArchive>;

before(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'yllir-archive-similar-'));
  const write = async (rel: string, content: string) => {
    await fs.mkdir(path.dirname(path.join(root, rel)), { recursive: true });
    await fs.writeFile(path.join(root, rel), content);
  };
  await write('campaign.yaml', CAMPAIGN_YAML);
  await write('seed.md', '# Seed\n\nA quiet world.\n');
  await write('places/merivale.md', placeDoc('merivale', 'Merivale', 'The old port stands on the bay.'));
  await write('places/merivala.md', placeDoc('merivala', 'Merivala', 'A quiet village inland.'));
  ctx = contextFor(root, []);
  const categories = new CampaignCategories();
  archive = createArchive(ctx, categories, async () => {
    categories.load(await loadCategoryEntries(ctx));
  });
  await archive.idle();
});

after(async () => {
  await archive.close();
  await ctx.closeAll();
  await removeCampaign(root);
});

describe('cockpit archive search keeps similarTo', () => {
  it('passes similarTo through and keeps the searchIndex path order', async () => {
    const mods = await loadDocModules(ctx);
    const index = await getSearchIndex(ctx, 'master', mods);
    const direct = searchIndex(index, 'Mervale', mods.fold, 30);
    const hits = archive.search('Mervale').hits;
    assert.deepEqual(
      hits.map((h) => h.path),
      direct.filter((r) => r.path === 'places/merivale.md' || r.path === 'places/merivala.md').map((r) => r.path),
      'same order as searchIndex',
    );
    const merivale = hits.find((h) => h.path === 'places/merivale.md');
    assert.ok(merivale, 'Merivale is among the hits');
    assert.equal(merivale.similarTo, 'Merivale');
    assert.equal(merivale.similarTo, direct.find((r) => r.path === 'places/merivale.md')?.similarTo);
    const exact = archive.search('Merivale').hits;
    assert.equal(exact[0]?.title, 'Merivale');
    assert.equal(exact[0]?.similarTo, undefined, 'an exact hit carries no similarTo');
  });

  it('suggests the whole corrected query only when the exact results are few', () => {
    const typo = archive.search('Mervale');
    assert.equal(typo.didYouMean, 'Merivale');
    const exact = archive.search('Merivale');
    assert.equal(Object.prototype.hasOwnProperty.call(exact, 'didYouMean'), false, 'no didYouMean key on an exact query');
  });
});
