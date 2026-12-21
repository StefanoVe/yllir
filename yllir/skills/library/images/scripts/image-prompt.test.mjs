// Tests for the image prompt command line, miniature branch: the creature wrapper stays byte-identical,
// a sheet of another kind or --prop gets the object wrapper, and --prop is refused outside miniature jobs.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildJob, MINIATURE_OBJECT_NEGATIVE, MINIATURE_OBJECT_TEMPLATE } from './lib/image-job.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROMPT_CLI = path.join(HERE, 'image-prompt.mjs');

// Pinned copy of the creature wrapper: any change to it is a change to every existing miniature job.
const CREATURE_WRAPPER =
  'Technical reference image for a 3D printed miniature. One single full-body figure of: {SUBJECT_DESCRIPTION}. ' +
  'Monochrome: one single neutral grey colour, shading by light and dark only, no other colours, no texture patterns. ' +
  'Fully transparent background (real alpha), no floor, no ground, no shadow, no scenery, no text, no frame. ' +
  'The whole figure from head to feet with empty margins on every side, near-frontal three-quarter view. ' +
  'Pose made for printing: both feet flat on one level plane, compact stance, arms and hands close to the body, ' +
  'weapons and tools held close to the body or resting on the ground, wings folded against the back, ' +
  'tail curled close to the body and touching the ground, cloak and clothes hanging straight down, ' +
  'no thin or detached parts, no long spikes, nothing floating.';
const CREATURE_NEGATIVE =
  'colour, texture, background, floor, shadow, scenery, text, multiple figures, cropped, outstretched arms, spread wings, raised weapon, flowing cape';

const DESCRIPTION = 'Guardiano Aspetto Un guardiano in armatura di scaglie, con una lancia corta.';

const CONFIG = `schema: 1

campaign:
  name: "Prova"
  slug: prova
  seed: Seme del mondo.md

structure:
  - id: personaggi
    folder: Personaggi
    type: subjects
`;

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

function write(root, rel, text) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, text);
}

function sheet(kind) {
  const head = kind === null ? '---\nid: guardiano\n---\n' : `---\nid: guardiano\nkind: ${kind}\n---\n`;
  return (
    `${head}# Guardiano\n\n## Aspetto\n\nUn guardiano in armatura di scaglie, con una lancia corta.\n\n` +
    '<!-- master -->\nSECRET-LANTERN-42\n<!-- /master -->\n'
  );
}

/** A campaign with one public sheet per case: creature, item, and a sheet with no kind. */
function makeCampaign() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-image-prompt-'));
  tmpDirs.push(root);
  write(root, 'campaign.yaml', CONFIG);
  write(root, 'Seme del mondo.md', 'Seme.\n');
  write(root, 'Personaggi/Guardiano.md', sheet('character'));
  write(root, 'Personaggi/Creatura.md', sheet('creature'));
  write(root, 'Personaggi/Spada.md', sheet('item'));
  write(root, 'Personaggi/Senza tipo.md', sheet(null));
  return root;
}

function runPrompt(root, args) {
  return spawnSync(process.execPath, [PROMPT_CLI, root, ...args], { encoding: 'utf8' });
}

function readJob(root, jobId) {
  return JSON.parse(fs.readFileSync(path.join(root, '.campaign', 'state', 'images', jobId, 'job.json'), 'utf8'));
}

