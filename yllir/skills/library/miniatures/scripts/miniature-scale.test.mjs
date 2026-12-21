// Tests for the miniature-scale command line: usage, prop mode, not-a-subject, not-public and a good read.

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

test('an item sheet without --prop is prop mode with the sheet title as name', () => {
  const root = makeCampaign({
    'Mondo/Oggetto.md': '---\nkind: item\n---\n# Bastone\n\nLunghezza: 1,5 m\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Mondo/Oggetto.md']);
    assert.equal(status, 0);
    assert.match(stdout, /^subject: prop$/m);
    assert.match(stdout, /^name: Bastone$/m);
    assert.match(stdout, /^length_mm: 27$/m);
    assert.match(stdout, /^real_cm: 150$/m);
    assert.match(stdout, /^source: sheet$/m);
    assert.match(stdout, /^exit: 0$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a creature sheet prints subject creature as its first line', () => {
  const root = makeCampaign({
    'Personaggi/Orco.md': '---\nkind: creature\n---\n# Orco\n\nTaglia: Grande\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Personaggi/Orco.md']);
    assert.equal(status, 0);
    assert.match(stdout, /^subject: creature\nsize: large\n/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--prop reads the measure from the line that names the prop in a creature sheet', () => {
  const root = makeCampaign({
    'Personaggi/Mago.md': '---\nkind: character\n---\n# Mago\n\nImpugna un bastone di quercia lungo 1,5 m.\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Personaggi/Mago.md', '--prop', 'bastone']);
    assert.equal(status, 0);
    assert.match(stdout, /^subject: prop$/m);
    assert.match(stdout, /^name: bastone$/m);
    assert.match(stdout, /^length_mm: 27$/m);
    assert.match(stdout, /^real_cm: 150$/m);
    assert.match(stdout, /^source: sheet$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--real-cm from the master overrides the sheet and gives source master', () => {
  const root = makeCampaign({
    'Personaggi/Mago.md': '---\nkind: character\n---\n# Mago\n\nUn bastone lungo 1,5 m.\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Personaggi/Mago.md', '--prop', 'bastone', '--real-cm', '200']);
    assert.equal(status, 0);
    assert.match(stdout, /^real_cm: 200$/m);
    assert.match(stdout, /^length_mm: 36$/m);
    assert.match(stdout, /^source: master$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a prop with no measure gives source unknown and needs measure', () => {
  const root = makeCampaign({
    'Mondo/Oggetto.md': '---\nkind: item\n---\n# Anello\n\nUn anello d\'argento.\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Mondo/Oggetto.md']);
    assert.equal(status, 0);
    assert.match(stdout, /^source: unknown$/m);
    assert.match(stdout, /^needs: measure$/m);
    assert.doesNotMatch(stdout, /^length_mm:/m);
    assert.match(stdout, /^exit: 0$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a measure only inside the master-only block is not used', () => {
  const root = makeCampaign({
    'Mondo/Oggetto.md': '---\nkind: item\n---\n# Scettro\n\nUno scettro antico.\n\n<!-- master -->\nLunghezza: 2 m\n<!-- /master -->\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Mondo/Oggetto.md']);
    assert.equal(status, 0);
    assert.match(stdout, /^source: unknown$/m);
    assert.match(stdout, /^needs: measure$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a sheet without kind is refused as not-a-subject with exit 1', () => {
  const root = makeCampaign({
    'Mondo/Senza.md': '# Senza tipo\n\nLunghezza: 1 m\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Mondo/Senza.md']);
    assert.equal(status, 1);
    assert.match(stdout, /^error: not-a-subject$/m);
    assert.match(stdout, /^message: the sheet has no kind$/m);
    assert.match(stdout, /^exit: 1$/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--real-cm with a non-positive or missing value is a usage error with exit 2', () => {
  const root = makeCampaign({
    'Personaggi/Mago.md': '---\nkind: character\n---\n# Mago\n',
  });
  try {
    assert.equal(run([root, '--document', 'Personaggi/Mago.md', '--real-cm', '0']).status, 2);
    assert.equal(run([root, '--document', 'Personaggi/Mago.md', '--real-cm', '-3']).status, 2);
    assert.equal(run([root, '--document', 'Personaggi/Mago.md', '--real-cm']).status, 2);
    assert.equal(run([root, '--document', 'Personaggi/Mago.md', '--prop']).status, 2);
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

test('a prop sheet in a master-only folder is refused as not-public in prop mode too', () => {
  const root = makeCampaign({
    'Giocatori/Segreto.md': '---\nkind: item\n---\n# Segreto\n\nLunghezza: 1 m\n',
  });
  try {
    const { status, stdout } = run([root, '--document', 'Giocatori/Segreto.md', '--prop', 'Segreto']);
    assert.equal(status, 1);
    assert.match(stdout, /^error: not-public$/m);
    assert.doesNotMatch(stdout, /^length_mm:/m);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
