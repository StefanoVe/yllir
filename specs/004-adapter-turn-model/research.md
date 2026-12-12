# Research: turn model (issue #151)

## R1 - Where the model is declared
- **Decision**: new `turn_order` field in `adapter.yaml`, values `initiative` or `alternating-sides` (developer decision, issue comment 2026-12-12). Absent field = `initiative`. `adapter.mjs` allows and validates it.
- **Rationale**: the master screen can read it without importing adapter code; a test ties it to the code.
- **Alternatives**: exported `turnModel` constant in `encounter.mjs` (rejected: two homes).

## R2 - Cause of round 27
- `combat.turn` in `live.ts` calls `next` in a loop until `order[turn] === activeId`, up to `order.length` times. With alternating sides or several turns per round every `next` is a real step, so a click can cross whole rounds.
- **Decision**: remove the loop. One press = one `next`.

## R3 - Which id does "next" send
- initiative (D&D): `next` takes no id (the adapter refuses one with `fixed-order`). The server sends `next` without id.
- alternating-sides (Fabula Ultima): `next` without id gives the turn to the first able combatant of the due side; with id it must be on the due side and able.
- **Decision**: `combat.turn` with `activeId: null` means "adapter picks" (today it is refused with 409); with an id the server sends `next` with that id once. In the initiative model an id is accepted only if it equals who `next` would pick; otherwise 409 in plain words.

## R4 - Who may act now (for the choice)
- The client lacks `acted`/`turns`. **Decision**: each alternating adapter exports `actors(adapter, state)` returning the ids that may act next under its rules (same predicate as `advanceTurn`); the server puts them in the combat view as `actors`. No guess on the client.
- **Channel (decided by the developer 2026-12-12, analysis C1)**: `combat-store.mjs` gets an async read-only `getActors(root)` that loads the adapter rules and returns the ids from the adapter's `actors` (empty/null when the adapter has no `actors`); the cockpit framework wraps it as `combat.actors()`; `live.ts` puts the result in `Combat.actors`. Nothing is saved.
- **Alternative**: client recomputes (rejected: the screen must not duplicate rules).

## R5 - Round 0
- Both adapters start at round 0 until the first `next`; the first `next` sets round 1. Author decision: first turn starts on "next". **Decision**: client shows "not started" when `round === 0`; no server change. In alternating-sides the choice at round 0 is the starting side (`next` with id picks the side).

## R6 - Combat assistant
- `combat_turn` takes `activeId` (nullable) and `round`. **Decision**: same server action; drop `round` (the client/assistant must not set it) and say in the tool text that the adapter decides. Check first whether any caller uses `round`.

## R7 - Compatibility
- Saved fights are untouched; no migration. `adapter: none` keeps plain initiative order (server falls back to the old rule of picking the next in order, with a single step).
