# Contract: launcher (yllir/scripts/launcher)

- Starts the server with `--campaign`, `--framework`, `--exit-when-closed`, and `--port <n>` only when `last-port` holds a port that is free; **never `--open`** and never any other new flag (older saved screens parse strictly).
- If a start with `--port` fails before READY, retries once without `--port`.
- After READY, writes `last-port` and opens `<url>/?main=1`.
- When a live server of the same version is already running: opens `<url>/?main=1` (no new server).
- Opening (`browserCommand(url, platform, probe)`), in this order:
  1. The first Chromium-family executable found runs as `<exe> --app=<url>` (detached, output ignored).
  2. darwin only, when no Chromium-family browser is found: Yllir's own window, `/usr/bin/osascript -l JavaScript <launcher>/mac-window.js <url>` (detached). The script is JXA with a WKWebView (system WebKit, nothing to install). Same-origin pop-ups open as new windows; other sites and downloads open in the default browser; alerts and confirms are native; `<input type=file>` uses an open panel; closing the last window quits.
  3. `open <url>` on darwin, only when `osascript` or `mac-window.js` is missing.
  - Other platforms, no Chromium-family browser: win32 `explorer.exe <url>`; linux `xdg-open <url>` (Linux still gets an ordinary window: open point on #154).
  - Chromium-family paths:
    - darwin: Google Chrome, Microsoft Edge, Brave Browser, Chromium under `/Applications` then `~/Applications` (`<App>.app/Contents/MacOS/<App>`)
    - win32: `%ProgramFiles(x86)%` / `%ProgramFiles%` / `%LocalAppData%` paths of `msedge.exe`, then `chrome.exe`
    - linux: `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser`, `microsoft-edge`, `brave-browser` on `PATH`
- Messages to the master stay the existing M-codes; no new terminal message.
