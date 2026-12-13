# Data Model: The master screen shortcut always opens the newest installed assistant

No new stored file. Existing files keep their format.

## Framework location record

- **Where**: `<home>/.yllir/framework-path` (home from `YLLIR_HOME_DIR` in tests).
- **Format**: unchanged. One line, the absolute root of one installation, then `\n`. Shortcuts read only the first line (FR-009).
- **Written by**: `writeFrameworkPath` at every session start, by temp file + rename (FR-007).
- **Replacement rule** (pure function, see research R4):

| Recorded root | Own installation | Result |
|---|---|---|
| missing, empty, unreadable, not usable, or version unknown | any | replace (FR-003) |
| discarded | not discarded | replace (FR-003) |
| usable, version known | version unknown | keep (FR-005) |
| usable, version V | version ≥ V | replace (FR-004; equal = last one wins) |
| usable, version V, not discarded | version < V | keep (FR-002) |
| usable, version V, discarded | discarded, version < V | keep |

## Installation (read only)

| Field | Source | Notes |
|---|---|---|
| root | folder path | absolute |
| usable | `scripts/launcher/start.sh` (Unix) or `start.ps1` (Windows) exists | same test the shortcuts make today |
| version | `.claude-plugin/plugin.json` → `version` | leading `MAJOR.MINOR.PATCH`, suffix ignored; null when absent or malformed |
| discarded | `.orphaned_at` file present in root | written by the plugin system on update or downgrade |

**Siblings**: direct subfolders of `dirname(recorded root)`, recorded root included. Folders that are not usable or have no version are ignored.

## Shortcut choice (per launch, nothing stored)

```text
candidates = usable siblings with a version
pool       = unmarked candidates, or all candidates if none is unmarked
chosen     = highest version in pool (tie → recorded root)
           → else recorded root if usable
           → else {{FRAMEWORK_DEFAULT}} if usable
           → else "not found" message (as today)
```

## Campaign version (read only)

- `.campaign/version.yaml` → `framework_version`: the framework version that last aligned the campaign.
- `.campaign/state/update.yaml` → `to_version` of an interrupted update.
- **Newer campaign**: either of these is newer than the installed framework (R3 compare). Unknown versions never count as newer (FR-017).

## Alignment state (master screen, shared types)

`AlignState` gains one value:

| State | Meaning | Start allowed | Client |
|---|---|---|---|
| `older-framework` (new) | the framework running the screen is older than the campaign | no (409) | closable plain message, no alignment conversation |
| `none`, `needed`, `running`, `waiting-answer`, `done`, `failed` | unchanged | unchanged | unchanged |

Transitions: `older-framework` is computed on each status read (same 30 s cache as `needed`/`none`); it never moves to `running`. Closing the message hides it for that page session only, like Close today.

## Migration `shortcut-v2`

| Field | Value |
|---|---|
| id | `shortcut-v2` |
| after | `[shortcut-v1]` |
| introduced_in | framework version of this release |
| needed | `from_version_below: <that version>` |
| deterministic | `deterministic.mjs` (refreshes marked shortcut files through `installShortcut`) |
| guided / complete | null |

Writes only files carrying the `yllir-shortcut v1` marker and the `.gitignore` rules (already present after v1). Status `complete` with `changed` listing refreshed files; a write error becomes `skipped` like v1.
