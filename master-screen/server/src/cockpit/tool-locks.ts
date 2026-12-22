import type { COCKPIT_TOOL_NAMES } from "./tools.js";

/**
 * How a tool call waits for the others (research.md R4):
 * none = runs at once; sheet = one per campaign; table = one per table, in arrival order.
 */
export type LockClass = "none" | "sheet" | "table";

/** The class of every tool. Written out in full: a new tool without a class does not compile. */
export const TOOL_LOCKS: Record<(typeof COCKPIT_TOOL_NAMES)[number], LockClass> = {
  search_docs: "none",
  read_doc: "none",
  plot_neighbors: "none",
  list_maps: "none",
  find_images: "none",
  search_music: "none",
  session_outline: "none",
  board_stage: "table",
  board_place: "table",
  sheet_create: "sheet",
  sheet_update: "sheet",
  board_remove: "table",
  board_highlight: "table",
  board_pin: "table",
  board_frame: "table",
  board_link: "table",
  board_arrange: "table",
  board_layout: "table",
  board_offset: "table",
  board_align: "table",
  board_distribute: "table",
  board_undo: "table",
  board_layout_save: "table",
  board_layout_list: "none",
  board_layout_restore: "table",
  board_move: "table",
  board_reorder: "table",
  board_position: "table",
  get_board: "none",
  scene_set: "table",
  ledger_note: "table",
  ledger_update: "table",
  ledger_remove: "table",
  combat_start: "table",
  combat_add: "table",
  combat_update: "table",
  combat_remove: "table",
  combat_turn: "table",
  combat_notes: "table",
  combat_end: "table",
  combat_condition: "table",
  find_battle_map: "none",
  battle_map_set: "table",
  battle_move: "table",
  combat_card_set: "none",
  music_play: "none",
  music_stop: "none",
  open_source: "none",
};

/**
 * Keyed queues: tasks of one key run one after the other, in arrival order.
 * A failed task does not block the next one, and an idle key is dropped from the map.
 */
export class ToolLocks {
  private tails = new Map<string, Promise<void>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(fn);
    // The tail never rejects, so one failed task does not stop the queue.
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }

  /** Writes of one table, in arrival order. */
  table<T>(tableId: string, fn: () => Promise<T>): Promise<T> {
    return this.run(`table:${tableId}`, fn);
  }

  /** Sheet saves of the campaign: one at a time, the whole call. */
  sheet<T>(fn: () => Promise<T>): Promise<T> {
    return this.run("sheet", fn);
  }

  /** Number of keys with a task queued or running (for tests). */
  activeKeys(): number {
    return this.tails.size;
  }
}
