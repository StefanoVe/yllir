# Contract: older framework on a newer campaign

## Framework: `yllir/skills/library/update/scripts/lib/update-campaign.mjs`

- Before any other step (dry run and real run, `--resume` included), if the campaign's `framework_version` (`.campaign/version.yaml`) or the `to_version` of an interrupted update is newer than the installed version (`parseVersion` compare, unknown = not newer):
  - return `status: 'failed'`, `errors: [{ code: 'campaign-newer', message: <plain English> }]`, `from` = campaign version, `to` = installed version;
  - write nothing (no state, no restore point, no generated files).
- `--postpone` and `--complete` follow the same refusal.
- Exit code 1 (known failure), as other refusals.
- Tests: dry run and real run on a campaign stamped newer → `campaign-newer`, git tree and `.campaign/state/` unchanged; equal or older campaign → behaviour unchanged; unknown versions → unchanged.

## Master screen server

- `master-screen/shared/src/types.ts`: `AlignState` adds `'older-framework'`.
- `master-screen/server/src/update/align-check.ts`: `alignNeeded` becomes `alignVerdict(result): 'needed' | 'none' | 'older-framework'`; `failed` with first error code `campaign-newer` → `'older-framework'`; everything else as today (`true` → `needed`, `false` → `none`).
- `master-screen/server/src/update/align.ts`: `status()` returns `{ state: 'older-framework', conversationId: null }` for that verdict (cached like the others); `start()` answers 409 with a plain sentence in that state; `applyBlocked()` unchanged.
- `GET /update/align` and `POST /update/align/start`: shapes unchanged, new state value documented in `master-screen/API.md`.
- Tests: `align-check.test.ts` (verdict mapping), `align.test.ts` (status and refused start).

## Master screen client

- `update-align` component: in `older-framework` it shows the modal with the message below and a Close button enabled at once; it never calls `startAlign`, never polls a conversation, shows no text box.
- Texts in `i18n/parts/update.en.ts` and `update.it.ts` (plain words, no technical terms), for example:
  - en: "This screen was opened with an older version of the assistant. Close it, then open the screen again from the Yllir icon in your campaign folder."
  - it: "Questo schermo è stato aperto con una versione più vecchia dell'assistente. Chiudilo e riapri lo schermo dall'icona di Yllir nella cartella della campagna."
- Close hides it for this page session (same as today's Close); the rest of the screen stays usable.
- Tests: component spec for the new state (message shown, Close works, no start call).
- Executors writing this UI load the `frontend-design` and `dashboard-design:dashboard-design` skills (CLAUDE.md).

## Compatibility

- A screen ≥ the new version run by a framework ≤ 0.121.1 never sees `campaign-newer` (old framework has no guard): behaviour as today; the shortcut choice (launcher contract) is what prevents that pairing.
- An old screen (≤ 0.33.1) run by a new framework receives `failed` with an unknown code: its `alignNeeded` returns false (state `none`), so no alignment window opens. No crash.
