# Data Model: Combat Manager Access and Creature Cards

No campaign data, server state or shared type changes. All the entities below are client display state, held in memory and lost on reload.

## CombatDisplayState (in `CombatOverlayService`)

| Field | Type | Notes |
| --- | --- | --- |
| `state` | `'open' \| 'minimized' \| 'closed'` | Initial `closed`, also after a reload. |
| `open` | derived boolean | `state === 'open'`; kept for existing readers. |
| `clicked` | `FightCard \| null` | Unchanged: the card the swords button was used on. |

### Transitions

| From | Event | To | Side effects |
| --- | --- | --- | --- |
| closed | board "Combat" pill, swords on a card (`openFor`) | open | push `combat` on `OverlayService` |
| closed | combat starts in the same session | open | as today |
| open | Minimize | minimized | remove `combat` from `OverlayService`; dock shows |
| open | Close (X) or Escape | closed | remove `combat` from `OverlayService`; no dock |
| minimized | dock, board pill, `openFor` | open | push `combat` |
| minimized | new combat starts | minimized | dock shows the new fight |
| any | combat ends | closed | dock hides |
| any | session switch | closed | as today |

## Inspect selection (in `CombatHud`)

| Field | Type | Notes |
| --- | --- | --- |
| `inspectId` | `string \| null` | Combatant whose card is open next to the turn card. |

Rules:

- `inspect(id)` sets the id, or clears it when the id is already set (toggle).
- On medium screens (900–1199 px), setting it closes the chat, and opening the chat clears it.
- It is cleared when the combatant leaves the fight, when the combat ends, and by the card's close button or Escape.
- It does not change when the turn passes (scenario 2.4).
- It may equal the active id. The card then shows the full set of actions, which is useful for reactions, so it is allowed.

## Creature card view (derived, in `TurnPanel` with `inspect = true`)

Derived from `Combatant` (fight state) plus the `BattleApi` stats for non-player combatants. It contains:

- name and portrait or initials;
- HP, max HP and temp HP, with the HP bar;
- conditions with their duration;
- stat lines;
- action groups by cost, from all scopes;
- traits;
- a loading, error or reading state.

For player characters it contains the face, HP and conditions only.

## Projected order window (derived, in `ProjectorPage`)

| Field | Type | Notes |
| --- | --- | --- |
| `visibleOrder` | rows of the existing projected order | With a map only. Starts at the row on turn and continues in order, wrapping to the start; capped at `ORDER_BOX_ROWS` (constant, e.g. 8). Without a map: the whole order, as today. |
| `hiddenCount` | number | Rows left out of the window; it gives the "+N" line when it is above 0. |
| `alignLeft` | boolean | True when the map frame, fitted to the screen, leaves a right band at least as wide as the box. |

The projected combat payload from the server does not change.
