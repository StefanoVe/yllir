# Feature Specification: The master screen shortcut always opens the newest installed assistant

**Feature Branch**: `006-framework-path-forward`

**Created**: 2026-12-13

**Status**: Draft

**Input**: User description: "issue 155" — framework-path is overwritten by any session start, so an older plugin session makes the master screen launch an outdated framework (StefanoVe/yllir#155, reported on framework 0.121.1).

## Clarifications

### Session 2026-12-13

- Q: Start-time comparison only, or also have the shortcut pick the newest installation? → A: both (option B): the start-time comparison, plus the shortcut picks the newest installation stored next to the recorded one; existing campaign shortcuts are refreshed by a new shortcut migration during the update, with no action from the master.
- Q: Should the update window that cannot be closed (screen running an older version than the campaign) be fixed here, tracked separately, or dropped? → A: fixed here (option A): the screen says so plainly and the window can be closed.
- Q: When the shortcut chooses the newest installation, should it skip versions the assistant app has marked as discarded? → A: yes (option A): discarded folders are skipped; if every folder is marked, the marks are ignored and the newest is taken.

## Context (from the report and the current behaviour)

- The Yllir shortcut in a campaign folder opens the master screen with the assistant whose location is recorded in one shared file in the master's home folder (the "framework location record").
- Every conversation with the assistant rewrites that record with its own location when it starts, with no version comparison: the last one to start wins.
- After an update, a conversation still open on the old version (or a window started before the update) rewrites the record back to the old version the next time it starts or restarts.
- The shortcut then starts the master screen with the old assistant: the screen reports the old version, shows an update/alignment window that cannot be closed, and may use an older saved master screen.
- Already true today: if the recorded location is missing or broken, the shortcut falls back to the location written when the campaign was created.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - An old conversation cannot send the shortcut back to an old version (Priority: P1)

The master updates the assistant while another conversation (or window) is still open on the previous version. Later that old conversation starts or restarts. The master then opens the master screen from the shortcut in the campaign folder: it runs the newest installed version, not the old one, and no update/alignment window appears because of the old conversation.

**Why this priority**: This is the reported bug. The master cannot see or understand which version a conversation runs; a screen that opens on an old version with a window that cannot be closed looks broken, and the master cannot fix it alone.

**Independent Test**: Record a newer version in the framework location record, then run the start of a conversation from an older version; the record still names the newer version, and the shortcut starts the newer one.

**Acceptance Scenarios**:

1. **Given** the record names version 0.121.1 and that version is still installed, **When** a conversation running 0.119.3 starts, **Then** the record still names 0.121.1.
2. **Given** the record names 0.119.3, **When** a conversation running 0.121.1 starts, **Then** the record names 0.121.1.
3. **Given** the record names 0.121.1 after an old conversation started, **When** the master opens the master screen from the shortcut, **Then** the screen reports version 0.121.1.

---

### User Story 2 - The record never stays stuck on something unusable (Priority: P1)

The version named in the record may disappear (the old installation is cleaned up, the record is empty, damaged, or names a folder that holds no assistant, or a version that cannot be read). When a conversation starts, it replaces such a record with its own location, whatever its own version, so the shortcut keeps working.

**Why this priority**: "Only move forward" must not become "stuck forever": a record pointing at a removed newer version would leave the shortcut on the creation-time fallback, which may be even older.

**Independent Test**: Put in the record a location that does not exist (or a folder without a readable version), start a conversation of any version; the record now names that conversation's location.

**Acceptance Scenarios**:

1. **Given** the record names a folder that no longer exists, **When** a conversation running 0.119.3 starts, **Then** the record names 0.119.3.
2. **Given** the record is empty or unreadable, **When** any conversation starts, **Then** the record names that conversation's location.
3. **Given** the record names a folder whose version cannot be read, **When** a conversation with a readable version starts, **Then** the record names that conversation's location.

---

### User Story 3 - Same version, different location (Priority: P3)

Two installations report the same version (for example the same version installed twice, or a development copy). Starting either one may update the record; the shortcut works with whichever one is recorded.

**Why this priority**: Harmless either way for the master; only the rule must be defined so tests are deterministic.

**Independent Test**: Record location A at version X, start a conversation at location B with version X; the record names B (last one wins among equal versions).

**Acceptance Scenarios**:

1. **Given** the record names location A at version X and A still exists, **When** a conversation at location B with version X starts, **Then** the record names B.

---

### User Story 4 - The shortcut itself opens the newest installation (Priority: P1)

Even if an old installation (one without the fix) points the record back to itself, the master opens the master screen from the campaign shortcut and gets the newest installed version. Shortcuts already in campaign folders get this behaviour through the update, without the master doing anything.

**Why this priority**: Installations older than the fix keep rewriting the record; only the shortcut can protect the master on the very update that ships the fix.

**Independent Test**: Install two versions side by side, point the record at the older one, open the shortcut: the newer one starts.

**Acceptance Scenarios**:

1. **Given** versions 0.119.3 and a newer one are installed side by side and the record names 0.119.3, **When** the master opens the shortcut, **Then** the newer version starts.
2. **Given** the record names an installation with no other installations next to it (for example a development copy), **When** the master opens the shortcut, **Then** that installation starts, as today.
3. **Given** the record is missing or names nothing usable, **When** the master opens the shortcut, **Then** it falls back to the installation written when the campaign was created, as today.
4. **Given** a campaign created before the fix, **When** the master updates and the campaign is aligned, **Then** its shortcut has the new behaviour; a file in that place that Yllir did not write is left untouched.
5. **Given** versions 0.119.3 (in use) and 0.121.1 (marked as discarded) are side by side, **When** the master opens the shortcut, **Then** 0.119.3 starts.

---

### User Story 5 - An older screen says so and never traps the master (Priority: P2)

If the master screen still starts on a version older than the one the campaign was last aligned with (for example from an old shortcut before the campaign is aligned), it does not try to align the campaign. It shows a plain message in the campaign language saying the screen was opened with an older version of the assistant and how to open the current one, and the master can close that message.

**Why this priority**: Stories 1 and 4 make this rare, but when it happens the master must never be stuck behind a window that cannot be closed, and an older version must never change a campaign aligned by a newer one.

**Independent Test**: Start the screen with a framework version lower than the one recorded as aligned in a test campaign; the plain message appears, closes, and no alignment starts.

**Acceptance Scenarios**:

1. **Given** a campaign aligned with 0.121.1, **When** the screen starts on 0.119.3, **Then** it shows the "older version" message, not the alignment window, and no alignment starts.
2. **Given** that message is shown, **When** the master closes it, **Then** it disappears and the rest of the screen stays usable.
3. **Given** a campaign aligned with an older version than the screen's, **When** the screen starts, **Then** the alignment works as today.

---

### Edge Cases

- Versions compare by number, part by part (0.121.1 is newer than 0.119.3, and 0.100.0 is newer than 0.99.9), never as text.
- A version with a pre-release or build suffix compares by its numeric part; equal numeric parts count as equal versions.
- Two conversations start at the same moment, one old and one new: the record is never half-written; if the older one wins the race, the next start of the newer one corrects it.
- The master deliberately went back to an older version while the newer one is still on disk: the assistant app marks the newer folder as discarded, so the shortcut opens the version in use and its next conversation start replaces the record.
- Every installation next to the recorded one is marked as discarded (for example in the moment of an update): the marks are ignored and the newest is taken.
- A master screen server started by the old version is still running when the master opens the shortcut: already handled today, the launcher stops a running screen whose version differs from its own and starts its own.
- Writing the record fails (permissions, full disk): the conversation still starts normally and silently, as today.
- The record is written by a conversation that is not in a campaign folder: same rules apply, as today.
- Campaign shortcuts already written keep working until they are refreshed, and are refreshed by the update with no action from the master.
- Next to the recorded installation there are folders that hold no assistant, or whose version cannot be read: the shortcut ignores them.
- The newest installation next to the recorded one is damaged (its start file is missing): the shortcut uses the next usable one, then the recorded one, then the creation-time fallback.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: When a conversation starts, the assistant MUST read the version of the location currently in the framework location record before replacing it.
- **FR-002**: The assistant MUST NOT replace the record when the recorded location exists, holds an assistant, and its version is newer than the starting conversation's version.
- **FR-003**: The assistant MUST replace the record with its own location when the recorded location is missing, empty, unreadable, does not hold an assistant, its version cannot be read, or it is marked as discarded by the assistant app while the starting installation is not.
- **FR-004**: The assistant MUST replace the record with its own location when its own version is newer than or equal to the recorded one.
- **FR-005**: If the starting conversation's own version cannot be read, it MUST NOT replace a record that names a usable assistant.
- **FR-006**: Versions MUST be compared numerically part by part (major, minor, patch), ignoring any pre-release or build suffix.
- **FR-007**: The record MUST always be either the previous complete content or the new complete content, never a partial write, including when several conversations start at once.
- **FR-008**: Any failure while reading or writing the record MUST NOT block, slow down noticeably or add any message to the start of a conversation.
- **FR-009**: The record format MUST stay compatible with shortcuts already present in campaign folders: an old shortcut keeps working whether or not it has been refreshed.
- **FR-010**: The fix MUST be covered by automated tests for every scenario of User Stories 1–5 and for the numeric comparison of FR-006.
- **FR-011**: The campaign shortcut MUST start the newest usable installation among the recorded one and the installations stored next to it, comparing versions as in FR-006 and skipping installations marked as discarded by the assistant app; if every usable installation is marked, it MUST ignore the marks and take the newest; when none is usable it MUST fall back to the creation-time location, as today.
- **FR-012**: FR-011 MUST hold on every platform with a campaign shortcut (macOS, Linux, Windows).
- **FR-013**: Shortcuts already in campaign folders MUST be refreshed to the new behaviour by a new shortcut migration that runs during the update with no action from the master; it MUST only replace shortcut files written by Yllir and leave any other file untouched, and it MUST be reversible like every migration.
- **FR-014**: Choosing the installation MUST NOT make opening the shortcut noticeably slower.
- **FR-015**: When the running framework version is older than the version the campaign was last aligned with, the master screen MUST NOT offer, start or resume an alignment of that campaign.
- **FR-016**: In that case the screen MUST show a plain message in the campaign language saying it was opened with an older version of the assistant and telling the master to close it and open the screen again from the Yllir icon; the message MUST have a visible way to close it.
- **FR-017**: When the campaign's aligned version cannot be read, or is equal to or older than the running version, the alignment MUST behave as today.

### Key Entities

- **Framework location record**: one shared file in the master's home folder holding the location of the assistant installation that the campaign shortcuts start. One line, unchanged format.
- **Assistant installation**: a folder holding one version of the assistant; its version is the one it declares in its own plugin description.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In 100% of test runs where an older conversation starts after a newer one, the record still names the newer version.
- **SC-002**: In 100% of test runs where the recorded location is missing, empty or unreadable, the record names a working installation after any conversation starts.
- **SC-003**: In an end-to-end check before release (isolated home and plugin cache holding the old version marked as discarded and the new one, the screen built locally, a campaign aligned by the new version), an old session start followed by opening the shortcut shows the new version with no update/alignment window. Acceptance never requires a published release (author decision, 2026-12-13).
- **SC-004**: Starting a conversation takes no noticeably longer than before (well under a tenth of a second added).
- **SC-005**: The master never has to recreate a campaign shortcut by hand for the fix to take effect.
- **SC-006**: In 100% of test runs where the screen runs an older version than the campaign's aligned one, no alignment starts and the master can close the message in one click.

## Assumptions

- The assistant installation declares its version in its own plugin description file; an installation where it cannot be found counts as "version unknown".
- The assistant app marks installations it no longer uses as discarded and keeps them on disk for a while; a deliberate downgrade is supported through that mark. Assistant apps that do not mark folders fall back to "newest on disk wins".
- Every installation older than the fix (0.121.1 and earlier) keeps the old "last one wins" behaviour in its own code, so the record alone cannot be trusted on the update that ships the fix; the shortcut's own choice (FR-011) covers that window (author decision, option B).
- Installations of different versions are stored side by side in one folder by the plugin system; a development copy has no siblings and is used as recorded.
- A shortcut refreshed by the migration is only as reliable as the update: until the campaign is aligned, its old shortcut keeps the old behaviour.
- The update/alignment window that cannot be closed is in scope (User Story 5, author decision): the fix changes the master screen too, so it ships with a new master screen release.
