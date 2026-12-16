# Contract: master screen client

## Selection (Story 1)

- `client/src/app/cockpit/canvas/canvas.css`: the canvas surface (root of cards, frames, titles, links) has `user-select: none`; frame title rename input, note editor and any `input`, `textarea`, `[contenteditable]` inside the canvas have `user-select: text`.
- `canvas/interactions.ts`: on a press that starts an `item` or `background` gesture, when the target is not an editing field, call `preventDefault()` on the press and clear the document selection (`getSelection()?.removeAllRanges()`). Presses on editing fields keep the browser default.
- The document window (reader) is outside the canvas root and keeps native selection.

## Hand moves become undo steps

- No client API change: drags still send `LayoutItem[]` to the existing layout route. The server now records a group; the "what changed" panel and the undo control show it like any other group, with label from i18n (`it`: "Spostamento a mano", `en`: "Moved by hand").
- Add the label key to the i18n parts the changes panel uses (`client/src/app/i18n/parts/live-agent.it.ts`, `.en.ts`).

## Not in scope

No new buttons (spec FR-028). UI briefs still load `frontend-design` and `dashboard-design:dashboard-design` per `CLAUDE.md`.