test('a creature sheet keeps the creature wrapper byte-identical', () => {
  const root = makeCampaign();
  const result = buildJob({ root, document: 'Personaggi/Guardiano.md', operation: 'generate', purpose: 'miniature' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.job.prompt, CREATURE_WRAPPER.replace('{SUBJECT_DESCRIPTION}', DESCRIPTION));
  assert.equal(result.job.negative, CREATURE_NEGATIVE);
});

test('a creature kind sheet is a figure too, and a sheet with no kind keeps the figure wrapper', () => {
  const root = makeCampaign();
  const creature = buildJob({ root, document: 'Personaggi/Creatura.md', operation: 'generate', purpose: 'miniature' });
  assert.equal(creature.job.prompt, CREATURE_WRAPPER.replace('{SUBJECT_DESCRIPTION}', DESCRIPTION));
  const noKind = buildJob({ root, document: 'Personaggi/Senza tipo.md', operation: 'generate', purpose: 'miniature' });
  assert.equal(noKind.job.prompt, CREATURE_WRAPPER.replace('{SUBJECT_DESCRIPTION}', DESCRIPTION));
});

test('the object wrapper says one single object, keeps the printable constraints and drops the figure words', () => {
  assert.match(MINIATURE_OBJECT_TEMPLATE, /^Technical reference image for a 3D printed miniature\. One single object of: \{SUBJECT_DESCRIPTION\}\. /);
  for (const word of ['full-body', 'pose', 'Pose', 'limbs', 'figure', 'head to feet']) {
    assert.ok(!MINIATURE_OBJECT_TEMPLATE.includes(word), `object wrapper must not say "${word}"`);
  }
  for (const phrase of ['Monochrome', 'Fully transparent background (real alpha)', 'no text', 'no frame', 'empty margins', 'nothing floating']) {
    assert.ok(MINIATURE_OBJECT_TEMPLATE.includes(phrase), `object wrapper keeps "${phrase}"`);
  }
});

test('a sheet of another kind than creature or character is drawn as one object', () => {
  const root = makeCampaign();
  const result = buildJob({ root, document: 'Personaggi/Spada.md', operation: 'generate', purpose: 'miniature' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.job.prompt, MINIATURE_OBJECT_TEMPLATE.replace('{SUBJECT_DESCRIPTION}', DESCRIPTION));
  assert.equal(result.job.negative, MINIATURE_OBJECT_NEGATIVE);
  assert.ok(!result.job.prompt.includes('SECRET-LANTERN-42'));
});

test('--prop draws the prop alone: the prop name, then the public description, with the object wrapper', () => {
  const root = makeCampaign();
  const run = runPrompt(root, ['--document', 'Personaggi/Guardiano.md', '--operation', 'miniature', '--prop', 'Bastone da viaggio']);
  assert.equal(run.status, 0, run.stdout);
  assert.match(run.stdout, /^job: guardiano-miniature-1\n/m);
  const job = readJob(root, 'guardiano-miniature-1');
  assert.equal(job.prompt, MINIATURE_OBJECT_TEMPLATE.replace('{SUBJECT_DESCRIPTION}', `Bastone da viaggio ${DESCRIPTION}`));
  assert.equal(job.negative, MINIATURE_OBJECT_NEGATIVE);
  assert.equal(job.purpose, 'miniature');
  assert.equal(job.operation, 'generate');
  assert.ok(!job.prompt.includes('SECRET-LANTERN-42'));
  assert.ok(!run.stdout.includes('Technical'));
});

test('--prop with a sheet of kind item still uses the object wrapper once', () => {
  const root = makeCampaign();
  const result = buildJob({ root, document: 'Personaggi/Spada.md', operation: 'generate', purpose: 'miniature', prop: 'Fodero' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.job.prompt, MINIATURE_OBJECT_TEMPLATE.replace('{SUBJECT_DESCRIPTION}', `Fodero ${DESCRIPTION}`));
});

test('--prop is a usage error with any operation other than miniature', () => {
  const root = makeCampaign();
  const generate = runPrompt(root, ['--document', 'Personaggi/Guardiano.md', '--operation', 'generate', '--prop', 'Bastone']);
  assert.equal(generate.status, 2);
  const remove = runPrompt(root, ['--document', 'Personaggi/Guardiano.md', '--operation', 'remove_background', '--image', 'x.png', '--prop', 'Bastone']);
  assert.equal(remove.status, 2);
  assert.ok(!fs.existsSync(path.join(root, '.campaign', 'state', 'images')));
});

test('--prop with no value is a usage error', () => {
  const root = makeCampaign();
  const run = runPrompt(root, ['--document', 'Personaggi/Guardiano.md', '--operation', 'miniature', '--prop']);
  assert.equal(run.status, 2);
});

test('a prop name that is not one line, or is empty, is refused by the library', () => {
  const root = makeCampaign();
  for (const prop of ['', '   ', 'Bastone\nAltro']) {
    const result = buildJob({ root, document: 'Personaggi/Guardiano.md', operation: 'generate', purpose: 'miniature', prop });
    assert.equal(result.ok, false, JSON.stringify(prop));
    assert.equal(result.error, 'bad-prop');
  }
});

test('--prop is refused by the library on a job that is not a miniature', () => {
  const root = makeCampaign();
  const result = buildJob({ root, document: 'Personaggi/Guardiano.md', operation: 'generate', prop: 'Bastone' });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'bad-prop');
});

test('a miniature of a sheet with no public part still has the wrapper and the prop name', () => {
  const root = makeCampaign();
  write(root, 'Personaggi/Vuota.md', '---\nkind: item\n---\n# Vuota\n');
  const result = buildJob({ root, document: 'Personaggi/Vuota.md', operation: 'generate', purpose: 'miniature', prop: 'Lanterna' });
  assert.equal(result.ok, true, result.message);
  assert.ok(result.job.prompt.startsWith(MINIATURE_OBJECT_TEMPLATE.split('{SUBJECT_DESCRIPTION}')[0] + 'Lanterna'));
});
