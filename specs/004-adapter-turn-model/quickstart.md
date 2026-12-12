# Quickstart: validate turn model

1. Framework: `find yllir -name '*.test.mjs' -path '*systems*' -o -name 'adapter.test.mjs' | xargs node --test` (declared model matches `advanceTurn`; `turn_order` validated).
2. Server: master-screen server tests for `combat.turn`: adapter `next` called once per action; refusals map to 409 with plain text.
3. Client: specs for the next button (no computed id in initiative, choice in alternating) and the "not started" state.
4. By hand (Fabula Ultima test campaign): start a fight, check "not started", press next, choose a hero, then an enemy, press 50 times: round never jumps (issue showed 27); projector shows the same round.
5. By hand (D&D 2024): N presses with K combatants give round `1 + floor((N-1)/K)`.
6. Campaign with `adapter: none`: plain initiative order.
