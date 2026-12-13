// GET /api/docs gives each document the card kind the board uses for it (DocSummary.kind),
// from its campaign category.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import type { DocsResponse } from '../../../shared/src/types.js';
import { createCtx, type Ctx } from '../context.js';
import { request, startServer, type RunningServer } from '../testing.js';
import { registerDocsRoutes } from './docs.js';

// The real framework in this repository (four levels up from src/routes/).
const REAL_FRAMEWORK = fileURLToPath(new URL('../../../../yllir', import.meta.url));

const CAMPAIGN_YAML = `schema: 1
campaign:
  name: Kind Fixture
  slug: kind-fixture
  seed: seed.md
language:
  main: en
structure:
  - id: creature
    folder: Creature
    type: creature
  - id: places
    folder: Places
    type: places
`;

describe('GET /api/docs kind', () => {
  let tmp: string;
  let server: RunningServer;
  let ctx: Ctx;

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ms-docs-kind-'));
    const write = async (rel: string, content: string) => {
      await fs.mkdir(path.dirname(path.join(tmp, rel)), { recursive: true });
      await fs.writeFile(path.join(tmp, rel), content);
    };
    await write('campaign.yaml', CAMPAIGN_YAML);
    await write('seed.md', '# World Seed\n\nA seed.\n');
    await write('Creature/Ember Worm.md', '# Ember Worm\n\nA worm of coals.\n');
    await write('Places/Harbor.md', '# Harbor\n\nA harbor.\n');
    await write('keep.md', '# The Keep\n\nA keep with no category.\n');

    server = await startServer((port) => {
      ctx = createCtx({ campaignRoot: tmp, frameworkRoot: REAL_FRAMEWORK, port, log: () => {} });
      const app = express();
      const api = express.Router();
      registerDocsRoutes(api, ctx);
      app.use('/api', api);
      return app;
    });
  });

  after(async () => {
    await server.close();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it('gives a creature in the Creature folder the enemy kind', async () => {
    const res = await request(server.port, { path: '/api/docs' });
    assert.equal(res.status, 200, res.text);
    const docs = (res.json as DocsResponse).docs;
    const worm = docs.find((doc) => doc.path === 'Creature/Ember Worm.md');
    assert.ok(worm, 'creature listed');
    assert.equal(worm.kind, 'enemy');
  });

  it('gives a place the location kind and a document with no category the plot kind', async () => {
    const res = await request(server.port, { path: '/api/docs' });
    const docs = (res.json as DocsResponse).docs;
    assert.equal(docs.find((doc) => doc.path === 'Places/Harbor.md')?.kind, 'location');
    assert.equal(docs.find((doc) => doc.path === 'keep.md')?.kind, 'plot');
  });
});
