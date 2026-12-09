// Probe: in strict mode, after a sub-agent launch, the plugin's templates file can still be read
// thanks to the project settings rule Read(//**/yllir/**). The paid test runs one real claude
// session with the strict settings and checks that the main agent reads the file after the
// sub-agent returns, with no permission denial.
// Run with: node --test testbench/runners/lib/strict-read-probe.test.mjs
// Paid run (about 0.02 USD): YLLIR_PAID_PROBES=1 node --test testbench/runners/lib/strict-read-probe.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const REPO = path.resolve(import.meta.dirname, '../../..');
const STRICT_SETTINGS = path.join(import.meta.dirname, 'strict-settings.json');
const TEMPLATE = path.join(REPO, 'yllir', 'templates', 'content-format.md');
const PAID = process.env.YLLIR_PAID_PROBES === '1';

test('strict-settings.json allows reading the plugin folder', () => {
  const allow = JSON.parse(fs.readFileSync(STRICT_SETTINGS, 'utf8')).permissions.allow;
  assert.ok(allow.includes('Read(//**/yllir/**)'), 'Read(//**/yllir/**) missing from permissions.allow');
});

test(
  'after a sub-agent launch in strict mode the templates file is still readable',
  { skip: PAID ? false : 'set YLLIR_PAID_PROBES=1 to run paid probes' },
  () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-strict-read-'));
    try {
      const prompt =
        'First launch a sub-agent with the Agent tool whose task is to reply \'ok\'. ' +
        `Then, yourself, use the Read tool on ${TEMPLATE} and reply with exactly READ-OK or READ-DENIED followed by the first 5 words of the file.`;
      const stdout = execFileSync(
        'claude',
        [
          '-p',
          prompt,
          '--model',
          'haiku',
          '--plugin-dir',
          path.join(REPO, 'yllir'),
          '--permission-mode',
          'manual',
          '--permission-prompts',
          'none',
          '--settings',
          STRICT_SETTINGS,
          '--output-format',
          'json',
        ],
        { cwd, encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      const data = JSON.parse(stdout);
      assert.equal(typeof data.result, 'string', 'no result text in JSON output');
      assert.ok(data.result.startsWith('READ-OK'), `result was: ${data.result}`);
      assert.ok(
        data.permission_denials === undefined || (Array.isArray(data.permission_denials) && data.permission_denials.length === 0),
        `permission denials: ${JSON.stringify(data.permission_denials)}`,
      );
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  },
);
