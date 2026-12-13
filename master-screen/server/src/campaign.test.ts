import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { isScreenOutdated, readScreenPin } from './campaign.js';

describe('isScreenOutdated', () => {
  it('is true only when the pinned version is higher', () => {
    assert.equal(isScreenOutdated('0.31.2', '0.32.0'), true);
    assert.equal(isScreenOutdated('0.9.9', '0.10.0'), true);
    assert.equal(isScreenOutdated('0.32.0', '0.32.0'), false);
    assert.equal(isScreenOutdated('0.33.0', '0.32.0'), false);
  });

  it('is false when a version is missing or not semver', () => {
    assert.equal(isScreenOutdated('unknown', '0.32.0'), false);
    assert.equal(isScreenOutdated('0.31.2', null), false);
    assert.equal(isScreenOutdated('0.31.2', 'abc'), false);
  });
});

describe('readScreenPin', () => {
  it('reads the pinned version from master-screen.json', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pin-'));
    try {
      await fs.writeFile(path.join(dir, 'master-screen.json'), '{"version":"0.32.0"}');
      assert.equal(await readScreenPin(dir), '0.32.0');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('returns null when the file is missing', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pin-'));
    try {
      assert.equal(await readScreenPin(dir), null);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('returns null when the JSON is malformed', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pin-'));
    try {
      await fs.writeFile(path.join(dir, 'master-screen.json'), '{"version":');
      assert.equal(await readScreenPin(dir), null);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('returns null when the version is not semver', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pin-'));
    try {
      await fs.writeFile(path.join(dir, 'master-screen.json'), '{"version":"x"}');
      assert.equal(await readScreenPin(dir), null);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
