// Tests of the image-select command line for the repaint operation. The probe table is
// written by hand, so no Codex is run.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeTable } from './lib/providers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SELECT_CLI = path.join(HERE, 'image-select.mjs');

function tempCampaign() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-select-repaint-'));
}

function select(root, ...extra) {
  return spawnSync(process.execPath, [SELECT_CLI, root, ...extra], { encoding: 'utf8' });
}

test('repaint: codex is chosen and needs consent until the master gives it', () => {
  const root = tempCampaign();
  writeTable(root, { providers: { codex: { available: true } } });

  const asked = select(root, '--operation', 'repaint');
  assert.equal(asked.status, 0);
  assert.equal(asked.stdout, 'provider: codex\nreason: automatic\nneeds-consent: yes\nexit: 0\n');

  const recorded = select(root, '--consent', 'codex');
  assert.equal(recorded.status, 0);
  assert.equal(recorded.stdout, 'consent: codex\nexit: 0\n');

  const chosen = select(root, '--operation', 'repaint');
  assert.equal(chosen.stdout, 'provider: codex\nreason: automatic\nneeds-consent: no\nexit: 0\n');
});

test('repaint: no codex in the probe table means no provider', () => {
  const root = tempCampaign();
  writeTable(root, { providers: { codex: { available: false, reason: 'not-installed' } } });

  const result = select(root, '--operation', 'repaint');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, 'provider: none\nreason: none-available\nneeds-consent: no\nexit: 1\n');
});

test('repaint: a requested provider that does not list repaint is unsupported', () => {
  const root = tempCampaign();
  writeTable(root, { providers: { comfyui: { available: true }, codex: { available: true, consent: true } } });

  const result = select(root, '--operation', 'repaint', '--provider', 'comfyui');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, 'provider: none\nreason: requested-unsupported\nneeds-consent: no\nexit: 1\n');
});

test('repaint: the requested codex is chosen with its consent', () => {
  const root = tempCampaign();
  writeTable(root, { providers: { codex: { available: true, consent: true } } });

  const result = select(root, '--operation', 'repaint', '--provider', 'codex');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, 'provider: codex\nreason: requested\nneeds-consent: no\nexit: 0\n');
});

test('miniature: the provider and the consent are those of generate', () => {
  const root = tempCampaign();
  writeTable(root, { providers: { codex: { available: true } } });

  const generate = select(root, '--operation', 'generate');
  const miniature = select(root, '--operation', 'miniature');
  assert.equal(generate.status, 0);
  assert.equal(miniature.status, generate.status);
  assert.equal(miniature.stdout, generate.stdout);
  assert.equal(miniature.stdout, 'provider: codex\nreason: automatic\nneeds-consent: yes\nexit: 0\n');
});
