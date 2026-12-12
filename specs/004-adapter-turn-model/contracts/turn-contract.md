# Contract: turn

## GET /api/battle/rules
Adds `turnOrder` (`initiative` default, or `alternating-sides`). With no adapter: `initiative`.

## Action `combat.turn { activeId: string | null }` (`round` removed)
- Server runs the adapter's `next` exactly once.
- `activeId: null`: `next` without id (adapter picks).
- `activeId: "<id>"`: `next` with that id in `alternating-sides`; in `initiative` the adapter refuses it (`fixed-order`), returned as 409.
- Adapter refusal (`wrong-side`, `no-turns-left`, `fixed-order`): HTTP 409 carrying the adapter's error `code` and message; the client shows plain words in the master's language from the code; state unchanged.
- Result label unchanged in shape: "Turno · <name>".

## Live state
`combat.round` is the adapter's round; `combat.actors` (alternating-sides) lists ids allowed now.

## UI
- initiative: one "Next turn" button, sends `activeId: null`.
- alternating-sides: "Next turn", plus a choice among `actors` only when no combatant has an initiative; before the first turn the choice sets the starting side.
- round 0: "not started" instead of "Round 0", master screen and projector.

## Assistant tool `combat_turn`
Same action; `activeId` nullable, no `round`.
