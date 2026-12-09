import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateProfile, loadProfile } from './defaults.mjs';

function validProfile() {
  return {
    printer: {
      volume_mm: [220, 220, 250],
      nozzle_mm: 0.4,
      min_wall_mm: 0.8,
      max_overhang_deg: 45,
    },
    base_thickness_mm: 3,
    size_mb: { target: 20, max: 40 },
  };
}

function expectError(obj, fragment) {
  const result = validateProfile(obj);
  assert.equal(result.ok, false);
  assert.ok(
    result.errors.some((e) => e.includes(fragment)),
    `expected an error naming ${fragment}, got ${JSON.stringify(result.errors)}`,
  );
}

test('the shipped defaults.yaml loads and has the agreed values', () => {
  const profile = loadProfile();
  assert.deepEqual(profile, validProfile());
});

test('a valid profile object passes validation', () => {
  const result = validateProfile(validProfile());
  assert.equal(result.ok, true);
  assert.deepEqual(result.profile, validProfile());
});

test('rule: volume_mm with two numbers fails', () => {
  const obj = validProfile();
  obj.printer.volume_mm = [220, 220];
  expectError(obj, 'printer.volume_mm');
});

test('rule: a negative nozzle fails', () => {
  const obj = validProfile();
  obj.printer.nozzle_mm = -0.4;
  expectError(obj, 'printer.nozzle_mm');
});

test('rule: max_overhang_deg of 90 fails', () => {
  const obj = validProfile();
  obj.printer.max_overhang_deg = 90;
  expectError(obj, 'printer.max_overhang_deg');
});

test('rule: size_mb.target greater than size_mb.max fails', () => {
  const obj = validProfile();
  obj.size_mb = { target: 50, max: 40 };
  expectError(obj, 'size_mb');
});

test('rule: an unknown nested key (printer.speed) fails and is named', () => {
  const obj = validProfile();
  obj.printer.speed = 60;
  expectError(obj, 'printer.speed');
});

test('rule: an unknown top-level key (colour) fails and is named', () => {
  const obj = validProfile();
  obj.colour = 'red';
  expectError(obj, 'colour');
});

test('loadProfile throws with the errors when the file is invalid', () => {
  const dir = mkdtempSync(join(tmpdir(), 'miniatures-defaults-'));
  try {
    const file = join(dir, 'defaults.yaml');
    writeFileSync(
      file,
      'printer:\n  volume_mm: [220, 220]\n  nozzle_mm: 0.4\n  min_wall_mm: 0.8\n  max_overhang_deg: 45\nbase_thickness_mm: 3\nsize_mb:\n  target: 20\n  max: 40\n',
    );
    assert.throws(() => loadProfile(file), /printer\.volume_mm/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
