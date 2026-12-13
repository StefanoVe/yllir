# Contract: master screen client (behaviour)

- `index.html`: `<app-root>` holds a plain fallback message (it/en by `navigator.language`, en default) replaced by bootstrap; an inline script shows it if bootstrap has not happened after 15 s.
- Failed lazy chunk: reload once (sessionStorage guard, 30 s); second failure shows the fallback message.
- On each SSE `hello` after the first: other `campaignSlug` → message "another campaign", no reload; other `screenVersion` → reload, or a reload banner if the master is typing.
- Window role per data-model; overlay texts in the campaign language through i18n (`window.*` keys, it and en); "Use it here" button.
- Only the main window opens `/api/events`, the cockpit session stream and the combat chat stream; waiting windows open none.
- Every window sends presence (load, every 30 s, on becoming visible) and `bye` on `pagehide`.
- `screenOutdated` true → a quiet shell line `screen.outdated` (it and en).
- `?main=1` is removed from the address after the role is decided.
