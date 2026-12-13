import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./mac-window.js', import.meta.url));

test('mac-window.js compiles as JavaScript for Automation without opening a window', { skip: process.platform !== 'darwin' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-mac-window-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const res = spawnSync('/usr/bin/osacompile', ['-l', 'JavaScript', '-o', path.join(dir, 'x.scpt'), SCRIPT], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
});

test('mac-window.js handles the WebKit delegate callbacks the launcher relies on', () => {
  const text = fs.readFileSync(SCRIPT, 'utf8');
  for (const name of [
    'createWebViewWithConfiguration',
    'runOpenPanelWithParameters',
    'decidePolicyForNavigationResponse',
    'applicationShouldTerminateAfterLastWindowClosed',
  ]) {
    assert.ok(text.includes(name), `missing ${name}`);
  }
});
