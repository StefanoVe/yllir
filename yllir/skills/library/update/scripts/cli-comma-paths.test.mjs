import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { stripExitLine } from '../../../../scripts/lib/cli-exit.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const ITEM_CLI = path.join(here, 'item-descriptions.mjs');

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function campaign() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-comma-paths-')); roots.push(root);
  fs.mkdirSync(path.join(root, 'Items'));
  fs.writeFileSync(path.join(root, 'Items', 'Name, subtitle.md'), '---\nid: name\ntemplate: item\n---\n\n# Name, subtitle\n');
  return root;
}

function run(root, args) {
  const run = spawnSync(process.execPath, [ITEM_CLI, root, ...args], { encoding: 'utf8' });
  const exit = Number(/exit: (\d+)\n$/.exec(run.stdout)?.[1] ?? -1);
  return { exit, json: JSON.parse(stripExitLine(run.stdout)), stderr: run.stderr };
}

describe('list arguments with commas in file names', () => {
  test('--verify keeps a sheet whose name contains a comma as one path', () => {
    const root = campaign();
    const { json } = run(root, ['--verify', 'Items/Name, subtitle.md']);
    const files = json.errors.map((e) => e.file);
    assert.deepEqual(files, ['Items/Name, subtitle.md']);
    assert.ok(!json.errors.some((e) => e.file === 'subtitle.md' || e.file === 'Items/Name'));
  });

  test('--verify still splits a comma-separated list of paths', () => {
    const root = campaign();
    const { json } = run(root, ['--verify', 'a.md,b.md']);
    assert.deepEqual(json.errors.map((e) => e.file), ['a.md', 'b.md']);
  });

  test('--verify accepts several list arguments, each one expanded', () => {
    const root = campaign();
    const { json } = run(root, ['--verify', 'a.md', 'Items/Name, subtitle.md']);
    assert.deepEqual(json.errors.map((e) => e.file), ['a.md', 'Items/Name, subtitle.md']);
  });

  test('--complete - still means an empty list', () => {
    const root = campaign();
    const { exit, json } = run(root, ['--complete', '-']);
    assert.equal(exit, 0);
    assert.notEqual(json.status, undefined);
    assert.ok(!(json.errors ?? []).some((e) => e.file === '-'));
  });
});
