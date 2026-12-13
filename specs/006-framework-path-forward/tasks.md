---

description: "Tasks for the master screen shortcut always opening the newest installed assistant (issue #155)"
---

# Tasks: The master screen shortcut always opens the newest installed assistant

**Input**: `specs/006-framework-path-forward/` (plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md)

**Tests**: included. Spec FR-010 asks for automated tests of every scenario, and CLAUDE.md requires `node --test` and the master screen tests to pass before the commit. Each test task comes before the code it covers and must fail first.

**Format**: `- [ ] T### [P?] [US?] description with file path`. `[P]` means a different file and no dependency on an open task. Executors follow CLAUDE.md:

- Briefs go to Haiku sub-agents, and two parallel agents never write the same file.
- Every brief that writes UI loads the `frontend-design` and `dashboard-design:dashboard-design` skills.
- Commit references use `Refs #155`. Use `Fixes #155` only when the acceptance is met.

## Path Conventions

- Launcher: `yllir/scripts/launcher/` (templates in `templates/`)
- Update skill: `yllir/skills/library/update/` (migrations in `migrations/`, script lib in `scripts/lib/`)
- Master screen: `master-screen/server/src/`, `master-screen/shared/src/types.ts`, `master-screen/client/src/app/`

## Phase 1: Setup

- [X] T001 Confirm the baseline is green before any change. Run `find yllir/scripts/launcher yllir/skills/library/update -name '*.test.mjs' | xargs node --test`, `node --test yllir/scripts/session-start.test.mjs`, and the master screen server and client tests (`cd master-screen && npm test`). Record any failures that already exist in a comment on #155.

## Phase 2: Foundational (blocks US1–US5)

- [X] T002 Write failing tests in `yllir/scripts/launcher/framework-path.test.mjs` for the new exports `parseVersion` and `compareFrameworkVersions` (contracts/launcher-contract.md). Cover these cases:
  - `0.121.1 > 0.119.3`
  - `0.100.0 > 0.99.9`
  - `1.2.3-beta.1 == 1.2.3`
  - `1.2.3+build == 1.2.3`
  - `abc`, `1.2` and `''` give null
  - the comparison never treats versions as text

  Then add tests for `describeInstallation(root, { platform })`, which returns the data-model.md `Installation.root`, `Installation.usable`, `Installation.version` and `Installation.discarded`. Use temp folders built in the test:
  - no folder → `exists:false`
  - a folder without the start file → `usable:false`
  - missing or malformed `.claude-plugin/plugin.json` → `version:null`
  - an `.orphaned_at` file → `discarded:true`
  - `platform:'win32'` checks `scripts/launcher/start.ps1`, any other platform checks `start.sh`
- [X] T003 Implement `parseVersion`, `compareFrameworkVersions` and `describeInstallation` in `yllir/scripts/launcher/framework-path.mjs` so that T002 passes. None of them throws: errors give null or false. Do not change `writeFrameworkPath` yet.

**Checkpoint**: version and installation helpers tested. US1–US3, US4 and US5 can start.

## Phase 3: User Story 1: An old conversation cannot send the shortcut back (P1) 🎯 MVP

**Goal**: a session start never replaces a recorded installation that is newer, usable and not discarded.

**Independent test**: with the record set to a newer usable installation, start a session from an older one; the record is unchanged (quickstart §2 rows 1–2).

- [X] T004 [US1] Write failing tests in `yllir/scripts/launcher/framework-path.test.mjs` for `shouldReplace(recorded, own)` and the guarded `writeFrameworkPath(root, home)`. Use the data-model.md `Framework location record` replacement table, rows "usable V / own ≥ V → replace" and "usable V not discarded / own < V → keep". Cover:
  - US1 acceptance 1: recorded 0.121.1, own 0.119.3 → file unchanged, returns false
  - US1 acceptance 2: recorded 0.119.3, own 0.121.1 → replaced, returns true
  - a recorded line ending in CRLF or trailing spaces is read correctly
  - FR-005: own version unknown and recorded usable → keep
- [X] T005 [US1] Implement `shouldReplace` and make `writeFrameworkPath` read the first line of the record, call `describeInstallation` on both roots and write only when `shouldReplace` says so. Keep the temp file + rename write, the "only when the content differs" check and the never-throws contract. The file is `yllir/scripts/launcher/framework-path.mjs`, and T004 must pass.
- [X] T006 [US1] In `yllir/scripts/session-start.test.mjs`, add a test that builds two fake installations in a temp home (`YLLIR_HOME_DIR`), records the newer one, runs `session-start.mjs` from a copy laid out as the older one (or calls `writeFrameworkPath` the same way `session-start.mjs` does), and checks that the record still names the newer one and that stdout is unchanged (FR-008). `yllir/scripts/session-start.mjs` stays unchanged unless the test shows otherwise.

