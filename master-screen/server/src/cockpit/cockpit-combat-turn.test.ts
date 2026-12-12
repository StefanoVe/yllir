import { afterEach, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CockpitStore } from "./store.js";
import { CockpitLive } from "./live.js";
import { CockpitBus } from "./bus.js";
import { fakeKindOf } from "./fake-ports.js";
import { COCKPIT_TOOL_NAMES, createCockpitTools, type ToolContext } from "./tools.js";
import { createFakeFramework } from "./test-helpers/fake-framework.js";
import type { CockpitAction } from "../../../shared/src/cockpit-types.js";
import type { CombatOp } from "../../../shared/src/types.js";

// combat.turn runs the framework's `next` exactly once per action. These tests pin that down
// on a live harness with a 4-participant fight.

const roots: string[] = [];
afterEach(async () => {
  for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function setup() {
  const root = await mkdtemp(path.join(tmpdir(), "cockpit-combat-turn-"));
  roots.push(root);
  const store = new CockpitStore(root);
  const session = await store.create({ title: "Serata", provider: "claude", model: "fake" });
  await store.appendMessage(session.id, {
    id: "dm-1",
    role: "dm",
    text: "Il gruppo entra nel porto",
    at: new Date().toISOString(),
    turnId: "t1",
    status: "complete",
  });
  const fake = createFakeFramework();
  const live = new CockpitLive(store, fake.framework);
  const run = (action: CockpitAction, groupId?: string) =>
    live.apply(session.id, action, { origin: "agent", ...(groupId ? { groupId } : {}) });
  const state = async () => (await live.hydrate(await store.get(session.id))).state;

  // Every framework combat call is recorded here; `next` calls can be answered by the test.
  const ops: CombatOp[] = [];
  const combat = fake.framework.combat;
  const real = combat.apply;
  const answer = { next: null as null | { ok: false; error: { code: string; message: string } } };
  combat.apply = async (op: CombatOp) => {
    ops.push(op);
    if (op.op === "next" && answer.next) return answer.next;
    return real(op);
  };
  // Calls a cockpit tool (the chat's combat_turn, for example) on the same store and live layer.
  const tool = async (name: string, args: Record<string, unknown>) => {
    const context: ToolContext = {
      sessionId: session.id,
      turnId: "turn-1",
      tools: COCKPIT_TOOL_NAMES,
      onActivity: () => {},
      setGroupId() {},
    };
    const deps = {
      store,
      archive: { docs: new Map(), search: () => ({ hits: [], total: 0 }) },
      maps: () => [],
      tracks: new Map(),
      getPlotGraph: () => ({ source: "", nodes: [], groups: [], edges: [], unresolved: [] }),
      resolve: {},
      bus: new CockpitBus(10),
      music: {},
      categories: {
        kindOf: fakeKindOf,
        folderFor: () => "NPCs",
        playersFolder: () => "Players",
      },
      live,
    } as never;
    const found = createCockpitTools(deps).find((item) => item.name === name)!;
    return found.handler(args, context);
  };
  return { session, store, fake, live, run, state, ops, answer, tool };
}

async function startFight(h: Awaited<ReturnType<typeof setup>>) {
  await h.run({
    type: "combat.start",
    title: "Porto",
    participants: [
      { name: "Ada", kind: "pc", initiative: 20, conditions: [] },
      { name: "Guardia", kind: "enemy", initiative: 15, hp: 20, maxHp: 20, conditions: [] },
      { name: "Bea", kind: "pc", initiative: 10, conditions: [] },
      { name: "Ombra", kind: "enemy", initiative: 5, hp: 8, maxHp: 8, conditions: [] },
    ],
  });
  const combat = (await h.state()).combat!;
  // Participants come in initiative order: the first one is up.
  return combat.participants.map((p) => p.id);
}

test("combat.turn to the participant 3 places after the active one calls the framework next exactly once", async () => {
  const h = await setup();
  const order = await startFight(h);
  // Right after combat.start nobody is up: the first turn starts on the master's next.
  expect((await h.state()).combat!.activeId).toBe(null);
  await h.run({ type: "combat.turn", activeId: null });
  // Read the active participant from the state instead of assuming it is order[0].
  const activeId = (await h.state()).combat!.activeId!;
  const index = order.indexOf(activeId);
  expect(index).toBeGreaterThanOrEqual(0);
  const target = order[(index + 3) % order.length]!;
  h.ops.length = 0;

  await h.run({ type: "combat.turn", activeId: target });

  const nexts = h.ops.filter((op) => op.op === "next");
  expect(nexts).toHaveLength(1);
  expect(nexts[0]).toMatchObject({ op: "next", id: target });
});

test("combat.turn with activeId null runs the framework next exactly once and does not throw", async () => {
  const h = await setup();
  await startFight(h);
  h.ops.length = 0;

  await h.run({ type: "combat.turn", activeId: null });

  const nexts = h.ops.filter((op) => op.op === "next");
  expect(nexts).toHaveLength(1);
  // Without an active id the op carries no id.
  expect(nexts[0]).toEqual({ op: "next" });
});

test("a refused next (wrong-side) rejects combat.turn with 409 and the framework message, and leaves the combat unchanged", async () => {
  const h = await setup();
  const order = await startFight(h);
  const before = JSON.stringify((await h.state()).combat);
  h.answer.next = { ok: false, error: { code: "wrong-side", message: "it is the turn of the enemies" } };

  await expect(h.run({ type: "combat.turn", activeId: order[1]! })).rejects.toMatchObject({
    status: 409,
    message: "it is the turn of the enemies",
    code: "wrong-side",
  });
  expect(JSON.stringify((await h.state()).combat)).toBe(before);
});

test("a refused next (no-turns-left) rejects combat.turn with 409 and its code, and leaves the combat unchanged", async () => {
  const h = await setup();
  const order = await startFight(h);
  const before = JSON.stringify((await h.state()).combat);
  h.answer.next = { ok: false, error: { code: "no-turns-left", message: "this combatant has no turns left" } };

  await expect(h.run({ type: "combat.turn", activeId: order[2]! })).rejects.toMatchObject({
    status: 409,
    message: "this combatant has no turns left",
    code: "no-turns-left",
  });
  expect(JSON.stringify((await h.state()).combat)).toBe(before);
});

/** The part of the combat state the two paths are compared on. */
const turnOf = async (h: Awaited<ReturnType<typeof setup>>) => {
  const combat = (await h.state()).combat!;
  return { activeId: combat.activeId, round: combat.round };
};

test("combat_turn with activeId null and the button path leave the same combat state, turn after turn", async () => {
  const viaTool = await setup();
  await startFight(viaTool);
  const viaButton = await setup();
  await startFight(viaButton);

  // Nine turns on four participants wrap the order at least twice, so the rounds move too.
  for (let step = 0; step < 9; step++) {
    const result = await viaTool.tool("combat_turn", { activeId: null });
    expect(result.isError).toBeUndefined();
    await viaButton.run({ type: "combat.turn", activeId: null });
    expect(await turnOf(viaTool)).toEqual(await turnOf(viaButton));
  }
  expect((await turnOf(viaTool)).round).toBeGreaterThan(1);
});

test("fifty combat.turn actions with activeId null never raise the round by more than one between presses", async () => {
  const h = await setup();
  await startFight(h);
  h.ops.length = 0;
  let previous = (await h.state()).combat!.round;
  for (let press = 1; press <= 50; press++) {
    await h.run({ type: "combat.turn", activeId: null });
    const round = (await h.state()).combat!.round;
    expect(round - previous).toBeLessThanOrEqual(1);
    previous = round;
  }
  expect(h.ops.filter((op) => op.op === "next")).toHaveLength(50);
});

test("a fight saved at round 3, turn 1 reads back as round 3 with the participant at order[1] up", async () => {
  const h = await setup();
  await startFight(h);
  const saved = h.fake.combat!;
  h.fake.combat = { ...saved, round: 3, turn: 1 };
  const combat = (await h.state()).combat!;
  expect(combat.round).toBe(3);
  expect(combat.activeId).toBe(saved.order[1]);
});
