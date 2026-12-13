# Quickstart: validating 005

Prerequisites: a test campaign (any `testbench` campaign copied to `.claude/scratchpad/`, with its update.yaml migrations marked complete so no paid alignment starts), Chrome installed, the master screen built (`master-screen/scripts`), and `YLLIR_MASTER_SCREEN_DIR` pointing at the build for local runs.

Automated: `node --test` on the touched launcher scripts (find | xargs, Node 24), the server tests and the client specs of the master screen.

Manual scenarios (map to spec):

1. **App window (US4)**: start with `node yllir/scripts/launcher/launch.mjs <campaign>` → a Chrome window without tabs or address bar opens; repeat with Chrome already running → same. Hide Chrome (rename lookup in a test) → ordinary window.
2. **One main window (US2)**: copy the address into a normal tab → overlay "open in another window"; press "Use it here" → this tab works, the app window shows the overlay; close the main → the waiting one says the other was closed.
3. **No freeze (SC-002)**: main window on `/live` with a fight, projector open, two extra tabs waiting → chat message, next turn, open document, search, save setting all complete; projector follows within 2 s. DevTools Network: waiting tabs have no `EventSource`.
4. **Minimised (SC-004)**: minimise every window for 5 minutes → the server is still running; restoring shows current state.
5. **Build change (US1)**: with the screen open, restart it on a build with another `VERSION` (same port) → the tab reloads by itself into the new build; with text typed in the chat box → a reload banner instead.
6. **Stale page (FR-003)**: request `/chunk-doesnotexist.js` → 404; an old page navigating to a lazy route after the restart reloads once and works.
7. **Script never runs**: block `main-*.js` in DevTools → the fallback message appears, never an empty page.
8. **Older screen (US3)**: set `yllir/master-screen.json` to a version not published, with 0.32.0 saved → the screen starts and shows the "older version" line.
9. **Port kept (FR-004)**: stop and start → same address; occupy that port with another campaign's screen first → a free port is used and the launcher's window opens there.
