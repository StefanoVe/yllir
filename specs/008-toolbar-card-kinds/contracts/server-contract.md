# Server contract

## GET `/api/cockpit/images?q=<text>&kind=<map|battlemap|image>`

- `kind` required; any other value → 400 `{ error }` in plain language.
- `q` optional, at most 300 chars; empty → first 30 images of that kind by title; otherwise the `searchImages` order, first 30.
- `kind=image` includes archive images of kind `image` and `card`, reported as `image`.
- 200 `{ images: ArchiveImage[] }`. No campaign / no images → `{ images: [] }`.
- Read-only, no undo group, not sent to the projector.
- Documented in `API.md` under "REST endpoints (`/api/cockpit`)".

No change to `POST /sessions/:id/actions`: cards from the buttons use the existing `module.show` with `doc`, `asset` or `track` refs, and the server keeps replacing the kind of `doc` and `asset` refs.
