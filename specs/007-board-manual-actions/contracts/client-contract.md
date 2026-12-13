# Client contract: spec 007

Every control has a tooltip and an `aria-label` from i18n parts in Italian and English, and can be reached with Tab and used with Enter or Space.

## Document window (cockpit only)

- `ms-doc-body` input `boardIcons` (default false). Only `cockpit/modals/document-modal` sets it to true.
- For each `[data-block]` element and each heading, an "add to board" button:
  - with a mouse, visible on `:hover` and `:focus-within` at 40% opacity, and 100% when the button itself is hovered or focused;
  - with `(hover: none)`, always visible at 25% opacity.
- Click sends one `module.show`, at the centre given by `BoardViewService`:
  - heading → `doc{path, anchor}`;
  - block → `doc{path, anchor, block}`;
  - image → `asset{path}` (the server sets `map` or `battlemap`).
- Before sending, the client looks for a card with the same reference (reference only) on the board it holds. If there is one, it sends nothing, shows "Già sulla scrivania", and centres that card after the window closes. Otherwise it sends, and the window stays open with "Aggiunto alla scrivania".
- The fullscreen viewer opened from a card whose content is `master` shows no "project" button.

## Music

- `ms-music-result` (all variants) and `ms-music-dock` (now playing): "add to board" button, shown only when music is on and a cockpit session is open. It sends `module.show` with `music` and `track{trackId, title}`, with the same duplicate check and toast.

## Canvas

- `BoardViewService` (root): `center` signal, updated by the canvas on every view change.
- Toolbar groups, separated: view | add (sheet, note, new frame) | layout (arrange, minimap).
- "New frame":
  - from the selection bar, sends `frame.add` with the selected cards;
  - from the toolbar with nothing selected, makes an empty frame at the view centre.
  - In both cases the title is ready to type.
- Scene strip: an edit control opens inline fields (place, moment, summary). Saving sends `position.set`.
- "Add sheet" no longer guesses the kind (the server decides). The card comes back with the correct kind, and the "fight" button is shown for `npc` and `enemy`.

## Card layout at every zoom

- Actions ("fight", "play" and future ones) sit in `.card-actions`, absolutely positioned on the bottom-right corner of the card, outside the text flow.
- Their size is `calc(28px * var(--inv-zoom))`, so they are 28 px on screen at every zoom.
- The text area reserves their height and is clamped. Text never covers or pushes the actions.
- Content per detail level:
  - icon level: kind icon, title, portrait;
  - compact level: also subtitle and a summary of up to 3 lines;
  - full level: everything, stats included.
- When the card on screen is smaller than the action layer, the layer is hidden (author decision). It never overhangs the card.
