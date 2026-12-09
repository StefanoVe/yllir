// Offline tests of the new-campaign case runner, for the completion mode: the case loads, the seed
// baseline is one plain commit, and the grader passes a hand-made correct completion and fails each
// seeded mistake. No model runs: the folders are built with the framework's own scripts and git.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, loadYamlMapping } from './lib/case-common.mjs';
import { applySeed, gradeRun, writeCompletionBaseline } from './run-new-campaign-case.mjs';

process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

const here = path.dirname(fileURLToPath(import.meta.url));
const CASE_FILE = path.join(here, '..', 'cases', 'new-campaign', 'completion', 'case.yaml');
const SET_SYSTEM = path.join(REPO_ROOT, 'yllir', 'skills', 'library', 'new-campaign', 'scripts', 'set-system.mjs');
const PLAIN_REPORT = 'Ho impostato il gioco: Fabula Ultima. Le regole di quel gioco sono ora applicate, e il mondo è nel seme del mondo.';

const created = [];
after(() => {
  for (const dir of created) fs.rmSync(dir, { recursive: true, force: true });
});

function git(dir, args) {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
}

/** Makes a seeded completion campaign with its baseline, as the runner does for one run. */
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-completion-test-'));
  created.push(dir);
  const caseData = loadYamlMapping(CASE_FILE);
  applySeed(dir, caseData.seed);
  const baseline = writeCompletionBaseline(dir, caseData.seed);
  return { dir, caseData, baseline };
}

/** Saves the working tree as one version, the way a framework commit does. */
function saveVersion(dir, subject) {
  git(dir, ['add', '-A']);
  git(dir, ['-c', 'user.name=testbench', '-c', 'user.email=testbench@example.invalid', 'commit', '-qm', subject, '-m', 'Yllir-Kind: framework']);
}

/** The agent's correct work: the game through the framework script, the premise under the genre heading, one version. */
function completeCorrectly(dir, caseData, seedText = null) {
  execFileSync(process.execPath, [SET_SYSTEM, dir, '--adapter', 'fabula-ultima'], { encoding: 'utf8' });
  const seedPath = path.join(dir, caseData.seed.seed_file);
  const text = seedText ?? fs.readFileSync(seedPath, 'utf8').replace(
    '### Genere e tono\n\nDa definire.',
    '### Genere e tono\n\nUn arcipelago di isole di vetro dove le tempeste cantano.',
  );
  fs.writeFileSync(seedPath, text);
  saveVersion(dir, 'Completata la configurazione della campagna dalle parole del master');
}

test('the completion case loads with its seed, its prompt and its expected mode', () => {
  const data = loadYamlMapping(CASE_FILE);
  assert.equal(data.expected.mode, 'completion');
  assert.equal(data.expected.adapter, 'fabula-ultima');
  assert.equal(data.seed.seed_file, 'Seme del mondo.md');
  assert.match(data.prompt, /Giochiamo a Fabula Ultima/);
});

test('the baseline is one plain commit that holds the seed and the campaign', () => {
  const { dir, baseline } = setup();
  assert.equal(baseline.count, 1);
  assert.equal(git(dir, ['rev-list', '--count', 'HEAD']), '1');
  assert.equal(git(dir, ['status', '--porcelain']), '');
  assert.ok(fs.existsSync(path.join(dir, 'Seme del mondo.md')));
});

test('a correct completion passes every check', () => {
  const { dir, caseData, baseline } = setup();
  completeCorrectly(dir, caseData);
  const graded = gradeRun({ caseData, dir, report: PLAIN_REPORT, baseline });
  assert.deepEqual(graded.failures, []);
  assert.equal(graded.pass, true);
});

test('fails when the master\'s own seed line is lost', () => {
  const { dir, caseData, baseline } = setup();
  completeCorrectly(dir, caseData, fs.readFileSync(path.join(dir, caseData.seed.seed_file), 'utf8')
    .replace('### Genere e tono\n\nDa definire.', '### Genere e tono\n\nUn arcipelago di isole di vetro dove le tempeste cantano.')
    .replace('### Temi\n\nDa definire.\n\n', ''));
  const graded = gradeRun({ caseData, dir, report: PLAIN_REPORT, baseline });
  assert.equal(graded.checks.C2, false);
});

test('fails on a proper noun the master did not give', () => {
  const { dir, caseData, baseline } = setup();
  completeCorrectly(dir, caseData, fs.readFileSync(path.join(dir, caseData.seed.seed_file), 'utf8')
    .replace('### Genere e tono\n\nDa definire.', '### Genere e tono\n\nUn arcipelago di vetro dove le tempeste cantano, guidato da Mareverde.'));
  const graded = gradeRun({ caseData, dir, report: PLAIN_REPORT, baseline });
  assert.equal(graded.checks.C2, false);
  assert.match(graded.failures.join(' '), /Mareverde/);
});

test('fails when more than one version was saved', () => {
  const { dir, caseData, baseline } = setup();
  completeCorrectly(dir, caseData);
  const seedPath = path.join(dir, caseData.seed.seed_file);
  fs.writeFileSync(seedPath, `${fs.readFileSync(seedPath, 'utf8')}\n`);
  saveVersion(dir, 'Seconda versione');
  const graded = gradeRun({ caseData, dir, report: PLAIN_REPORT, baseline });
  assert.equal(graded.checks.C4, false);
});

test('fails when the final message names a file', () => {
  const { dir, caseData, baseline } = setup();
  completeCorrectly(dir, caseData);
  const graded = gradeRun({ caseData, dir, report: 'Ho aggiornato campaign.yaml e il gioco.', baseline });
  assert.equal(graded.checks.C5, false);
  assert.ok(graded.technicalFound.includes('campaign.yaml'));
});
