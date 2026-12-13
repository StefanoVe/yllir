import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../../migrations/shortcut-v2/deterministic.mjs';
import { loadRegistry } from './registry.mjs';
import { parseYamlLite } from '../../../../../scripts/lib/yaml-lite.mjs';
import { shortcutFileName } from '../../../new-campaign/scripts/lib/shortcut.mjs';

const tempDirs = [];
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

const SUPPORTED = ['darwin', 'linux', 'win32'].includes(process.platform);
const MARKER = 'yllir-shortcut v1';
const OLD_BODY = process.platform === 'win32' ? '@rem yllir-shortcut v1\r\necho old\r\n' : '#!/bin/sh\n# yllir-shortcut v1\necho old\n';

function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-shortcut-v2-'));
  tempDirs.push(dir);
  return dir;
}

/** A campaign in English with the main shortcut written by an earlier framework (old body). */
function campaignWithOldShortcut() {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'campaign.yaml'), 'schema: 1\ncampaign:\n  name: "Prova"\nlanguage:\n  main: en\n');
  fs.writeFileSync(path.join(root, shortcutFileName('en')), OLD_BODY);
  return root;
}

test('the registry runs shortcut-v2 after shortcut-v1 and the manifest has the agreed fields', () => {
  const registry = loadRegistry();
  assert.deepEqual(registry.errors, []);
  const ids = registry.migrations.map((m) => m.id);
  assert.ok(ids.indexOf('shortcut-v2') > ids.indexOf('shortcut-v1'), 'shortcut-v2 runs after shortcut-v1');
  const migration = registry.migrations.find((m) => m.id === 'shortcut-v2');
  assert.deepEqual(migration.after, ['metadata-comment-v1', 'shortcut-v1']);
  assert.deepEqual(migration.needed, { from_version_below: '0.122.0' });
  assert.equal(migration.introduced_in, '0.122.0');
  assert.equal(migration.guided, null);
  assert.equal(migration.complete, null);
});

test('migration.yaml parses to the id, the order and the needed rule', () => {
  const text = fs.readFileSync(path.join(import.meta.dirname, '../../migrations/shortcut-v2/migration.yaml'), 'utf8');
  const parsed = parseYamlLite(text);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.data.id, 'shortcut-v2');
  assert.ok(parsed.data.after.includes('shortcut-v1'));
  assert.equal(parsed.data.needed.from_version_below, '0.122.0');
});

test('a dry run lists the old Yllir shortcut and leaves it unchanged', { skip: !SUPPORTED }, () => {
  const root = campaignWithOldShortcut();
  const file = path.join(root, shortcutFileName('en'));

  const result = apply(root, { dryRun: true });

  assert.equal(result.status, 'complete');
  assert.ok(result.changed.includes(shortcutFileName('en')));
  assert.equal(fs.readFileSync(file, 'utf8'), OLD_BODY);
});

test('a real run rewrites the old Yllir shortcut with the current template and lists it', { skip: !SUPPORTED }, () => {
  const root = campaignWithOldShortcut();
  const file = path.join(root, shortcutFileName('en'));

  const result = apply(root);

  assert.equal(result.status, 'complete');
  assert.deepEqual(result.errors, []);
  assert.equal(result.skipped, undefined);
  assert.ok(result.changed.includes(shortcutFileName('en')));
  const body = fs.readFileSync(file, 'utf8');
  assert.notEqual(body, OLD_BODY);
  assert.ok(body.includes(MARKER));
});

test('a file with the shortcut name and no marker is left byte-identical and not listed', { skip: !SUPPORTED }, () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'campaign.yaml'), 'schema: 1\ncampaign:\n  name: "Prova"\nlanguage:\n  main: en\n');
  const file = path.join(root, shortcutFileName('en'));
  fs.writeFileSync(file, 'my own notes\n');

  assert.deepEqual(apply(root, { dryRun: true }).changed.filter((name) => name === shortcutFileName('en')), []);
  const result = apply(root);

  assert.equal(result.status, 'complete');
  assert.equal(fs.readFileSync(file, 'utf8'), 'my own notes\n');
  assert.equal(result.changed.includes(shortcutFileName('en')), false);
});

test('a second real run lists nothing for the shortcut', { skip: !SUPPORTED }, () => {
  const root = campaignWithOldShortcut();

  apply(root);
  const second = apply(root);

  assert.equal(second.changed.includes(shortcutFileName('en')), false);
  assert.deepEqual(apply(root, { dryRun: true }).changed.filter((name) => name === shortcutFileName('en')), []);
});
