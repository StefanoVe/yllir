import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { request } from '../testing.js';
import { openFixture, type Fixture } from './fixture.js';

const JSON_TYPE = 'application/json';

const fixtures: Fixture[] = [];
after(async () => {
  for (const f of fixtures) await f.close();
});

async function open(): Promise<Fixture> {
  const f = await openFixture('schema: 1\ncampaign:\n  name: Test Campaign\n  slug: test-campaign\nlanguage:\n  main: en\n');
  fixtures.push(f);
  return f;
}

/** Sends a raw request with a chosen content type, the way a beacon does. */
async function raw(f: Fixture, urlPath: string, body: string, contentType: string) {
  return request(f.port, {
    method: 'POST',
    path: urlPath,
    headers: { host: `127.0.0.1:${f.port}`, 'content-type': contentType, origin: `http://127.0.0.1:${f.port}` },
    body,
  });
}

describe('POST /api/presence and /api/presence/bye', () => {
  it('a beat answers 204 and marks the window alive', async () => {
    const f = await open();
    const res = await f.call('POST', '/api/presence', { windowId: 'w1' });
    assert.equal(res.status, 204, res.text);
    assert.equal(f.ctx.presence.isAlive(0), true);
  });

  it('a beat without a window id answers 400', async () => {
    const f = await open();
    const res = await f.call('POST', '/api/presence', {});
    assert.equal(res.status, 400);
    assert.deepEqual(res.json, { error: 'A window id is needed.' });
  });

  it('a beat with a 65-character window id answers 400', async () => {
    const f = await open();
    const res = await f.call('POST', '/api/presence', { windowId: 'x'.repeat(65) });
    assert.equal(res.status, 400);
    assert.equal(f.ctx.presence.isAlive(0), false);
  });

  it('a bye sent as text/plain (as a beacon does) answers 204 and forgets the window', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'w1' });
    const res = await raw(f, '/api/presence/bye', '{"windowId":"w1"}', 'text/plain;charset=UTF-8');
    assert.equal(res.status, 204, res.text);
    assert.equal(f.ctx.presence.isAlive(0), false);
  });

  it('a bye sent as application/json answers 204 and forgets the window', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'w2' });
    const res = await raw(f, '/api/presence/bye', '{"windowId":"w2"}', JSON_TYPE);
    assert.equal(res.status, 204, res.text);
    assert.equal(f.ctx.presence.isAlive(0), false);
  });

  it('a bye with a garbage text body answers 204 and changes nothing', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'w3' });
    const res = await raw(f, '/api/presence/bye', 'not json at all', 'text/plain');
    assert.equal(res.status, 204, res.text);
    assert.equal(f.ctx.presence.isAlive(0), true);
  });
});
