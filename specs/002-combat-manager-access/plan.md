# Implementation Plan: Combat Manager Access, Creature Cards and Projector Map

**Branch**: `main` (no feature branch) | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md) | **Issue**: StefanoVe/yllir#149

**Input**: Feature specification from `specs/002-combat-manager-access/spec.md`

## Summary

Client-only change to the master screen combat view (`master-screen/client/src/app/cockpit/`) and to the projector fight view (`master-screen/client/src/app/projector/`). The server, the shared types (the projected combat payload included) and the framework skills are not touched.

1. **One way into the fight.** The board header "Combat" button opens the current combat overlay through `CombatOverlayService`, instead of toggling the old table panel. The old `CombatView` (`cockpit/board/combat.*`) and its auto-open logic in `board.ts` are removed (research R1).
2. **Three display states.** `CombatOverlayService` moves from a boolean `open` to `open | minimized | closed`. `open` stays as a derived signal, so existing readers keep working. "Minimize" and "Close" are separate header buttons; Escape keeps closing (R2).
3. **Combat dock.** A new small component, shown on the cockpit only while the fight is minimized, gives the round and who is on turn. One click restores the overlay. The HUD panels survive because the overlay component and its `CombatHud` stay mounted (R3).
4. **Creature card for anyone.** The HUD gains an "inspect" slot: selecting a combatant from the initiative strip, a map token, a list row or the out-of-turn block opens its card next to the turn card. The card is the existing turn panel card, reused through an `inspect` mode, so its content and look do not change (author decision Q1; R4, R5).
5. **Projector: map on the whole screen.** With a battle map, the projector fight view drops the side column: the map frame fits the whole screen, and the initiative order becomes a small translucent box fixed at the top right, over the map. It shows a window of rows starting at the creature on turn when they do not fit. Without a map, the centred order is unchanged (R8).

## Technical Context

**Language/Version**: TypeScript, Angular 21 (standalone components, signals), as in the rest of `master-screen/client`.

**Primary Dependencies**: existing only. These are `CombatOverlayService`, `OverlayService`, `CombatHud`, `TurnPanel`, `BattleBoard`, `CombatantChip`, `CombatantRow`, `BattleApi` (stats cache), `I18n` (`i18n/en.ts`, `i18n/it.ts`) and `CockpitService` (session and combat state). No new packages.

**Storage**: none new. The display state lives in memory and does not survive a reload (spec Assumptions). `CombatHud` still stores only `hidden`.

**Testing**: `npm run test:unit` in `master-screen/client` (Angular unit tests, `*.spec.ts` next to each file), plus the manual checks of [quickstart.md](quickstart.md) on the master screen preview at wide, medium and narrow widths.

**Target Platform**: the master screen in a desktop or tablet browser (Chrome, Safari, Firefox), from 360 px to wide screens.

**Project Type**: web application. This plan touches only the client of the master screen.

**Performance Goals**: opening a creature card takes one action and no wait when its stats are already cached. When they are not, the card shows the existing loading state. Restoring from the dock is instant, with no reload of the battle view beyond what opening already does.

**Constraints**:

- On the projector only the fight layout changes (Story 4); the master-screen changes never reach it.
- Master-only text stays on the master screen.
- Player character sheets are never loaded.
- New labels exist in every language file.
- Keyboard, touch and pointer all work.

**Scale/Scope**: about 13 files changed, 1 new component plus its spec, and 3 files deleted (`board/combat.{ts,html,css}`).

## Constitution Check

`.specify/memory/constitution.md` is still the unfilled template, so the gates come from the binding rules in `CLAUDE.md`.

