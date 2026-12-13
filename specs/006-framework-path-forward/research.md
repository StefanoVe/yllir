# Research: The master screen shortcut always opens the newest installed assistant

Findings from the code at 0.121.1 (master screen 0.33.1) and from the author's machine.

## R1. Where an installation declares its version

- **Decision**: `<root>/.claude-plugin/plugin.json`, field `version`. An installation is "usable" when it holds `scripts/launcher/start.sh` (Unix) or `scripts/launcher/start.ps1` (Windows) and that file is readable.
- **Rationale**: `plugin.json` is already the single home of the framework version (CLAUDE.md), and `launch.mjs` already reads it (`installed` version). The shortcuts already test for the start file.
- **Alternatives**: the plugin system's registry `~/.claude/plugins/installed_plugins.json` (exact active `installPath`). Rejected: internal Claude Code format, absent for Codex and development copies; it may be used later as a hint, never required.

## R2. How installations sit on disk, and the "discarded" mark

- **Decision**: siblings = the direct subfolders of the parent of the recorded root. A subfolder holding a file `.orphaned_at` is "marked as discarded".
- **Evidence** (author's machine): `~/.claude/plugins/cache/yllir/yllir/` holds `0.107.0 … 0.119.3, 0.121.1`; every one except the active `0.121.1` holds `.orphaned_at`, written at the moment of the update (0.119.3 got it at 02:37, when 0.121.1 was installed). `installed_plugins.json` names `0.121.1` as active.
- **Consequence**: during the reported bug the old version (0.119.3) was already marked, so both "newest" and "not discarded" pick 0.121.1. A deliberate downgrade marks the newer folder, so "skip discarded" opens the version in use (spec FR-011, clarification Q3).
- **Development copy**: the parent of `yllir/` in the development repo holds `docs/`, `master-screen/`, `testbench/`…: none has `plugin.json` + start file, so they are ignored and the recorded copy is used.

## R3. Version comparison

- **Decision**: one helper in the launcher that takes the leading `MAJOR.MINOR.PATCH` digits (`/^(\d+)\.(\d+)\.(\d+)/`), drops any suffix, compares numerically part by part; returns null when there are no such digits.
- **Rationale**: FR-006 asks suffixes to be ignored; `update-check.mjs#compareVersions` returns null on any suffix and `master-screen-package.mjs#compareSemver` does not validate. A small local helper keeps `framework-path.mjs` free of the update-check module.
- **Shell side**: the shortcut cannot run Node before it knows which installation to use, so the same rule is written in `sh` (with `awk` for the numeric compare, available on macOS and Linux) and in PowerShell (`[int]` parts) for Windows.

## R4. Session start (FR-001..FR-008)

- **Today**: `session-start.mjs` → `writeFrameworkPath(FRAMEWORK_ROOT, home)` replaces the record whenever the content differs; temp file + rename; never throws.
- **Decision**: `writeFrameworkPath` reads the recorded root first and decides with a pure function `shouldReplace(recorded, own)` over `{ exists, usable, version, discarded }`:
  - recorded unusable / missing / version unknown → replace (FR-003);
  - recorded discarded and own not discarded → replace (FR-003);
  - own version unknown and recorded usable → keep (FR-005);
  - own ≥ recorded → replace (FR-004, equal = last one wins, US3);
  - otherwise keep (FR-002).
- **Concurrency**: kept as is (temp + rename gives complete content, FR-007); order is corrected at the next start of the newer version (spec edge case). No lock.
- **Cost**: two small file reads; no directory scan at session start (SC-004).

## R5. Shortcut choice (FR-011, FR-012, FR-014)

- **Today**: `unix-shortcut.sh` and `windows-shortcut.cmd` read the record's first line; if the start file is missing they use `{{FRAMEWORK_DEFAULT}}`; the Linux `.desktop` runs the `.sh`.
- **Decision**: after reading the record, the shortcut scans the record's parent once:
  1. candidates = recorded root + its siblings that are usable (R1) with a readable version;
  2. prefer candidates not marked discarded; if none is unmarked, use all candidates (marks ignored);
  3. pick the highest version; ties keep the recorded root;
  4. no candidate → recorded root if usable → `{{FRAMEWORK_DEFAULT}}` → the existing "not found" message.
- **Windows**: the `.cmd` asks PowerShell (already required by `start.ps1`) for the chosen root through one `-Command` block and `for /f`, then runs `start.ps1` as today. The PowerShell text uses no characters that need `cmd` escaping beyond those the template already handles.
- **Cost**: one directory listing and one small read per sibling (≤ ~20 folders in practice), well under the browser start time (FR-014).
- **Marker**: the files keep the marker line `yllir-shortcut v1`, so `isOwnShortcut` keeps recognising old and new shortcuts; only the body changes.

## R6. Refreshing existing shortcuts (FR-013)

- **Today**: migration `shortcut-v1` (`needed: from_version_below 0.45.0`) calls `installShortcut`, which calls `writeShortcut`; `writeOne` rewrites a file only when it carries the marker and its content differs.
- **Decision**: new migration `shortcut-v2`, `after: [shortcut-v1]`, `introduced_in` and `needed.from_version_below` = the framework version that ships this fix, deterministic only, reusing `installShortcut` (refreshes marked files, never touches other files, writes the current framework root as `{{FRAMEWORK_DEFAULT}}`). Reversible as `shortcut-v1`: the shortcut files are git-ignored and hold no campaign content; the restore point covers `.gitignore`.
- **Alternative**: refresh at session start. Rejected: the session check must not write (`GIT_OPTIONAL_LOCKS`), and the author chose the migration.

## R7. Older framework on a newer campaign (FR-015..FR-017)

- **Today**: the screen's `runAlignCheck` runs the framework's `update-campaign.mjs --dry-run`; `alignNeeded` returns true for `would-update` when `from !== to`. `update-campaign` has no downgrade guard: an older framework on a campaign stamped with a newer `framework_version` reports `would-update`, and a real run would "align" (downgrade) the campaign. That is the window that cannot be closed (Close appears only when `done`/`failed`).
- **Decision**, two layers:
  1. `update-campaign` (framework) refuses when the campaign's `framework_version` is newer than the installed one (R3 compare): status `failed`, error code `campaign-newer`, nothing written, in dry run and real run. This protects the assistant's own alignment too.
  2. The master screen server maps that result to a new `AlignState` `'older-framework'` (`alignNeeded` → a three-way result), never offers `start` in that state (409), and the client shows a closable plain message in the campaign language (it, en): the screen was opened with an older version of the assistant; close it and open the screen again from the Yllir icon.
- **Limit**: frameworks ≤ 0.121.1 and screens ≤ 0.33.1 keep the old behaviour; Stories 1 and 4 keep them from being launched. Recorded on the issue.
- **Unknown versions**: if either version cannot be read, behaviour stays as today (FR-017).

## R8. Already handled (no work)

- A running screen of another version is stopped by the launcher (`launch.mjs`: `installed !== running` → `stopLiveServer`), so with the right installation chosen, an old live server is replaced.

## R9. Versions and release

- Framework: minor bump (new behaviour, new migration) with `yllir/news/<version>.md`.
- Master screen: minor bump of `master-screen/VERSION`, same version and release URL in `yllir/master-screen.json`, framework patch rule satisfied by the minor bump in the same commit.
- Read `plugin.json` from HEAD at commit time (parallel sessions commit too).
