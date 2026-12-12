# UI Contract: Combat View Controls

This is what the master can do and what the screen guarantees, so that tests can assert it. Labels are i18n keys, shown in the campaign language.

## Entry points to the fight

| Control | Visible when | Action |
| --- | --- | --- |
| Board header "Combat" pill (`liveAgent.combat.title`) | a fight is in progress | `restore()`: the overlay opens on the fight in progress |
| Swords button on a board card (`combat.fight`) | as today | `openFor(card)`: unchanged |
| Combat dock (`combat.dock.label`, `combat.dock.restore`) | a fight is in progress **and** the state is `minimized` | `restore()` |

The old table panel (`cockpit-combat`) no longer exists; no selector or control renders it.

## Overlay header (fight in progress)

The controls, in order, are:

1. projector;
2. next turn;
3. end fight (confirmed);
4. hide or show the panels (H);
5. **Minimize** (`combat.minimize`), which is new;
6. **Close** (`combat.close`).

| Key or control | Effect |
| --- | --- |
| Minimize | state becomes `minimized`. The cockpit accepts input and the dock shows. |
| Close (X) | state becomes `closed`. The cockpit accepts input and no dock shows. |
| Escape | Closes the inspect card if one is open, otherwise acts as Close (unchanged). |

## Creature card (inspect)

| Trigger | Input |
| --- | --- |
| Initiative strip tile | click or tap, Enter or Space (`button`, `aria-pressed`) |
| Map token or tray chip | tap or click without moving (< 6 px, same cell), Enter or Space. The arrow keys still move the token. |
| List row | name/portrait button: click, tap, Enter or Space |
| Out-of-turn block entry | its head button |

Guarantees:

- The same trigger again, the card's close button (`combat.inspect.close`) or Escape closes the card. Focus returns to the trigger.
- The card sits next to the turn card, never in its place.
- Its content is that of the turn card, as defined in [data-model.md](../data-model.md).
- It updates live, never changes the turn and never reaches the projector.
- Accessible name of a trigger: `combat.inspect.open` with the creature's name.

## Dock

- It is one button with the swords icon, "Round N", and the name of the creature on turn.
- It has `aria-live="polite"` text for turn changes.
- It is fixed at the bottom-left of the cockpit and does not cover the chat composer.
- It is not shown when the state is `open` or `closed`, or when no fight is in progress.

## Projector fight view

| Case | Layout |
| --- | --- |
| Fight with a battle map | The map frame fits the whole screen (`100vw × 100vh` area, frame limited only by the map ratio). The order is a box `position: fixed` at the top right, at most 25% of the width and 50% of the height, translucent dark background, rows unchanged in content. |
| Rows do not fit the box | The box shows the creature on turn first, then the next ones in turn order (wrapping), plus a "+N" line (`projector.more`, with N). There is no scroll bar. |
| The map leaves a right band wide enough for the box | The frame aligns left, so the box sits in the band and covers no map. |
| Fight without a map | Unchanged: the order is centred, alone. |

New i18n key: `projector.more` (en, it).