**Checkpoint**: the reported flip no longer happens for sessions that already have the fix.

## Phase 4: User Story 2: The record never stays stuck on something unusable (P1)

**Goal**: an unusable, missing, version-less or discarded record is always replaced.

**Independent test**: quickstart §2 rows 3–4.

- [X] T007 [US2] Add tests to `yllir/scripts/launcher/framework-path.test.mjs` for the data-model.md replacement table rows "missing, empty, unreadable, not usable, or version unknown → replace" and "discarded / own not discarded → replace". Cover US2 acceptance 1–3, plus "recorded discarded, own also discarded and older → keep". If any of them fails, fix `shouldReplace` in `yllir/scripts/launcher/framework-path.mjs`.

## Phase 5: User Story 3: Same version, different location (P3)

**Goal**: with equal versions, the last session to start wins.

**Independent test**: recorded A at X, own B at X → the record names B.

- [X] T008 [US3] Add the US3 acceptance 1 test to `yllir/scripts/launcher/framework-path.test.mjs`, and add a case where A and B differ only by suffix (`0.122.0` and `0.122.0-dev`) → B replaces A. Fix `shouldReplace` if either test fails.

## Phase 6: User Story 4: The shortcut itself opens the newest installation (P1)

**Goal**: the campaign shortcut starts the newest usable installation next to the recorded one, skips discarded folders, and falls back as today. Existing shortcuts are refreshed by migration `shortcut-v2`.

**Independent test**: quickstart §3 and §4.

### Shortcut templates

- [X] T009 [P] [US4] Write failing tests in a new file, `yllir/scripts/launcher/shortcut-choice.test.mjs`. Skip them on win32. Each test renders the macOS shortcut with `writeShortcut({ campaignRoot, frameworkRoot: <default>, language: 'en', platform: 'darwin' })` into a temp campaign. It builds fake installations under `<tmp>/cache/yllir/<version>/`, each holding `.claude-plugin/plugin.json` and a `scripts/launcher/start.sh` that only `echo`es its own folder and exits 0, writes `<tmp>/home/.yllir/framework-path`, and runs `sh "<shortcut>"` with `HOME=<tmp>/home`. Assert on the echoed folder. Cover these cases (the data-model.md `Shortcut choice` rule):
  - US4 acceptance 1: record 0.119.3, 0.121.9 next to it → 0.121.9
  - acceptance 2: a recorded development folder whose siblings are `docs/` and `testbench/` with no plugin.json → the recorded folder
  - acceptance 3: record missing → the default folder
  - acceptance 5: 0.121.9 marked `.orphaned_at`, 0.119.3 not → 0.119.3
  - every folder marked → the newest
  - the newest folder lacks `start.sh` → the next one
  - a sibling with malformed plugin.json is ignored
  - paths with spaces
  - `0.100.0` beats `0.99.9`
- [X] T010 [US4] Rewrite the choice part of `yllir/scripts/launcher/templates/unix-shortcut.sh` so that T009 passes:
  - Use POSIX `sh` only (no bash-isms) and `awk` for the numeric compare.
  - Read the version from each sibling's `.claude-plugin/plugin.json` with `sed`/`awk`. Do not add a JSON tool.
  - Keep `#!/bin/sh` as line 1 and `# yllir-shortcut v1` as line 2.
  - Keep the `{{FRAMEWORK_DEFAULT}}`, `{{NOT_FOUND}}` and `{{LANG}}` placeholders and the start/exit lines unchanged.
  - Follow the steps in contracts/launcher-contract.md "Campaign shortcut".
- [X] T011 [P] [US4] Rewrite the choice part of `yllir/scripts/launcher/templates/windows-shortcut.cmd`:
  - Read the record as today.
  - Choose the root with one `powershell -NoProfile -Command "…"` block whose single output line is captured by `for /f "usebackq delims=" %%F in (...)`. It applies the same rule as T010 and checks `start.ps1`.
  - Fall back to `{{FRAMEWORK_DEFAULT}}`, then to the not-found message, as today.
  - Keep `@rem yllir-shortcut v1` as line 1, CRLF endings and no BOM.
