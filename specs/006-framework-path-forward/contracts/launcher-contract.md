# Contract: framework location record and campaign shortcut

## `yllir/scripts/launcher/framework-path.mjs`

```js
/** Leading MAJOR.MINOR.PATCH of a version string as [n, n, n], or null. Suffixes ignored. */
export function parseVersion(text): [number, number, number] | null

/** -1, 0 or 1; null when either side has no MAJOR.MINOR.PATCH. */
export function compareFrameworkVersions(a, b): -1 | 0 | 1 | null

/** Facts about one installation root. Never throws. */
export function describeInstallation(root, { platform = process.platform } = {}):
  { root: string, exists: boolean, usable: boolean, version: string | null, discarded: boolean }

/** True when `own` must replace `recorded` (table in data-model.md). `recorded` null = no record. */
export function shouldReplace(recorded, own): boolean

/**
 * Writes the framework root into <home>/.yllir/framework-path when shouldReplace says so
 * (temp file + rename, only when the content differs). Never throws.
 * Returns true when the record names this root afterwards, false otherwise (kept or failure).
 */
export function writeFrameworkPath(frameworkRoot, home = os.homedir()): boolean
```

- `session-start.mjs` keeps calling `writeFrameworkPath(FRAMEWORK_ROOT, YLLIR_HOME_DIR || homedir)`; no output, never throws (FR-008).
- Tests (`framework-path.test.mjs`): every row of the replacement table, US1–US3 scenarios, suffix and `0.100.0 > 0.99.9` comparisons, record with CRLF / trailing spaces, unreadable record.

## Campaign shortcut (templates in `yllir/scripts/launcher/templates/`)

Behaviour shared by `unix-shortcut.sh` (macOS `.command`, Linux `.sh`, run by the `.desktop`) and `windows-shortcut.cmd`:

1. `RECORDED` = first line of `$HOME/.yllir/framework-path` (`%USERPROFILE%\.yllir\framework-path`), trimmed.
2. If `RECORDED` is non-empty, scan `dirname(RECORDED)/*` with the choice rule in data-model.md (usable = start file present: `start.sh` on Unix, `start.ps1` on Windows).
3. `FW` = chosen root, else `RECORDED` if usable, else `{{FRAMEWORK_DEFAULT}}` if usable, else print `{{NOT_FOUND}}`, wait for a key, exit 1 (as today).
4. Run the start script exactly as today (`sh "$FW/scripts/launcher/start.sh" "$HERE" --lang {{LANG}}`; PowerShell `start.ps1` on Windows).

- Keeps the first marker line `yllir-shortcut v1` (sh: second line after the shebang; cmd: first line) so `isOwnShortcut` is unchanged.
- POSIX `sh` only (no bash-isms); numeric compare through `awk`; works with paths containing spaces.
- Windows: the choice is one PowerShell `-NoProfile -Command` block whose single output line is read with `for /f`; the `.cmd` stays CRLF, UTF-8 without BOM.
- Tests: `write-shortcut.test.mjs` (rendered body, marker kept), a new test that runs the rendered `sh` shortcut against temp folders with a fake `start.sh` that prints its own root (US4 scenarios 1, 2, 3, 5; folders without version; damaged newest; all discarded), and `windows-scripts.test.mjs` for the rendered `.cmd` text (run under PowerShell only when available).

## Migration `yllir/skills/library/update/migrations/shortcut-v2/`

- `migration.yaml` as in data-model.md; registered after `shortcut-v1`.
- `deterministic.mjs#apply(root, { dryRun })`: same shape as `shortcut-v1`. Dry run lists the shortcut file when its body would change (marked and different); real run calls `installShortcut` and lists refreshed files. Never writes a file without the marker.
- Tests: campaign with an old v1 shortcut → refreshed; campaign with a non-Yllir file under that name → untouched; dry run writes nothing; registry order.
