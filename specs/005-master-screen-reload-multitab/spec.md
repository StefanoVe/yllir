# Feature Specification: Master screen survives an update and works in several tabs

**Feature Branch**: `005-master-screen-reload-multitab`

**Created**: 2026-12-13

**Status**: Draft

**Input**: User description: "issue 154" — Master screen shows blank page after update; multiple open tabs break master screen and projector (StefanoVe/yllir#154, reported on framework 0.119.3, master screen pinned 0.31.2).

## Clarifications

### Session 2026-12-13

- Q: When the pinned screen release cannot be obtained but an older one is saved, what does the launcher do? → A: it runs the older screen with a visible notice, and switches to the pinned one as soon as it is available.
- Q: With several master screen tabs open, are they all equal? → A: no: one main tab; the others say "the screen is open in another tab" and offer to use it there instead. The projector always works alongside.
- Added by the author: the master screen opens in a minimal app-like window (popup), not in an ordinary browser window with tabs and address bar.

### Session 2026-12-13 (after the first implementation)

- The author rejected two limits as success criteria: Firefox/Safari opening an ordinary window, and two different browsers both acting as main.
- Q: How does the screen get a minimal window on a Mac without Chrome, Edge, Brave or Chromium? → A: the launcher opens its own minimal window built on the system WebKit (Safari engine); nothing to install. Windows always has Edge. Linux without a Chromium browser: an ordinary window (author decision, 2026-12-13).
- Main window across browsers: decided by the server (technical choice recorded on #154), not by a per-browser lock.

## Context (from the report)

- After a framework update, the master reloaded the master screen tab that was already open. The page showed only the background colour. The old server had stopped, and its lock file (with a dead process id) was still there. Starting the screen again fixed it.
- At that moment the launcher ran an older master screen it had saved before (0.25.3), not the pinned 0.31.2, because the 0.31.2 release was not published yet.
- With more than one tab open (master screen tabs and the projector), "everything breaks".
- Already true today: a lock file whose process is dead is ignored at start, so the leftover lock is a symptom, not a cause. The screen picks the first free local port from 4317, so a restart can move it to another address.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The open tab recovers after an update (Priority: P1)

The master updates the assistant from the master screen (or from the terminal) while a master screen tab is open. When the update restarts the screen, the open tab either comes back by itself, working, on the new version, or shows a plain message in the campaign language saying what happened and what to do (for example "The screen is restarting…" then "The screen was closed: open it again from the Yllir icon"). It never shows an empty page.

**Why this priority**: A blank page right after an update looks like a broken install to a master who has never used a terminal; they cannot tell it apart from data loss.

**Independent Test**: With a master screen tab open, apply an update (or simulate the restart with a different build); the tab ends on the working screen or on the plain message, never blank.

**Acceptance Scenarios**:

1. **Given** an open master screen tab and an update that restarts the screen, **When** the new screen is ready, **Then** the open tab reloads into the new version by itself and works, without the master doing anything.
2. **Given** an open tab whose page belongs to an older build than the one now served, **When** the master reloads it or moves to another page of the screen, **Then** the page loads the current build and works (no blank page, no half-loaded page).
3. **Given** the restarted screen answers at a different address than the open tab, **When** the tab notices its server is gone, **Then** it either finds the new screen of the same campaign and moves there, or shows the plain message with what to do.
4. **Given** the screen is not running at all (it stopped, or the restart failed), **When** the master reloads the tab, **Then** the tab shows the plain message (or the browser's own "cannot connect" page, which is outside the screen's control) and never an empty page with only the background colour.
5. **Given** a restart is in progress, **When** the master looks at the open tab, **Then** it says the screen is restarting, and the message changes if the restart has not finished after a reasonable wait (see FR-005).

---

### User Story 2 - One main window, the projector, and no freeze from extra tabs (Priority: P1)

The master works in one main master screen window, with the projector window on the second screen. If they open the screen again in another tab or window (by mistake or on purpose), that extra window does not break anything: it says "the screen is open in another window" and offers to use it here instead. Choosing that makes it the main window, and the old one shows the same message. The main window and the projector stay live and responsive the whole time.

**Why this priority**: Masters naturally open the screen twice; at the table the projector is always open next to the live table. If that breaks the screen, the screen breaks in play.

**Independent Test**: Open the screen, the projector and a second master screen tab (with a fight running on the live table); the second tab shows the message; every action in the main window completes and the projector follows; take over from the second tab and repeat.

**Acceptance Scenarios**:

1. **Given** a main master screen window is open, **When** the master opens the screen in another tab or window, **Then** the new one shows, in the campaign language, that the screen is open in another window, with a button to use it here.
2. **Given** that message, **When** the master presses the button, **Then** this window becomes the main window and works fully, and the former main window shows the same message (with nothing typed lost without warning).
3. **Given** the main window on the live table with a fight running, the projector showing the fight and a second tab showing the message, **When** the master advances the turn, sends a chat message, opens a document or searches, **Then** every action completes as fast as with the main window alone, and the projector updates.
4. **Given** the main window is closed while a waiting tab is open, **When** the master looks at the waiting tab, **Then** it offers to become the main window (or becomes it on one click).
5. **Given** the projector window, **When** any number of master windows are open, **Then** the projector is never counted as a master window and always works alongside the main one.

---

### User Story 3 - The screen version matches the assistant (Priority: P2)

After an update, the launcher starts the master screen version that the updated assistant asks for. When that version is not available yet (its release is not published, or there is no internet), the launcher does not silently run an older screen as if all were well.

**Why this priority**: An older screen against a newer assistant can misbehave in ways nobody can explain (it was likely part of this report), but it happens only in the short window between a framework update and its screen release.

**Independent Test**: Pin a screen version that cannot be downloaded while an older one is saved; start the screen; observe the chosen behaviour (FR-008).

**Acceptance Scenarios**:

1. **Given** the pinned screen version is available, **When** the screen starts, **Then** that version runs.
2. **Given** the pinned version cannot be downloaded and an older one is saved, **When** the screen starts, **Then** the older screen runs and the master is told (FR-008).
3. **Given** an older screen ran because of FR-008, **When** the master looks at the screen, **Then** a visible notice says, in plain words, that an older screen is running until the new one is available.
4. **Given** an older screen ran because of FR-008, **When** the pinned version becomes available, **Then** the next start runs the pinned version.

---

### User Story 4 - The screen opens in its own minimal window (Priority: P2)

When the master starts the master screen (from the Yllir icon, after an update, or from the assistant), it opens in a minimal app-like window of its own: no tabs, no address bar, no bookmarks bar, like a desktop program. It does not open as one more tab among the master's other web pages.

**Why this priority**: The target master does not use a terminal or think in browser tabs; a window of its own looks like a program, is easy to find again, and avoids opening the screen twice by mistake.

**Independent Test**: Start the screen from the icon; it appears as its own window without tabs or address bar.

**Acceptance Scenarios**:

1. **Given** a browser that supports app-like windows is installed, **When** the screen starts, **Then** it opens in a minimal window of its own, without tabs or address bar.
2. **Given** a Mac with no Chromium-family browser (Safari only, or Firefox), **When** the screen starts, **Then** it opens in Yllir's own minimal window built on the system WebKit, without tabs or address bar, and the projector, links and downloads work from it.
3. **Given** the screen restarts after an update, **When** the new screen opens, **Then** it uses the same kind of minimal window, and does not leave a second main window open next to the old one.
4. **Given** the screen is already open in its window, **When** the master starts it again, **Then** the existing window comes back in front or the new one takes over as main window (User Story 2); never two working main windows.

### Edge Cases

- The browser window is minimised or every tab is in the background for longer than the screen's "no window open" grace time: the screen must not stop while a tab is still open, only when every tab has really been closed.
- The projector window is the only window still open (the master closed the main tab): the projector keeps showing the last projection and does not stop the screen by itself being in the background.
- An update fails half way: the old screen keeps running and the open tab shows the failure (existing behaviour, must stay).
- Two campaigns open at the same time, each with its own screen: a tab never jumps to the other campaign's screen when looking for its restarted server.
- The master reloads a tab while the new screen is still starting: the tab waits and recovers rather than showing a blank page.
- A tab left open for days across several updates: on return it recovers as in User Story 1.
- Several extra tabs (for example five) waiting with the "open in another window" message: they hold no live connection, so the main window and the projector never freeze.
- Two windows press "use it here" almost at the same moment: exactly one ends as the main window.

## Requirements *(mandatory)*

### Functional Requirements

**Recovery after an update or restart**

- **FR-001**: The master screen MUST never end on an empty page: whenever the page cannot start (missing parts of the page, server gone, server of another version), it MUST show a plain message in the campaign language, or in English when the language is unknown, saying what happened and what to do.
- **FR-002**: An open tab MUST notice when the screen it talks to was replaced by a newer build, and MUST reload itself into the new build without the master doing anything, unless the master is typing (then it MUST offer a one-click reload instead, so typed text is not lost).
- **FR-003**: Reloading a tab, or moving to another page of the screen, MUST always load a complete, consistent build of the screen, never parts of two different builds.
- **FR-004**: When the screen restarts at a different local address, an open tab MUST either reach the new screen of the same campaign by itself or tell the master in plain words how to reopen it. It MUST NOT connect to the screen of a different campaign.
- **FR-005**: While an update restart is in progress, the open tab MUST say the screen is restarting; if no screen of this campaign is back within 60 seconds, the message MUST change to say it did not come back and how to start it again.

**Several windows**

- **FR-006**: The main master screen window and the projector window MUST stay fully working at the same time, including the live table with a fight running: both receive live updates, and every request completes.
- **FR-007**: Extra master screen windows and background windows MUST NOT hold resources that stop the main window or the projector from working; a window that comes back to the front MUST catch up with what changed.
- **FR-008**: When the pinned screen version cannot be obtained but an older one is saved, the launcher MUST run the older screen and the screen MUST show a visible notice, in plain words, that an older screen is running until the new one is available; the next start MUST run the pinned version as soon as it can be obtained.
- **FR-009**: The screen MUST stop by itself only after every window of it has been closed for the grace time, never because the open windows are in the background or minimised.
- **FR-010**: At most one master screen window per campaign MUST be the main window. Any other master screen window MUST show, in the campaign language, that the screen is open in another window, with a button to use it here; pressing it MUST make that window the main one and turn the former main window into a waiting one. The projector window is never counted as a master window and always works alongside the main one.
- **FR-010a**: The master screen MUST open in a minimal app-like window of its own (no tabs, no address bar): a Chromium-family app window when one is installed; on macOS otherwise Yllir's own window built on the system WebKit; on Windows Edge (always present). The same applies to the window opened after an update restart. Linux without a Chromium browser: an ordinary browser window is accepted (author decision, 2026-12-13).
- **FR-010b**: The main window MUST be unique per campaign across browsers: the server decides which window is main, so windows of two different browsers never both act as main.

**Non-regression**

- **FR-011**: The existing behaviour MUST stay: the leftover lock of a stopped screen is ignored at start, a failed update leaves the old screen running, the master-only block never reaches the projector.

### Key Entities

- **Screen build**: the version of the master screen's page and server; an open tab belongs to one build and must notice when the server serves another.
- **Window**: a master screen window (main or waiting) or the projector window; the main window and the projector keep a live connection to the screen; each may be in front, in the background or closed.
- **Screen lock**: the file that records the running screen of a campaign (process, address); used to find the screen of the same campaign after a restart.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In 10 out of 10 update restarts with a tab open, the tab ends either on the working screen of the new version or on the plain message within 60 seconds of the old screen stopping; zero blank pages.
- **SC-002**: With the main window on the live table with a fight running, the projector and 2 extra master screen tabs open, 100% of actions in the main window (chat message, turn advance, opening a document, search, saving a setting) complete, and the projector shows the change within 2 seconds.
- **SC-003**: With that same setup, opening a document or running a search takes no more than with the main window alone (within 20%).
- **SC-003a**: In 10 out of 10 take-overs ("use it here"), exactly one window is the main one afterwards and it works at once.
- **SC-003b**: On macOS and Windows, 100% of screen starts (icon, assistant, update restart) open a minimal window without tabs or address bar, whatever browser is installed.
- **SC-003c**: With the screen open in two different browsers at once, exactly one window is main in 10 out of 10 tries.
- **SC-004**: With every window minimised or in the background for 5 minutes, the screen is still running when the master comes back, and every window shows the current state within 2 seconds of returning to the front.
- **SC-005**: In 100% of starts where the pinned version is missing and an older one runs, the screen shows the notice of FR-008.

## Assumptions

- The issue groups three problems (blank page after update, several windows, version fallback); they are specified together because the fallback version is a likely cause of the blank page, but they can be planned and delivered as separate slices.
- Only one main window is ever fully live; extra windows wait (author decision, 2026-12-13), so the live table is never edited from two windows at once.
- Chrome, Edge and similar open app-like windows directly; for Safari-only or Firefox-only Macs Yllir provides its own WebKit window (FR-010a).
- The browser's own "cannot connect" page, shown when no server answers at all on that address, is outside the screen's control; FR-001 applies whenever the screen's own page is loaded.
- The master runs the screen on one computer with a desktop browser; phones and other devices on the network are out of scope.
- The cause of the blank page and of the multi-window failure is to be confirmed in planning (likely candidates: a page from one build loading parts of another; too many long-lived connections from several windows to the same local address; the screen stopping when every window is in the background). This spec states only the outcomes.
- No campaign content changes; no migration is needed.