- [X] T012 [US4] Extend `yllir/scripts/launcher/windows-scripts.test.mjs` and `yllir/scripts/launcher/write-shortcut.test.mjs`:
  - The rendered `.cmd` and `.sh` keep the marker, so `isOwnShortcut` is true.
  - The `.cmd` has CRLF endings and contains the PowerShell choice block.
  - When `pwsh` or `powershell` is on PATH (otherwise skip), run the rendered `.cmd` choice block against the same fake folders as T009 and check acceptance 1 and 5.

### Migration

- [X] T013 [P] [US4] Write failing tests in `yllir/skills/library/update/scripts/lib/shortcut-v2.test.mjs` (same style as `shortcut-v1.test.mjs` next to it):
  - A temp campaign with `campaign.yaml` and an old v1 shortcut (a marked file with a different body) is refreshed, and `changed` lists it.
  - A file with the shortcut name but without the marker is untouched.
  - A dry run writes nothing and lists the file that would change.
  - A write error becomes `skipped` with reason `shortcut-failed`, as in shortcut-v1.
- [X] T014 [US4] Create `yllir/skills/library/update/migrations/shortcut-v2/migration.yaml` with the fields in data-model.md `Migration shortcut-v2`:
  - `id: shortcut-v2`
  - `after: [shortcut-v1]`
  - `introduced_in` and `needed.from_version_below` both set to the framework version of this release. Read `plugin.json` from HEAD at implementation time and use the next minor version.
  - `deterministic: deterministic.mjs`
  - `guided: null`, `complete: null`

  Then create `deterministic.mjs` with the same structure as `migrations/shortcut-v1/deterministic.mjs`:
  - The dry run reports the file when the rendered body would differ from a marked file, so it needs a pure "would change" check. Add it as an exported `shortcutWouldChange(root, language)` in `yllir/skills/library/new-campaign/scripts/lib/shortcut.mjs`, which uses `writeShortcut` logic without writing. If that needs a dry-run option in `yllir/scripts/launcher/write-shortcut.mjs`, add `{ dryRun }` there and test it in `write-shortcut.test.mjs`.
  - The real run calls `installShortcut`.

  Check whether `migrations/registry.yaml` or the runner needs the migration registered; follow how `atlas-site-v2` was added. T013 must pass.

**Checkpoint**: the shortcut chooses the newest installation, and old campaigns get it at alignment.

## Phase 7: User Story 5: An older screen says so and never traps the master (P2)

**Goal**: an older framework never aligns a newer campaign, and the screen shows a message the master can close.

**Independent test**: quickstart §5.

### Framework guard

- [X] T015 [P] [US5] Write failing tests in `yllir/skills/library/update/scripts/lib/update-campaign.test.mjs`. Cover:
  - A campaign whose `.campaign/version.yaml` `framework_version` is above the installed version (data-model.md `Campaign version`): `--dry-run` and a real run both return `status:'failed'` with `errors[0].code === 'campaign-newer'`, `from` = the campaign version and `to` = the installed version. Nothing is written: `git status` is clean and `.campaign/state/` is unchanged.
  - The same refusal when `.campaign/state/update.yaml` has `status: in_progress` with a newer `to_version`, and for `--resume`, `--postpone` and `--complete`.
  - Equal, older or unknown versions → the current behaviour, unchanged (FR-017).
- [X] T016 [US5] Implement the refusal at the very start of the flow in `yllir/skills/library/update/scripts/lib/update-campaign.mjs`, before any write and before the dry-run branch, for all entry points listed in T015:
  - Compare with `compareFrameworkVersions` imported from `yllir/scripts/launcher/framework-path.mjs`.
  - Unknown versions never count as newer.
  - Add a plain English message to the error.
  - Exit code 1 through the existing failure path in `yllir/skills/library/update/scripts/update-campaign.mjs`.

  T015 must pass.

### Master screen

- [X] T017 [P] [US5] In `master-screen/shared/src/types.ts`, add `'older-framework'` to `AlignState` (data-model.md `Alignment state`). Make every `switch` and record over `AlignState` in the server and client compile.
- [X] T018 [US5] Write failing tests in `master-screen/server/src/update/align-check.test.ts` and `master-screen/server/src/update/align.test.ts`, then implement them in `align-check.ts` and `align.ts` (contracts/alignment-contract.md "Master screen server"):
  - Rename `alignNeeded` to `alignVerdict`, returning `'needed' | 'none' | 'older-framework'`. A result with `status:'failed'` and first error code `campaign-newer` gives `older-framework`, and every other result maps as today. Update all callers.
  - `runAlignCheck` resolves the verdict.
  - `Align.status()` returns `{ state:'older-framework', conversationId:null }` (cached like the others).
  - `start()` answers 409 with a plain sentence from `ALIGN_TEXTS` (add it in en and it, in the align texts module).

  Depends on T017.
