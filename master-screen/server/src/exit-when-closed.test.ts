import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { watchExitWhenClosed } from './exit-when-closed.js';

/** Fake timers: the callbacks are stored and run by hand. */
function harness(initialAlive: boolean) {
  const state = { alive: initialAlive, shutdowns: 0 };
  const changeCbs: Array<() => void> = [];
  const timers = new Map<number, () => void>();
  const intervals = new Map<number, () => void>();
  let nextId = 1;
  const deps = {
    isAlive: () => state.alive,
    onChange: (cb: () => void) => {
      changeCbs.push(cb);
    },
    graceMs: 60_000,
    checkEveryMs: 15_000,
    shutdown: () => {
      state.shutdowns++;
    },
    setTimer: ((cb: () => void) => {
      const id = nextId++;
      timers.set(id, () => {
        timers.delete(id);
        cb();
      });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout,
    clearTimer: ((id: number) => {
      timers.delete(id);
    }) as unknown as typeof clearTimeout,
    setEvery: ((cb: () => void) => {
      const id = nextId++;
      intervals.set(id, cb);
      return id as unknown as ReturnType<typeof setInterval>;
    }) as unknown as typeof setInterval,
  };
  const fire = () => {
    for (const cb of changeCbs) cb();
  };
  const tick = () => {
    for (const cb of intervals.values()) cb();
  };
  return { state, deps, timers, intervals, fire, tick, stop: () => watchExitWhenClosed(deps) };
}

describe('watchExitWhenClosed', () => {
  it('never shuts down when no window was ever alive, even after many checks', () => {
    const h = harness(false);
    h.stop();
    for (let i = 0; i < 20; i++) {
      h.fire();
      h.tick();
    }
    assert.equal(h.timers.size, 0);
    assert.equal(h.state.shutdowns, 0);
  });

  it('starts the grace timer when the last window goes away, and shuts down once when it fires', () => {
    const h = harness(true);
    h.stop();
    h.fire(); // a window is alive: sawWindow
    h.state.alive = false;
    h.fire();
    assert.equal(h.timers.size, 1);
    h.fire(); // a second event does not start another timer
    assert.equal(h.timers.size, 1);
    for (const cb of [...h.timers.values()]) cb();
    assert.equal(h.state.shutdowns, 1);
    assert.equal(h.timers.size, 0);
  });

  it('cancels the timer when a window is alive again before it fires', () => {
    const h = harness(true);
    h.stop();
    h.fire();
    h.state.alive = false;
    h.fire();
    assert.equal(h.timers.size, 1);
    h.state.alive = true;
    h.fire();
    assert.equal(h.timers.size, 0);
    assert.equal(h.state.shutdowns, 0);
  });

  it('the interval check starts the logic too, when presence expires without any event', () => {
    const h = harness(true);
    h.stop();
    h.tick(); // alive: sawWindow becomes true from the interval
    h.state.alive = false;
    h.tick();
    assert.equal(h.timers.size, 1);
    for (const cb of [...h.timers.values()]) cb();
    assert.equal(h.state.shutdowns, 1);
  });

  it('the stop function clears the interval and any pending timer', () => {
    const h = harness(true);
    const stop = h.stop();
    h.tick(); // a window was alive
    h.state.alive = false;
    h.tick();
    assert.equal(h.timers.size, 1);
    stop();
    assert.equal(h.timers.size, 0);
  });
});
