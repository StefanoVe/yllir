// Loader and validator of the miniature print profile (FDM). The profile is
// read only from defaults.yaml next to the skill's SKILL.md, never from
// campaign.yaml. Unknown keys are errors at every level.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseYamlLite } from '../../../../../scripts/lib/yaml-lite.mjs';

const DEFAULT_FILE = fileURLToPath(new URL('../../defaults.yaml', import.meta.url));

const SHAPE = {
  printer: ['volume_mm', 'nozzle_mm', 'min_wall_mm', 'max_overhang_deg'],
  base_thickness_mm: null,
  size_mb: ['target', 'max'],
  fidelity: ['max_attempts'],
};

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isPositive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/** Errors for keys that the profile does not declare, at one level. */
function unknownKeyErrors(obj, allowed, prefix) {
  return Object.keys(obj)
    .filter((key) => !allowed.includes(key))
    .map((key) => `unknown key ${prefix}${key}`);
}

/** Errors for keys that the profile requires and does not have, at one level. */
function missingKeyErrors(obj, required, prefix) {
  return required
    .filter((key) => !(key in obj))
    .map((key) => `missing key ${prefix}${key}`);
}

/**
 * Validates a profile object (already parsed, numbers as numbers).
 * @param {object} obj
 * @returns {{ ok: true, profile: object } | { ok: false, errors: string[] }}
 */
export function validateProfile(obj) {
  if (!isObject(obj)) {
    return { ok: false, errors: ['profile must be a mapping'] };
  }
  const errors = [...unknownKeyErrors(obj, Object.keys(SHAPE), '')];
  errors.push(...missingKeyErrors(obj, Object.keys(SHAPE), ''));

  const { printer, base_thickness_mm: base, size_mb: size } = obj;

  if (printer !== undefined) {
    if (!isObject(printer)) {
      errors.push('printer must be a mapping');
    } else {
      errors.push(...unknownKeyErrors(printer, SHAPE.printer, 'printer.'));
      errors.push(...missingKeyErrors(printer, SHAPE.printer, 'printer.'));
      const { volume_mm: volume, nozzle_mm: nozzle, min_wall_mm: wall, max_overhang_deg: overhang } = printer;
      if (volume !== undefined && !(Array.isArray(volume) && volume.length === 3 && volume.every(isPositive))) {
        errors.push('printer.volume_mm must be a list of exactly 3 positive numbers');
      }
      if (nozzle !== undefined && !isPositive(nozzle)) {
        errors.push('printer.nozzle_mm must be a positive number');
      }
      if (wall !== undefined && !isPositive(wall)) {
        errors.push('printer.min_wall_mm must be a positive number');
      }
      if (overhang !== undefined && !(typeof overhang === 'number' && overhang > 0 && overhang < 90)) {
        errors.push('printer.max_overhang_deg must be a number greater than 0 and less than 90');
      }
    }
  }

  if (base !== undefined && !isPositive(base)) {
    errors.push('base_thickness_mm must be a positive number');
  }

  if (size !== undefined) {
    if (!isObject(size)) {
      errors.push('size_mb must be a mapping');
    } else {
      errors.push(...unknownKeyErrors(size, SHAPE.size_mb, 'size_mb.'));
      errors.push(...missingKeyErrors(size, SHAPE.size_mb, 'size_mb.'));
      const { target, max } = size;
      if (target !== undefined && !isPositive(target)) {
        errors.push('size_mb.target must be a positive number');
      }
      if (max !== undefined && !isPositive(max)) {
        errors.push('size_mb.max must be a positive number');
      }
      if (isPositive(target) && isPositive(max) && target > max) {
        errors.push('size_mb.target must not be greater than size_mb.max');
      }
    }
  }

  const { fidelity } = obj;
  if (fidelity !== undefined) {
    if (!isObject(fidelity)) {
      errors.push('fidelity must be a mapping');
    } else {
      errors.push(...unknownKeyErrors(fidelity, SHAPE.fidelity, 'fidelity.'));
      errors.push(...missingKeyErrors(fidelity, SHAPE.fidelity, 'fidelity.'));
      const { max_attempts: attempts } = fidelity;
      if (attempts !== undefined && !(Number.isInteger(attempts) && attempts > 0)) {
        errors.push('fidelity.max_attempts must be a positive integer');
      }
    }
  }

  return errors.length === 0 ? { ok: true, profile: obj } : { ok: false, errors };
}

/**
 * yaml-lite reads only integers as numbers; decimals such as 0.4 come back as
 * text. This turns plain decimal text into numbers, everywhere in the tree.
 */
function numberize(value) {
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  if (Array.isArray(value)) {
    return value.map(numberize);
  }
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, numberize(v)]));
  }
  return value;
}

/**
 * Loads and validates the print profile. Throws an Error listing every problem.
 * @param {string} [file] path to a profile file; defaults to the shipped defaults.yaml
 * @returns {object} the validated profile
 */
export function loadProfile(file = DEFAULT_FILE) {
  const { data, errors } = parseYamlLite(readFileSync(file, 'utf8'));
  if (errors.length > 0) {
    const problems = errors.map((e) => `line ${e.line}: ${e.message}`);
    throw new Error(`invalid print profile ${file}: ${problems.join('; ')}`);
  }
  const result = validateProfile(numberize(data));
  if (!result.ok) {
    throw new Error(`invalid print profile ${file}: ${result.errors.join('; ')}`);
  }
  return result.profile;
}
