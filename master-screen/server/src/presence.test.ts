import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Presence, PRESENCE_WINDOW_MS } from './presence.js';

describe('Presence', () => {
  it('is alive only with a live stream when no window has beaten', () => {
    let t = 0;
    const p = new Presence(() => t);
    assert.equal(p.isAlive(0), false);
    assert.equal(p.isAlive(1), true);
  });

  it('stays alive for PRESENCE_WINDOW_MS after a beat', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.beat('a');
    assert.equal(p.isAlive(0), true);
    t = PRESENCE_WINDOW_MS - 1;
    assert.equal(p.isAlive(0), true);
    t = PRESENCE_WINDOW_MS;
    assert.equal(p.isAlive(0), false);
  });

  it('is not alive after a bye', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.beat('a');
    p.bye('a');
    assert.equal(p.isAlive(0), false);
  });

  it('ignores a bye for an unknown id', () => {
    let t = 0;
    const p = new Presence(() => t);
    assert.doesNotThrow(() => p.bye('unknown'));
    assert.equal(p.isAlive(0), false);
  });

  it('is alive while one of two windows is still fresh', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.beat('old');
    t = PRESENCE_WINDOW_MS - 10;
    p.beat('fresh');
    t = PRESENCE_WINDOW_MS + 10;
    assert.equal(p.isAlive(0), true);
    t = PRESENCE_WINDOW_MS - 10 + PRESENCE_WINDOW_MS;
    assert.equal(p.isAlive(0), false);
  });

  it('calls onChange once per beat and per bye', () => {
    let t = 0;
    const p = new Presence(() => t);
    let calls = 0;
    p.onChange(() => {
      calls += 1;
    });
    p.beat('a');
    assert.equal(calls, 1);
    p.beat('a');
    assert.equal(calls, 2);
    p.bye('a');
    assert.equal(calls, 3);
  });
});
