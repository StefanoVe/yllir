# Data Model: turn model

- **adapter.yaml `turn_order`**: `initiative` | `alternating-sides`; optional, default `initiative`.
- **encounter.mjs `actors(adapter, state)`**: returns the ids who may act on the next step (alternating-sides only; initiative may return the single id `next` would give).
- **CombatRules** (`GET /api/battle/rules`): adds `turnOrder: "initiative" | "alternating-sides"`.
- **Combat** (live state): adds optional `actors?: string[]`; `round` is the fight state's own and the only round shown.
- **combat.json**: unchanged (round, turn, order, per-combatant `acted`, `turns`, `first`).

States: round 0 and no active = not started; first `next` -> round 1 (side chosen if alternating). Round increases only when the adapter says so.
