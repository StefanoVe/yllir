import type { ModuleKind } from "@shared/cockpit-types";
import type { TranslationKey } from "../../i18n";

/** Where the picker takes the content of a kind from. */
export type AddSource = "doc" | "music" | "archive";

/** One kind of card the master can add from the board toolbar. */
export interface AddKind {
  kind: Exclude<ModuleKind, "note">;
  source: AddSource;
  /** Always visible in the toolbar; the others are in the "more kinds" menu. */
  visible: boolean;
  label: TranslationKey;
}

/** The kinds of the toolbar: visible ones first, then the menu, in this order. Icons come from MODULE_KINDS. */
export const ADD_KINDS: readonly AddKind[] = [
  { kind: "enemy", source: "doc", visible: true, label: "boardManual.addCreature" },
  { kind: "npc", source: "doc", visible: true, label: "boardManual.addCharacter" },
  { kind: "location", source: "doc", visible: true, label: "boardManual.addPlace" },
  { kind: "music", source: "music", visible: true, label: "boardManual.addMusic" },
  { kind: "pc", source: "doc", visible: false, label: "boardManual.addPc" },
  { kind: "item", source: "doc", visible: false, label: "boardManual.addItem" },
  { kind: "lore", source: "doc", visible: false, label: "boardManual.addLore" },
  { kind: "plot", source: "doc", visible: false, label: "boardManual.addPlot" },
  { kind: "map", source: "archive", visible: false, label: "boardManual.addMap" },
  { kind: "battlemap", source: "archive", visible: false, label: "boardManual.addBattlemap" },
  { kind: "image", source: "archive", visible: false, label: "boardManual.addArchiveImage" },
];

/** What the add picker shows: documents (of one kind, or all), music, or archive images of one kind. */
export type AddMode =
  | { source: "doc"; kind?: ModuleKind }
  | { source: "music" }
  | { source: "archive"; kind: "map" | "battlemap" | "image" };

/** The picker mode of a toolbar kind. */
export function addModeFor(entry: AddKind): AddMode {
  if (entry.source === "music") return { source: "music" };
  if (entry.source === "archive")
    return { source: "archive", kind: entry.kind as "map" | "battlemap" | "image" };
  return { source: "doc", kind: entry.kind };
}