| Gate (CLAUDE.md) | Status | How |
| --- | --- | --- |
| Single source of truth, YAGNI | ✅ | One combat view (the old panel goes). One card (turn panel reused, not copied). No persisted display state. |
| Three layers; core knows no system | ✅ | Master screen client only; no skill or adapter changes. |
| Master-only notes never leave | ✅ | The card shows what the turn card already shows on the master screen. Nothing new goes to the projector. |
| Language split | ✅ | Code in English; labels in `i18n/en.ts` and `i18n/it.ts`. |
| Master screen frontend rule | ✅ | Every executor brief that writes UI loads `frontend-design` and `dashboard-design:dashboard-design`. |
| Executors: Haiku, disjoint files | ✅ | Work units below write disjoint files. |
| Versioning | ✅ | `master-screen/VERSION` gets a minor bump. The same version and release URL go in `yllir/master-screen.json`, `yllir/.claude-plugin/plugin.json` gets a patch bump, and `yllir/news/<version>.md` is added, all in one commit. |
| Design from scratch | ✅ | No external code. |

**Post-design re-check:** still all ✅. Nothing is open before `/speckit-tasks`.

## Project Structure

### Documentation (this feature)

```text
specs/002-combat-manager-access/
├── spec.md
├── plan.md              # this file
├── research.md          # R1–R7
├── data-model.md        # display state, selection
├── quickstart.md        # manual and unit validation
├── contracts/
│   └── ui-contract.md   # controls, keys, states of the combat UI
└── checklists/requirements.md
```

### Source Code (repository root)

```text
master-screen/client/src/app/
├── cockpit/
│   ├── cockpit.html                      # + <cockpit-combat-dock />
│   ├── board/
│   │   ├── board.ts / board.html         # "Combat" pill → overlay restore; 'combat' panel removed
│   │   └── combat.{ts,html,css}          # DELETED (old table panel)
│   └── combat/
│       ├── combat-overlay.service.ts     # state open|minimized|closed, minimize(), restore(), sync rules
│       ├── combat-overlay.{ts,html,css}  # Minimize + Close buttons; inspect slot; Escape order; selection wiring
│       ├── combat-hud.service.ts         # inspectId signal, inspect()/clearInspect(), narrow-screen exclusivity
│       ├── combat-dock.{ts,html,css}     # NEW: minimized indicator
│       ├── turn-panel.{ts,html}          # inspect mode (all action scopes, name title, no others block); "others" heads selectable
│       ├── battle-board.{ts,html}        # tap on a token / Enter → select output
│       ├── combatant-chip.ts             # unchanged hover tooltip (kept as quick glance)
│       └── combatant-row.{ts,html}       # name/portrait button → select output
├── projector/
│   ├── projector-page.{html,css}         # map full screen; order as fixed corner box with a row window
│   └── projector-page.ts                 # visibleOrder computed (window from the creature on turn)
└── i18n/en.ts, i18n/it.ts                # new combat.* labels
```

**Structure Decision**: everything stays in the existing `cockpit/combat/` folder. The only new component is the dock.

## Work units (for `/speckit-tasks`, Haiku executors, disjoint files)

| # | Unit | Files | Depends on |
| --- | --- | --- | --- |
| U1 | Display state | `combat-overlay.service.ts` + spec | — |
| U2 | Board entry, old panel removed | `board/board.ts`, `board/board.html`, `board/combat.*` (delete), board CSS if needed | U1 |
| U3 | Dock | `combat-dock.*` (new) + spec, `cockpit.html` | U1 |
| U4 | HUD selection state | `combat-hud.service.ts` + spec | — |
| U5 | Turn panel inspect mode | `turn-panel.ts/html/css` + spec | — |
| U6 | Select from map and list | `battle-board.ts/html`, `combatant-row.ts/html` + specs | — |
| U7 | Overlay wiring | `combat-overlay.ts/html/css` + spec | U1, U4, U5, U6 |
| U8 | Labels | `i18n/en.ts`, `i18n/it.ts` (and `parts/` if combat labels live there) | — (keys listed in the contract) |
| U10 | Projector order box | `projector/projector-page.{ts,html,css}` + spec | — |
| U9 | Versions and news | `master-screen/VERSION`, `yllir/master-screen.json`, `yllir/.claude-plugin/plugin.json`, `yllir/news/<v>.md` | all |

## Complexity Tracking

No violations.
