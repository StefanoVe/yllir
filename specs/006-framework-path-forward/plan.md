# Implementation Plan: The master screen shortcut always opens the newest installed assistant

**Branch**: `main` | **Date**: 2026-12-13 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/006-framework-path-forward/spec.md` (issue StefanoVe/yllir#155)

## Summary

Each session start rewrites `~/.yllir/framework-path` with its own root, so an old session flips the campaign shortcut back to an old framework. That framework's alignment check sees a campaign stamped with a newer version, reports `would-update`, and the screen opens an alignment window that only closes when done. Nothing stops it from downgrading the campaign.

Approach, in three layers:

1. **Session start.** `writeFrameworkPath` replaces the record only when the recorded installation is unusable or discarded, or when it is not newer than its own.
2. **Shortcut.** The campaign shortcut (sh and cmd) picks the newest usable installation next to the recorded one and skips folders marked `.orphaned_at`. A new deterministic migration, `shortcut-v2`, refreshes existing shortcuts.
3. **Guard.** `update-campaign` refuses (`campaign-newer`) when the campaign is newer than the framework. The master screen maps that refusal to a new `older-framework` state, which shows a plain message the master can close.

Details are in [research.md](research.md).

## Technical Context

**Language/Version**: Node.js ESM (`.mjs`) on Node 24 for the framework scripts; POSIX `sh` + `awk` and Windows `cmd` + PowerShell for the shortcut templates; TypeScript for the master screen (Express server, Angular standalone client, shared types)

**Primary Dependencies**: none new

**Storage**: unchanged files: `~/.yllir/framework-path`, `.campaign/version.yaml`, `.campaign/state/update.yaml`, plugin `plugin.json`, `.orphaned_at` markers (read only)

**Testing**: `node --test` via `find … | xargs node --test` for framework scripts; shell shortcut exercised in temp folders; master screen server and client tests

**Target Platform**: macOS, Linux, Windows desktops (Claude Code plugin cache layout; development copies)

**Project Type**: framework scripts + shortcut templates + migration + local web app (master screen)

**Performance Goals**: session start adds two small file reads (SC-004); the shortcut adds one directory listing (FR-014)

**Constraints**: the record format is unchanged (FR-009), and the shortcut marker line is kept. Session start stays silent and never throws. Migrations touch only Yllir-marked files and stay reversible. Messages are plain, in the campaign language (it, en). Old frameworks (≤0.121.1) and old screens (≤0.33.1) cannot be changed.

**Scale/Scope**: 2 launcher modules + 3 templates, 1 new migration, 1 update-campaign guard, 3 master screen server files + shared type, 1 client component + 2 i18n parts, API.md, news file

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template, so it sets no gates. The repo rules in `CLAUDE.md` apply, and the plan passes them:

- **Single source of truth.** The version comes from `plugin.json`, and the record format is unchanged.
- **Deterministic scripts do the mechanics.** The choice and the guard are both scripts.
- **Skill scripts live with their skill.** The migration sits in the update skill's folder, and the launcher code stays in `scripts/launcher`.
- **Migrations are reversible.** `shortcut-v2` touches only Yllir-marked shortcut files.
- **Versioning.** The master screen version is bumped with its pin in `yllir/master-screen.json`, the framework gets a minor bump, and the news file ships in the same commit.
- **Executors and UI.** Executors are Haiku sub-agents, and UI briefs load `frontend-design` and `dashboard-design:dashboard-design`.

Re-checked after design: no violation.

## Project Structure

### Documentation (this feature)

```text
specs/006-framework-path-forward/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── launcher-contract.md
│   └── alignment-contract.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
yllir/scripts/launcher/framework-path.mjs (+ test)        # parseVersion, compare, describeInstallation, shouldReplace; guarded write
yllir/scripts/session-start.mjs (+ test)                  # unchanged call; test: old session keeps newer record
yllir/scripts/launcher/templates/unix-shortcut.sh         # newest-sibling choice (sh + awk), skip .orphaned_at
yllir/scripts/launcher/templates/windows-shortcut.cmd     # same choice via one PowerShell block + for /f
yllir/scripts/launcher/write-shortcut.test.mjs            # rendered body, marker kept
yllir/scripts/launcher/shortcut-choice.test.mjs (new)     # runs rendered sh shortcut against fake installations
yllir/scripts/launcher/windows-scripts.test.mjs           # rendered .cmd checks
yllir/skills/library/update/migrations/shortcut-v2/       # migration.yaml, deterministic.mjs (+ test)
yllir/skills/library/update/scripts/lib/update-campaign.mjs (+ test)  # campaign-newer refusal
master-screen/shared/src/types.ts                         # AlignState += 'older-framework'
master-screen/server/src/update/align-check.ts (+ test)   # alignVerdict
master-screen/server/src/update/align.ts (+ test)         # status/start for older-framework
master-screen/client/src/app/update-align/*               # closable message state (+ spec)
master-screen/client/src/app/i18n/parts/update.{en,it}.ts # message texts
master-screen/API.md                                      # new state value
master-screen/VERSION, yllir/master-screen.json           # screen minor bump + pin
yllir/.claude-plugin/plugin.json, yllir/news/<version>.md # framework minor bump + news
```

**Structure Decision**: the existing framework and master screen layout, with no new top-level folder. The work splits into three independent groups that can run in parallel, because no two of them write the same file:

- **A.** Record and shortcut: `framework-path.mjs`, the templates and their tests.
- **B.** Migration and update guard: `shortcut-v2` and `update-campaign`.
- **C.** Master screen: shared type, server, client, i18n and API.md.

The version bumps, pin and news file come last, in one commit.

## Complexity Tracking

No violations.
