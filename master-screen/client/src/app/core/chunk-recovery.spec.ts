import { describe, expect, it, vi } from 'vitest';
import { CHUNK_GUARD_KEY, isChunkLoadError, recoverFromChunkError } from './chunk-recovery';

describe('isChunkLoadError', () => {
  it.each([
    'Failed to fetch dynamically imported module: http://x/a.js',
    'Importing a module script failed.',
    'error loading dynamically imported module',
    'ChunkLoadError: Loading chunk 12 failed',
  ])('recognises %s', (message) => {
    expect(isChunkLoadError(new Error(message))).toBe(true);
    expect(isChunkLoadError(message)).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
    expect(isChunkLoadError('boom')).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe('recoverFromChunkError', () => {
  function setup(start: number) {
    const data = new Map<string, string>();
    const storage = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    } as unknown as Storage;
    let t = start;
    const reload = vi.fn();
    const showFallback = vi.fn();
    const deps = { storage, now: () => t, reload, showFallback };
    return {
      data,
      reload,
      showFallback,
      deps,
      at: (ms: number) => {
        t = ms;
      },
    };
  }

  it('reloads once, then shows the fallback on a second failure within 30 s, then reloads again after 31 s', () => {
    const s = setup(1_000);

    expect(recoverFromChunkError(s.deps)).toBe('reload');
    expect(s.reload).toHaveBeenCalledTimes(1);
    expect(s.data.get(CHUNK_GUARD_KEY)).toBe('1000');

    s.at(11_000);
    expect(recoverFromChunkError(s.deps)).toBe('fallback');
    expect(s.showFallback).toHaveBeenCalledTimes(1);
    expect(s.reload).toHaveBeenCalledTimes(1);

    s.at(32_000);
    expect(recoverFromChunkError(s.deps)).toBe('reload');
    expect(s.reload).toHaveBeenCalledTimes(2);
  });

  it('reloads without a guard when storage is unavailable', () => {
    const reload = vi.fn();
    const showFallback = vi.fn();
    const deps = { storage: null, now: () => 5_000, reload, showFallback };
    expect(recoverFromChunkError(deps)).toBe('reload');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(showFallback).not.toHaveBeenCalled();
  });
});
