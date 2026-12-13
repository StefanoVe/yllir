import type { CockpitCategories, CockpitKind, MapAsset } from "./ports.js";
import type { ModuleKind, ModuleRef } from "../../../shared/src/cockpit-types.js";

export interface CardKindDeps {
  categories: Pick<CockpitCategories, "kindOf">;
  maps: () => Pick<MapAsset, "path" | "category">[];
}

const DOC_KIND: Record<CockpitKind, ModuleKind> = {
  npc: "npc",
  enemy: "enemy",
  item: "item",
  location: "location",
  lore: "lore",
  pc: "pc",
  plot: "plot",
  session: "plot",
  other: "plot",
};

/** The card kind the server gives a card, whoever placed it: the master or the agent. */
export function cardKindFor(kind: ModuleKind, ref: ModuleRef, deps: CardKindDeps): ModuleKind {
  if (ref.type === "doc") return DOC_KIND[deps.categories.kindOf(ref.path)];
  if (ref.type === "asset") {
    const asset = deps.maps().find((map) => map.path === ref.path);
    return asset?.category === "Battlemap" ? "battlemap" : "map";
  }
  return kind;
}
