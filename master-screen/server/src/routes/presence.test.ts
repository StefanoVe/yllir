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
  it('a beat answers 200 with the main id and marks the window alive', async () => {
    const f = await open();
    const res = await f.call('POST', '/api/presence', { windowId: 'w1' });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { mainId: 'w1' });
    assert.equal(f.ctx.presence.isAlive(0), true);
  });

  it('the first window beating with auto is main, and a second auto keeps the first', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'first' });
    const res = await f.call('POST', '/api/presence', { windowId: 'second', claim: 'auto' });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { mainId: 'first' });
  });

  it('take makes the second window main and publishes a window event', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'first' });
    await f.call('POST', '/api/presence', { windowId: 'second' });
    const res = await f.call('POST', '/api/presence', { windowId: 'second', claim: 'take' });
    assert.deepEqual(res.json, { mainId: 'second' });
    assert.ok(f.events.includes('window'));
  });

  it('a claim other than auto, take or none answers 400', async () => {
    const f = await open();
    const res = await f.call('POST', '/api/presence', { windowId: 'w1', claim: 'steal' });
    assert.equal(res.status, 400);
    assert.equal(f.ctx.presence.getMainId(), null);
  });

  it('after the main says bye, a claim none answers mainId null', async () => {
    const f = await open();
    await f.call('POST', '/api/presence', { windowId: 'main' });
    await f.call('POST', '/api/presence/bye', { windowId: 'main' });
    const res = await f.call('POST', '/api/presence', { windowId: 'other', claim: 'none' });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.json, { mainId: null });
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
