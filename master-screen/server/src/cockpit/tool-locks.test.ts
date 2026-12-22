import { describe, test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { COCKPIT_TOOL_NAMES } from "./tools.js";
import { TOOL_LOCKS, ToolLocks } from "./tool-locks.js";

/** A promise that the test opens by hand. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Lets pending promise callbacks run. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("TOOL_LOCKS", () => {
  test("every name of COCKPIT_TOOL_NAMES has a class, and no other key", () => {
    expect(Object.keys(TOOL_LOCKS).sort()).toEqual([...COCKPIT_TOOL_NAMES].sort());
    for (const name of COCKPIT_TOOL_NAMES) {
      expect(["none", "sheet", "table"]).toContain(TOOL_LOCKS[name]);
    }
  });

  test("the classes are those of research.md R4", () => {
    const none = [
      "search_docs", "read_doc", "plot_neighbors", "list_maps", "find_images",
      "search_music", "session_outline", "board_layout_list", "get_board",
      "find_battle_map", "open_source", "music_play", "music_stop", "combat_card_set",
    ];
    for (const name of none) expect(TOOL_LOCKS[name as keyof typeof TOOL_LOCKS]).toBe("none");
    expect(TOOL_LOCKS.sheet_create).toBe("sheet");
    expect(TOOL_LOCKS.sheet_update).toBe("sheet");
    for (const name of ["board_place", "board_undo", "board_layout", "board_layout_save", "combat_start"]) {
      expect(TOOL_LOCKS[name as keyof typeof TOOL_LOCKS]).toBe("table");
    }
  });
});

describe("ToolLocks", () => {
  test("writes of one key run in arrival order, none overlaps", async () => {
    const locks = new ToolLocks();
    const log: string[] = [];
    const first = gate();
    const a = locks.run("table:t1", async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
      return "a";
    });
    const b = locks.run("table:t1", async () => {
      log.push("b start");
      log.push("b end");
      return "b";
    });
    await tick();
    expect(log).toEqual(["a start"]);
    first.open();
    expect(await Promise.all([a, b])).toEqual(["a", "b"]);
    expect(log).toEqual(["a start", "a end", "b start", "b end"]);
  });

  test("two tables do not wait for each other", async () => {
    const locks = new ToolLocks();
    const held = gate();
    const log: string[] = [];
    const first = locks.table("t1", async () => {
      log.push("t1");
      await held.promise;
    });
    const other = locks.table("t2", async () => {
      log.push("t2");
    });
    await other;
    expect(log).toEqual(["t1", "t2"]);
    held.open();
    await first;
  });

  test("a failed task frees the lock for the next one", async () => {
    const locks = new ToolLocks();
    const failing = locks.run("k", async () => {
      throw new Error("boom");
    });
    const next = locks.run("k", async () => "ok");
    await expect(failing).rejects.toThrow("boom");
    expect(await next).toBe("ok");
  });

  test("idle keys are removed from the map", async () => {
    const locks = new ToolLocks();
    await locks.table("t1", async () => 1);
    await locks.sheet(async () => 2);
    await tick();
    expect(locks.activeKeys()).toBe(0);
  });

  test("table and sheet keys are per table and per campaign", async () => {
    const locks = new ToolLocks();
    const held = gate();
    const sheet = locks.sheet(async () => {
      await held.promise;
    });
    // The table key is not the sheet key: a table write runs while the sheet is held.
    expect(await locks.table("t1", async () => "free")).toBe("free");
    held.open();
    await sheet;
  });
});
