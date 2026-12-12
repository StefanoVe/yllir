# Implementation Plan: Combat turns and rounds follow the game system's turn model

**Branch**: `main` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/004-adapter-turn-model/spec.md` (issue StefanoVe/yllir#151)

## Summary

Each game system declares `turn_order` (`initiative` | `alternating-sides`) in `adapter.yaml`; its `encounter.mjs` keeps the logic. The master screen server stops looping `next` to reach a requested id: `combat.turn` runs the adapter's `next` exactly once (with an id only in the alternating-sides model). The rules endpoint exposes the model and, for alternating sides, who may act now. The client sends no computed id in the initiative model, offers a choice in the other, and never computes the round. A fight at round 0 shows "not started".

## Technical Context

**Language/Version**: Node.js ESM (`.mjs`) for the framework; TypeScript for the master screen (server Express, client Angular)

**Primary Dependencies**: none new

**Storage**: the fight state file written by the combat tracker (`combat.json`); no format change

**Testing**: `node --test` (adapter, combat-store), the master screen's server tests and client specs

**Target Platform**: local master screen and projector, Claude Code plugin

**Project Type**: framework scripts plus web app (server, client, shared types)

**Performance Goals**: one adapter step per press

**Constraints**: the screen never computes the round; messages to the master in plain words; framework text in English, master screen UI through i18n (it, en)

**Scale/Scope**: 2 adapters, 1 endpoint field, 1 server action, 1 client control, 1 assistant tool

## Constitution Check

`.specify/memory/constitution.md` is the unfilled template: no gates. The repo rules in `CLAUDE.md` apply and pass: one source of truth (the adapter owns turn logic), deterministic scripts do the mechanics, tests next to the touched scripts, framework version bump, master screen version bump and pin in `yllir/master-screen.json`, news file. Re-checked after design: no violation.

## Project Structure

### Documentation (this feature)

```text
specs/004-adapter-turn-model/
├── spec.md
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/turn-contract.md
└── checklists/requirements.md
```

### Source Code (touched)

```text
yllir/modules/systems/dnd-2024/adapter.yaml          # turn_order: initiative
yllir/modules/systems/fabula-ultima/adapter.yaml     # turn_order: alternating-sides
yllir/modules/systems/*/encounter.mjs                # new export actors(adapter, state) (alternating only needs it)
yllir/modules/systems/*/encounter.test.mjs           # declared model matches advanceTurn
yllir/scripts/lib/adapter.mjs (+ test)               # allow and validate turn_order
master-screen/shared/src/types.ts                    # CombatRules.turnOrder
master-screen/shared/src/cockpit-types.ts            # Combat.actors?
master-screen/server/src/cockpit-host/battle.ts      # rules() exposes the model
master-screen/server/src/cockpit/live.ts             # combat.turn: one step, no loop
master-screen/server/src/cockpit/tools.ts            # combat_turn description and shape
master-screen/client/src/app/cockpit/combat/*        # next button, choice, "not started"
master-screen/client/src/app/projector/*             # round / not started
master-screen/client/src/app/i18n/parts/combat.*.ts  # messages
master-screen/API.md                                  # contract
```

**Structure Decision**: keep logic in the adapter; the server is a thin pass-through; the client renders what it is given.

## Phase 0 and 1

See [research.md](research.md), [data-model.md](data-model.md), [contracts/turn-contract.md](contracts/turn-contract.md), [quickstart.md](quickstart.md).

## Complexity Tracking

No violations to justify.
