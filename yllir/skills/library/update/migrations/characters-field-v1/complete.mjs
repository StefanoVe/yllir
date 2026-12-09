// The guided part is finished when no scene carries the `characters` field any more.
import { scanCharacters } from '../../scripts/lib/characters-field.mjs';

export function complete(root) {
  const scan = scanCharacters(root);
  if (scan.status === 'failed') return { status: 'failed', errors: scan.errors };
  if (scan.scenes.length > 0) {
    return { status: 'pending', errors: scan.scenes.map((scene) => ({ code: 'characters-pending', message: `${scene.file} still lists its characters`, file: scene.file })) };
  }
  return { status: 'complete', errors: [] };
}