- [X] T019 [P] [US5] Add the message key `update.align.olderFramework` to `master-screen/client/src/app/i18n/parts/update.en.ts` and `update.it.ts`, using the texts in contracts/alignment-contract.md "Master screen client". Add a Close label key only if the existing one cannot be reused.
- [X] T020 [US5] Write a failing spec, then implement the `older-framework` state in `master-screen/client/src/app/update-align/update-align.ts`, `update-align.html` and `update-align.css`. The brief loads the `frontend-design` and `dashboard-design:dashboard-design` skills.
  - When the status is `older-framework`, the modal opens with the message from T019 and a Close button that is enabled at once.
  - It never calls `startAlign`, never polls a conversation and shows no text box.
  - Close hides it for this page session.
  - `isAlignLive` stays false for this state.

  The spec file is `update-align.spec.ts` next to the component. Depends on T017 and T019.
- [X] T021 [US5] Document the new `older-framework` value of `GET /update/align` and the 409 of `POST /update/align/start` in that state in `master-screen/API.md`.

**Checkpoint**: an older framework can no longer downgrade a campaign, and the screen never traps the master.

## Phase 8: Polish & Release

- [X] T022 Run every test: `find yllir/scripts/launcher yllir/skills/library/update yllir/skills/library/new-campaign -name '*.test.mjs' | xargs node --test`, `node --test yllir/scripts/session-start.test.mjs`, and `cd master-screen && npm test`. Then build the master screen (`npm run build` in `master-screen/`). Everything must be green before T023.
- [X] T023 Bump the versions in one commit. Read `yllir/.claude-plugin/plugin.json` from HEAD first, because parallel sessions also commit.
  - Framework minor version in `yllir/.claude-plugin/plugin.json`. It must equal the `introduced_in` value of shortcut-v2 from T014; fix T014 if HEAD moved.
  - `master-screen/VERSION` minor version, with the same version and its release URL in `yllir/master-screen.json`.
  - `yllir/news/<framework version>.md` in plain English, in the format of the existing news files. Say what changes for the master: the Yllir icon always opens the newest assistant, and an older screen now says so and can be closed. Say that the master has nothing to decide and that only the shortcut file is refreshed; no campaign document is touched.
  - Commit message: `Master screen shortcut opens the newest assistant; older screens never align newer campaigns; version X.Y.Z (master screen A.B.C)`, then `Refs #155` and the attribution line.
- [ ] T024 Walk through quickstart.md §2–§5 by hand in temp folders. Record the result in a comment on #155. Leave §6 (the manual check on the author's machine, SC-003) to the author, and do not close #155 before that check.

## Dependencies & Execution Order

- **Setup (T001)**: comes first.
- **Foundational (T002–T003)**: blocks US1–US3 (same file) and US5's T016, which imports `compareFrameworkVersions`.
- **US1 → US2 → US3** (T004–T008): sequential, because they all write `framework-path.mjs` and its test.
- **US4**:
  - The templates (T009–T012) do not depend on T003 at runtime.
  - T009 and T011 can start right after T001.
  - The migration (T013–T014) is independent of the templates, but its "refreshed" assertion only compares bodies.
- **US5**:
  - T015 can start after T001.
  - T016 needs T003.
  - The master screen chain (T017 → T018, T019 → T020 → T021) is independent of the framework tasks.
- **Polish (T022–T024)**: comes after all stories.

### Parallel groups (no shared files)

- **Group A** (record): T002 → T003 → T004 → T005 → T006 → T007 → T008
- **Group B** (shortcut): T009 → T010; T011 → T012
- **Group C** (migration): T013 → T014
- **Group D** (update guard): T015 → T016 (after T003)
- **Group E** (master screen): T017 → T018; T019 → T020 → T021

Groups A, B, C and E can run at the same time from T001 on, and D joins once T003 is done.

## Implementation Strategy

- **MVP**: Phases 2–3 (US1). The reported flip stops for every session that has the fix. On its own this does not cover installations up to 0.121.1, so do not ship it alone.
- **Shippable increment**: US1 + US2 + US4, which protects the master on the very update that ships the fix.
- **Full**: + US3 (test only) + US5 (guard and screen), then the single release commit (T023).
