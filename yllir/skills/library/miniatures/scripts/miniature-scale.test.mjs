// Tests for the miniature-scale command line: usage, not-a-creature, not-public and a good read.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'miniature-scale.mjs');

const CAMPAIGN_YAML = `schema: 1

campaign:
  name: "Campagna di prova"
  slug: campagna-di-prova
  seed: Seme del mondo.md
  created: 2026-12-09

language:
  main: it
  other: []

prose:
  register: plain

system:
  adapter: dnd-2024

structure:
  - id: luoghi
    folder: Mondo
    type: places
  - id: personaggi
    folder: Personaggi
    type: subjects
  - id: giocatori
    folder: Giocatori
    type: master-only
`;

function makeCampaign(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mini-scale-cli-'));
  fs.writeFileSync(path.join(root, 'campaign.yaml'), CAMPAIGN_YAML);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

function run(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('a creature with "Taglia: Grande" reads large with its measures and exits 0', () => {
  const root = makeCampaign({
    'Personaggi/Orco.md': '---\nkind: creature\n---\n# Orco\n\nTaglia: Grande\n\n## Statistiche\n\nCA 13.\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Personaggi/Orco.md']);
    assert.equal(status, 0);
    assert.match(stdout, /^size: large$/m);
    assert.match(stdout, /^height_mm: 56$/m);
    assert.match(stdout, /^base_mm: 50$/m);
    assert.match(stdout, /^source: adapter$/m);
    assert.match(stdout, /^exit: 0$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a place sheet is refused as not-a-creature with exit 1', () => {
  const root = makeCampaign({
    'Mondo/Luogo.md': '---\nkind: place\n---\n# Luogo\n\nTaglia: Grande\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Mondo/Luogo.md']);
    assert.equal(status, 1);
    assert.match(stdout, /^error: not-a-creature$/m);
    assert.match(stdout, /^message: /m);
    assert.match(stdout, /^exit: 1$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a creature in a master-only folder is refused as not-public with exit 1', () => {
  const root = makeCampaign({
    'Giocatori/Segreto.md': '---\nkind: character\n---\n# Segreto\n\nTaglia: Grande\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Giocatori/Segreto.md']);
    assert.equal(status, 1);
    assert.match(stdout, /^error: not-public$/m);
    assert.match(stdout, /^exit: 1$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a missing --document is a usage error with exit 2', () => {
  const root = makeCampaign({});
  try {
    const { status } = run([root]);
    assert.equal(status, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
