import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { alignScriptPath, alignVerdict, runAlignCheck } from './align-check.js';

const roots: string[] = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

/** A framework folder whose update script prints the JSON in answer.json, and fails when not called with --dry-run. */
function fakeFramework(): { framework: string; campaign: string; answer(result: unknown, code?: number): void } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yllir-align-check-'));
  roots.push(root);
  const framework = path.join(root, 'yllir');
  const campaign = path.join(root, 'campaign');
  fs.mkdirSync(path.dirname(alignScriptPath(framework)), { recursive: true });
  fs.mkdirSync(campaign, { recursive: true });
  const answerFile = path.join(root, 'answer.json');
  fs.writeFileSync(
    alignScriptPath(framework),
    [
      "import fs from 'node:fs';",
      `const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(answerFile)}, 'utf8'));`,
      "const dry = process.argv[3] === '--dry-run';",
      "const result = dry ? cfg.result : { status: 'failed', errors: [{ code: 'bad-args', message: 'not a dry run' }] };",
      "process.stdout.write(JSON.stringify(result, null, 2) + '\\n');",
      "process.stdout.write(`exit: ${result.status === 'failed' ? 1 : 0}\\n`);",
    ].join('\n'),
  );
  return {
    framework,
    campaign,
    answer(result, code = 0) {
      fs.writeFileSync(answerFile, JSON.stringify({ result, code }));
    },
  };
}

describe('alignVerdict', () => {
  it('needs the alignment when the campaign would be updated, or an earlier update was interrupted', () => {
    assert.equal(alignVerdict({ status: 'would-update', from: '0.1.0', to: '0.2.0', errors: [], pending_migrations: [] }), 'needed');
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'interrupted-update' }] }), 'needed');
  });

  it('does not need it for a would-update with equal versions, only hand-edited files and no migration', () => {
    const result = {
      status: 'would-update',
      from: '0.2.0',
      to: '0.2.0',
      restored_by_hand: ['CLAUDE.md'],
      migrations: { x: 'not-needed' },
      pending_migrations: [],
    };
    assert.equal(alignVerdict(result), 'none');
  });

  it('does not need it for equal versions when a migration is needed by content only (drift)', () => {
    const result = {
      status: 'would-update',
      from: '0.2.0',
      to: '0.2.0',
      restored_by_hand: [],
      migrations: { x: 'complete' },
      pending_migrations: [],
      saved_pending: [],
    };
    assert.equal(alignVerdict(result), 'none');
  });

  it('needs it for equal versions when a migration is saved as pending', () => {
    const result = {
      status: 'would-update',
      from: '0.2.0',
      to: '0.2.0',
      restored_by_hand: [],
      migrations: { x: 'pending' },
      pending_migrations: ['x'],
      saved_pending: ['x'],
    };
    assert.equal(alignVerdict(result), 'needed');
  });

  it('needs it for a would-update whose versions differ, or whose version is unknown', () => {
    assert.equal(alignVerdict({ status: 'would-update', from: '0.1.0', to: '0.2.0', migrations: { x: 'not-needed' }, pending_migrations: [], saved_pending: [] }), 'needed');
    assert.equal(alignVerdict({ status: 'would-update', from: null, to: '0.2.0', pending_migrations: [], saved_pending: [] }), 'needed');
  });

  it('does not need it for equal versions when the dry run pends a migration but nothing is saved as pending', () => {
    const result = {
      status: 'up-to-date',
      from: '0.2.0',
      to: '0.2.0',
      errors: [],
      pending_migrations: ['item-descriptions-v1'],
      saved_pending: [],
    };
    assert.equal(alignVerdict(result), 'none');
    assert.equal(alignVerdict({ ...result, status: 'would-update' }), 'none');
  });

  it('needs the alignment when a migration saved as pending is still open, even when up to date', () => {
    assert.equal(alignVerdict({ status: 'up-to-date', errors: [], pending_migrations: ['statistics-tables-v1'], saved_pending: ['statistics-tables-v1'] }), 'needed');
  });

  it('does not need it when up to date with nothing pending, or when another failure happened', () => {
    assert.equal(alignVerdict({ status: 'up-to-date', errors: [], pending_migrations: [] }), 'none');
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'no-repo' }], pending_migrations: [] }), 'none');
    assert.equal(alignVerdict({ status: 'up-to-date' }), 'none');
  });

  it('throws when the result is not an object', () => {
    assert.throws(() => alignVerdict(null), /no object/);
  });

  it('says the framework is older than the campaign when the dry run fails with campaign-newer', () => {
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'campaign-newer' }] }), 'older-framework');
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'campaign-newer' }, { code: 'interrupted-update' }] }), 'older-framework');
  });

  it('keeps the other failures as they were', () => {
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'interrupted-update' }] }), 'needed');
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'no-repo' }], pending_migrations: [] }), 'none');
    assert.equal(alignVerdict({ status: 'failed', errors: [{ code: 'some-future-code' }] }), 'none');
  });
});

describe('runAlignCheck', () => {
  it('runs the dry run of the framework script and reads its result', async () => {
    const fake = fakeFramework();
    fake.answer({ status: 'would-update', errors: [], pending_migrations: [] });
    assert.equal(await runAlignCheck(fake.campaign, fake.framework), 'needed');
    fake.answer({ status: 'up-to-date', errors: [], pending_migrations: [] });
    assert.equal(await runAlignCheck(fake.campaign, fake.framework), 'none');
  });

  it('resolves older-framework when the campaign is newer than the framework', async () => {
    const fake = fakeFramework();
    fake.answer({ status: 'failed', errors: [{ code: 'campaign-newer', message: 'newer' }] });
    assert.equal(await runAlignCheck(fake.campaign, fake.framework), 'older-framework');
  });

  it('rejects when the script prints no result', async () => {
    const fake = fakeFramework();
    fs.writeFileSync(alignScriptPath(fake.framework), 'process.exit(2);\n');
    await assert.rejects(runAlignCheck(fake.campaign, fake.framework), /printed no result/);
  });
});
