# Contract: launcher (yllir/scripts/launcher)

- Starts the server with `--campaign`, `--framework`, `--exit-when-closed`, and `--port <n>` only when `last-port` holds a port that is free; **never `--open`** and never any other new flag (older saved screens parse strictly).
- If a start with `--port` fails before READY, retries once without `--port`.
- After READY, writes `last-port` and opens `<url>/?main=1`.
- When a live server of the same version is already running: opens `<url>/?main=1` (no new server).
- Opening (`browserCommand(url, platform, probe)`): the first Chromium-family executable found runs as `<exe> --app=<url>` (detached, output ignored); none found = today's default-browser command with `<url>`.
  - darwin: Google Chrome, Microsoft Edge, Brave Browser, Chromium under `/Applications` then `~/Applications` (`<App>.app/Contents/MacOS/<App>`)
  - win32: `%ProgramFiles(x86)%` / `%ProgramFiles%` / `%LocalAppData%` paths of `msedge.exe`, then `chrome.exe`
  - linux: `google-chrome`, `google-chrome-stable`, `chromium`, `chromium-browser`, `microsoft-edge`, `brave-browser` on `PATH`
- Messages to the master stay the existing M-codes; no new terminal message.
