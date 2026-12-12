# Feature Specification: Combat turns and rounds follow the game system's turn model

**Feature Branch**: `main` (no feature branch; spec directory is `specs/004-adapter-turn-model`)

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "151" (GitHub issue StefanoVe/yllir#151, "Combat turns and rounds follow the adapter's turn model (master screen next button counts rounds wrong)", with the author's answers of 2026-12-12)

## User Scenarios & Testing *(mandatory)*

### User Story 1 - The round counter is the real one (Priority: P1)

A master runs a fight in a game system where the sides alternate (Fabula Ultima). They press "next turn" a few times. The round shown on the master screen and on the projector is the round the game system's rules say it is, not a number inflated by the screen.

**Why this priority**: This is the reported bug. After a few presses the fight showed round 27. A wrong round makes the fight unusable for any system whose turns are not a fixed order.

**Independent Test**: Start a fight in an alternating-sides system, press "next turn" N times, compare the round shown with the round saved in the fight state. Delivers a trustworthy counter even before any other story.

**Acceptance Scenarios**:

1. **Given** a fight in an alternating-sides system, **When** the master presses "next turn" once, **Then** the system's own rules advance the fight by exactly one step and the round shown is the one the fight state holds.
2. **Given** a fight in a fixed-order system with K living combatants, **When** the master presses "next turn" N times (N ≥ 1), **Then** the round shown is `1 + floor((N-1)/K)`, with defeated creatures skipped as the system says.
3. **Given** any running fight, **When** the master screen and the projector are both open, **Then** both show the same round, equal to the one in the fight state.

---

### User Story 2 - The master chooses who acts when the system lets the side choose (Priority: P2)

In a system where the side decides who acts next, the master picks the acting creature among those the system allows. The screen sends that choice once and the system accepts it or refuses it in plain words.

**Why this priority**: Without it, alternating-sides systems cannot be played as written. It depends on story 1 (a single, system-driven step per action).

**Independent Test**: In an alternating-sides fight, choose a hero, then an enemy, then try a hero again when it is the enemies' turn; the first two are accepted, the third is refused with a plain message.

**Acceptance Scenarios**:

1. **Given** an alternating-sides fight, **When** the master chooses an allowed combatant to act, **Then** that combatant becomes the acting one with a single step of the system's rules.
2. **Given** it is the other side's turn or the chosen combatant has no turns left, **When** the master chooses it, **Then** the choice is refused and the screen shows the reason in plain words, not a code.
3. **Given** a combatant with 2 turns in a round, **When** the master lets it act twice, **Then** it acts twice in that round and the round goes up only when nobody can act.

---

### User Story 3 - A fixed-order system offers only "next" (Priority: P2)

In a fixed-order system the master only presses "next turn"; no choice of who acts is offered. A fight with no game system rules keeps the plain initiative order.

**Why this priority**: It keeps today's behavior where it was already right and prevents offering choices the system does not allow.

**Independent Test**: Open a fixed-order fight and confirm no "who acts" choice appears and "next" sends no chosen creature; open a no-system fight and confirm the plain initiative order.

**Acceptance Scenarios**:

1. **Given** a fixed-order system, **When** the master looks at the turn controls, **Then** only "next turn" is offered.
2. **Given** a campaign with no game system, **When** the master opens the turn controls, **Then** only "next turn" is offered and no choice appears.

---

### User Story 4 - The first turn starts when the master presses "next" (Priority: P3)

A fight that has just started shows that no turn has begun yet. The first turn starts when the master presses "next" (decided by the author, 2026-12-12); in an alternating-sides system the master picks the side that starts.

**Why this priority**: It removes the confusing "Round 0" without changing when play begins.

**Independent Test**: Start a fight and check the display before the first press, then press once and check the first turn and round 1.

**Acceptance Scenarios**:

1. **Given** a fight just started, **When** nothing was pressed yet, **Then** the screen does not show "Round 0" but a clear "not started" state.
2. **Given** that state, **When** the master presses "next" (or, in an alternating-sides system, chooses the starting side), **Then** the first turn of round 1 begins.

---

### User Story 5 - The combat assistant follows the same rules (Priority: P3)

When the master asks the combat chat assistant to advance the turn, it advances it exactly as the "next turn" button does.

**Why this priority**: Two paths to the same action must not disagree.

**Independent Test**: Ask the assistant to move to the next turn in each system and compare the resulting fight state with a button press.

**Acceptance Scenarios**:

1. **Given** a running fight, **When** the assistant advances the turn, **Then** the resulting turn and round equal those of one button press.

---

### Edge Cases

- Every combatant of one side is defeated in an alternating-sides fight: the system decides what is allowed; the screen shows its answer.
- A creature is defeated while it is the acting one: the next step follows the system's rules for skipping.
- A system that declares no turn model, or an unknown value: the screen falls back to the plain initiative order and shows no choice.
- The master presses "next" twice quickly: each press is one step of the system, never more.
- A fight saved before this change is reopened: its saved round and turn are kept as they are.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Each game system MUST declare its turn model, either fixed initiative order or alternating sides, in its own definition, and the check that the declaration matches its turn logic MUST exist.
- **FR-002**: The master screen MUST learn the declared turn model from the game system's rules it already reads.
- **FR-003**: One press of "next turn" MUST cause exactly one step of the game system's own turn logic, never more.
- **FR-004**: The round shown on the master screen and on the projector MUST always be the round held by the fight state, never computed by the screen.
- **FR-005**: In a fixed-order model the screen MUST offer only "next turn" and MUST NOT send a chosen creature.
- **FR-006**: In an alternating-sides model, when the fight has no initiative, the master MUST be able to choose who acts among the combatants the system allows, and the choice MUST be sent as a single step. When any combatant has an initiative, the order decides and no choice is offered (author decision 2026-12-12).
- **FR-007**: When the system refuses a choice (wrong side, no turns left), the screen MUST show the reason in plain words.
- **FR-008**: A fight that has not had its first turn MUST show a "not started" state instead of "Round 0"; the first turn MUST begin only when the master presses "next" or, in an alternating-sides system, chooses the starting side.
- **FR-009**: A campaign with no game system MUST offer only "next turn" (the rules answer `initiative`). No fallback order is built: without a game system the combat tracker does not run (author decision 2026-12-12, issue #151 comment).
- **FR-010**: The combat chat assistant's turn action MUST follow the same rule as the button.
- **FR-011**: Fights saved before the change MUST keep their round and turn unchanged.

### Key Entities

- **Turn model**: how a game system advances turns (fixed initiative order, or alternating sides where the side chooses who acts); declared by the system, enforced by its turn logic.
- **Fight state**: the saved record of the active combatant, the round and each combatant's turns left; the only source of the round shown.
- **Turn step**: one advance of the fight by the game system's turn logic, with an optional chosen combatant.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a fixed-order fight, after N presses with K living combatants the round shown equals `1 + floor((N-1)/K)` in 100% of tested cases.
- **SC-002**: In an alternating-sides fight, presses alternate between heroes and enemies, the round goes up only when nobody can act, and a combatant with 2 turns acts twice per round, in 100% of tested cases.
- **SC-003**: The master screen and the projector show the same round as the fight state in 100% of tested cases.
- **SC-004**: Fifty consecutive presses never raise the round by more than the game system's rules allow (the reported case of round 27 after a few presses does not occur).
- **SC-005**: A refused choice always shows a message in the master's language, with no technical code visible.
- **SC-006**: A campaign with no game system still answers `initiative` to the rules request and shows no choice, and every existing test keeps passing.

## Assumptions

- The master's language and plain-words rule already apply to every message on the master screen.
- The two existing game systems (D&D 2024: fixed order; Fabula Ultima: alternating sides) are the only ones covered; a future system declares its model the same way.
- The turn logic of each game system already exists and is correct; the work is to make the screen use it once per press and show its result.
- Decided by the author (2026-12-12): the game system defines how turns and rounds count, and the first turn starts when the master presses "next".
- Decided by the developer (2026-12-12): the model is a declared field of each game system (`initiative` or `alternating-sides`), with the logic staying in the system's own turn code.
- Fights saved before the change are not migrated.
