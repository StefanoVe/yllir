# Plot fixture: seasons

Synthetic campaign «Le stagioni di Brenna» (Italian) for the plot checks of the engine (`yllir/scripts/lib/plot/plot-map.mjs`). It tests a hierarchical plot: chapters inside season folders, with a season main file that sets a prerequisite for the whole season. All names are invented and no game system is used.

- `campaign/` is the only folder an agent may read. The offline test copies it to a temporary folder; it is never written.
- `key.yaml` sits beside `campaign/`. It has two sections:
  - `hierarchical`: what the engine reports on the fixture as it is. The engine reads the hierarchy.
  - `intended_flat`: what the same content must report when flattened to `Stagioni/Capitolo N/` with no season main files. It is a regression check: the seeded traps are the same, with a single arc.
- The test is `testbench/runners/plot-structures.test.mjs`.

## Shape

- Plot folder `Stagioni`, with `Stagione 1/Capitolo 1/Capitolo 1.md`, `Stagione 1/Capitolo 2/...`, `Stagione 2/Capitolo 3/...`, `Stagione 2/Capitolo 4/...`.
- Stagione 1 has no main file. Stagione 2 has the group main file `Stagione 2/Stagione 2.md`, with `depends_on: [brenna-capitolo-2]`, which applies to every chapter of the season.
- Scenes of chapter 4 in `Stagione 2/Capitolo 4/Eventi/`.
- Chronicle `Cronaca/2026-11-15.md` with `played: [brenna-capitolo-1, brenna-capitolo-3]`.

## Traps

1. Rejoin across seasons: chapter 3 (season 2) depends on chapter 1 and chapter 2 (season 1).
2. Played before a prerequisite: the chronicle says chapter 3 is played, but chapter 2 is not.
3. Event cycle: scene A of chapter 4 depends on scene B, and scene B depends on scene A.
4. Group prerequisite: the `depends_on` of the season main file applies to every chapter of Stagione 2. So chapter 4 is waiting, although chapter 3 is played and chapter 4's own `depends_on` (chapter 3) is met.

## Findings

The engine reads the hierarchy. Its output on the fixture as it is (`hierarchical`):

- Arcs: the season folder is the arc of its chapters. `Stagione 1` holds chapters 1 and 2, next number 3. `Stagione 2` holds chapters 3 and 4, next number 5.
- Legacy layout: none. The four chapters are sessions. `unlinked`: none.
- Played ids are recognised: `brenna-capitolo-1` and `brenna-capitolo-3` are read from the chronicle.
- Statuses: chapter 1 played, chapter 2 ready, chapter 3 played, chapter 4 waiting.
- Each session carries `group` and `group_depends_on`, and keeps its own `depends_on`. Chapter 3 has its own `depends_on` (chapters 1 and 2) and the group adds chapter 2. Chapter 4 has its own `depends_on` (chapter 3) and the group adds chapter 2.
- Errors:
  - `event-cycle` at `Stagioni/Stagione 2/Capitolo 4/Eventi/A Il disgelo.md` (both scenes named).
  - `played-before-prerequisite` at `Stagioni/Stagione 2/Capitolo 3/Capitolo 3.md`, naming `brenna-capitolo-2` only.
- The events folder name is fixed: `Eventi` or `Events`, no other name is read.
- FINDING: a cycle between two scenes counts as a link for the `unlinked` rule (the rule only asks that some scene depends on another scene of the same session). So chapter 4 is not reported as unlinked, and the `event-cycle` is the only report.
- FINDING: the `played-before-prerequisite` message names only the unplayed prerequisite, not the chapter that was played too early.

The flat copy (`intended_flat`) is built by the test in a temporary folder, without the season main files. Its expected output is the same traps in one arc: statuses chapters 1 and 3 played, chapters 2 and 4 ready, arc order 1 to 4, next number 5, the same two errors.

## Main files

The chapter main files are in the derived form the engine writes at every save (`renderSessionMap` in `yllir/scripts/lib/plot/session-map.mjs`). The prose they had is gone, except the line that matters for the rejoin trap:

- Chapter 3: «Il consiglio di Brenna decide chi deve partire per il passo, con le prove dei due autunni.» The chapter rejoins the two autumns of season 1.

## Not run

- The paid agent case `plot/seasons-next` has not been run.
