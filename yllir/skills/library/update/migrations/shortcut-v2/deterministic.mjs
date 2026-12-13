// shortcut-v2: refreshes the master screen shortcut that Yllir already wrote into a
// campaign folder, so it uses the current template and picks the newest installed
// framework. Only files that carry the Yllir marker are refreshed; a file that the
// master wrote under the same name is left alone (needed: from_version_below 0.122.0
// in migration.yaml). Deterministic. Reversible: the update's restore point undoes the
// .gitignore change, and the shortcut is ignored by git, so it holds no campaign content.
import fs from 'node:fs';
import path from 'node:path';
import { parseYamlLite } from '../../../../../scripts/lib/yaml-lite.mjs';
import {
  installShortcut,
  missingShortcutIgnoreRules,
  shortcutFileName,
  shortcutSupported,
  shortcutWouldChange,
} from '../../../new-campaign/scripts/lib/shortcut.mjs';

/** The campaign language from campaign.yaml, or English when it cannot be read. */
function campaignLanguage(root) {
  try {
    const parsed = parseYamlLite(fs.readFileSync(path.join(root, 'campaign.yaml'), 'utf8'));
    return parsed.data?.language?.main ?? 'en';
  } catch {
    return 'en';
  }
}

/** A dry run lists what would change; a real run rewrites the shortcut and the ignore rules. */
export function apply(root, { dryRun = false } = {}) {
  const language = campaignLanguage(root);
  if (dryRun) {
    const changed = [];
    if (shortcutSupported() && shortcutWouldChange(root, { language })) changed.push(shortcutFileName(language));
    if (missingShortcutIgnoreRules(root).length > 0) changed.push('.gitignore');
    return { status: 'complete', changed, errors: [] };
  }
  try {
    const result = installShortcut(root, { language });
    const changed = [];
    if (result.ignoreChanged) changed.push('.gitignore');
    if (result.created) changed.push(path.basename(result.path));
    return { status: 'complete', changed, errors: [] };
  } catch (err) {
    // The update goes on with the shortcut as it was; the failure is listed in the update's details.
    return {
      status: 'complete',
      changed: [],
      errors: [],
      skipped: [{ path: shortcutFileName(language) ?? 'shortcut', reason: 'shortcut-failed', message: err.message }],
    };
  }
}
