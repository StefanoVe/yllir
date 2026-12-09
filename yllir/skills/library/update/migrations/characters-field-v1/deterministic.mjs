// characters-field-v1: removes the `characters` field from the scenes whose ids are all linked in
// the body (their characters are derived from the links). The scenes with an unlinked id stay
// pending for the guided part, which asks the master. The scan reads the files each time: no saved state.
import { applyCharactersField, scanCharacters } from '../../scripts/lib/characters-field.mjs';

/** True when some scene still has the field, or the scenes cannot be read. */
export function detect(root) {
  const scan = scanCharacters(root);
  return scan.status !== 'complete';
}

/** Removes the field from the linked scenes (not in a dry run). Pending while a scene keeps it. */
export function apply(root, { dryRun = false } = {}) {
  const result = applyCharactersField(root, { dryRun });
  return {
    status: result.status,
    changed: result.changed,
    errors: result.errors.map((error) => ({ code: error.code ?? 'characters-field-failed', message: error.message ?? 'characters field scan failed', file: error.file })),
  };
}
