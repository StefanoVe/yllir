import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAIN_FRESH_MS, Presence, PRESENCE_WINDOW_MS } from './presence.js';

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

  it('claim auto with no main makes that window main, and a second auto keeps the first', () => {
    let t = 0;
    const p = new Presence(() => t);
    assert.equal(p.claim('a', 'auto'), 'a');
    assert.equal(p.claim('b', 'auto'), 'a');
    assert.equal(p.getMainId(), 'a');
  });

  it('claim take makes the window main even when another one is', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.claim('a', 'auto');
    assert.equal(p.claim('b', 'take'), 'b');
    assert.equal(p.getMainId(), 'b');
  });

  it('a bye of the main window clears the main and calls onMainChange with null', () => {
    let t = 0;
    const p = new Presence(() => t);
    const seen: Array<string | null> = [];
    p.onMainChange((mainId) => seen.push(mainId));
    p.claim('a', 'auto');
    p.bye('a');
    assert.equal(p.getMainId(), null);
    assert.deepEqual(seen, ['a', null]);
  });

  it('a bye of a window that is not main keeps the main', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.claim('a', 'auto');
    p.claim('b', 'none');
    p.bye('b');
    assert.equal(p.getMainId(), 'a');
  });

  it('auto takes the main when the holder has expired', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.claim('a', 'auto');
    t = MAIN_FRESH_MS;
    assert.equal(p.claim('b', 'auto'), 'b');
    assert.equal(p.getMainId(), 'b');
  });

  it('a crashed main stops blocking after MAIN_FRESH_MS, not after PRESENCE_WINDOW_MS', () => {
    let t = 0;
    const p = new Presence(() => t);
    const seen: Array<string | null> = [];
    p.onMainChange((mainId) => seen.push(mainId));
    p.claim('main', 'auto');
    t = MAIN_FRESH_MS - 1;
    assert.equal(p.claim('second', 'auto'), 'main');
    assert.equal(p.getMainId(), 'main');
    t = MAIN_FRESH_MS;
    assert.equal(p.claim('second', 'none'), null);
    assert.deepEqual(seen, ['main', null]);
    assert.equal(p.claim('second', 'auto'), 'second');
    assert.equal(p.getMainId(), 'second');
  });

  it('getMainId drops a main that has not beaten for MAIN_FRESH_MS', () => {
    let t = 0;
    const p = new Presence(() => t);
    p.claim('a', 'auto');
    t = MAIN_FRESH_MS;
    assert.equal(p.getMainId(), null);
  });

  it('claim none never changes a fresh main', () => {
    let t = 0;
    const p = new Presence(() => t);
    assert.equal(p.claim('a', 'none'), null);
    p.claim('b', 'take');
    t = MAIN_FRESH_MS - 1;
    assert.equal(p.claim('a', 'none'), 'b');
    assert.equal(p.getMainId(), 'b');
  });

  it('a claim still records the beat for isAlive and onChange', () => {
    let t = 0;
    const p = new Presence(() => t);
    let calls = 0;
    p.onChange(() => {
      calls += 1;
    });
    p.claim('a', 'none');
    assert.equal(calls, 1);
    assert.equal(p.isAlive(0), true);
  });

  it('onMainChange is not called when the main does not change', () => {
    let t = 0;
    const p = new Presence(() => t);
    let calls = 0;
    p.onMainChange(() => {
      calls += 1;
    });
    p.claim('a', 'auto');
    p.claim('a', 'auto');
    p.claim('a', 'take');
    p.claim('b', 'auto');
    p.claim('b', 'none');
    assert.equal(calls, 1);
    p.bye('b');
    assert.equal(calls, 1);
  });
});
