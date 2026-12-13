// Index of the maps and images of the campaign. A refresh runs when the archive version
// changes; when it changes the set of paths or their public-text flags (inPublicText),
// `onChange` lets the owner republish the board: a card resolved while the index was still
// empty shows as missing, and a card keeps a stale master flag otherwise.
import type { Detail, ImageAsset, MapAsset } from "./ports.js";

export function createAssetIndex(deps: {
  /** Current archive version; a new value triggers a new refresh. */
  version: () => string;
  docs: () => Iterable<Detail>;
  listMaps: (docs: Iterable<Detail>) => Promise<MapAsset[]>;
  listImages: (docs: Iterable<Detail>, maps: MapAsset[]) => Promise<ImageAsset[]>;
  /** Called after a refresh that changed the set of map or image paths or their inPublicText flags. */
  onChange: () => void;
}): { maps: () => MapAsset[]; images: () => ImageAsset[]; ready: () => Promise<void> } {
  let version = "";
  let mapValues: MapAsset[] = [];
  let imageValues: ImageAsset[] = [];
  let running: Promise<void> | undefined;
  // Key of the last successful refresh: the initial one is the key of two empty lists.
  let lastKey = keyOf([], []);

  const refresh = () => {
    const current = deps.version();
    if (version === current || running) return;
    running = deps
      .listMaps(deps.docs())
      .then(async (maps) => {
        mapValues = maps;
        version = current;
        imageValues = await deps
          .listImages(deps.docs(), maps)
          .catch(() => imageValues);
        const key = keyOf(mapValues, imageValues);
        if (key !== lastKey) {
          lastKey = key;
          deps.onChange();
        }
      })
      .catch(() => {})
      .finally(() => {
        running = undefined;
      });
  };
  refresh();

  return {
    maps: () => {
      refresh();
      return mapValues;
    },
    images: () => {
      refresh();
      return imageValues;
    },
    ready: () => running ?? Promise.resolve(),
  };
}

/**
 * Sorted entries of the maps, a separator, then sorted entries of the images. Each entry is
 * the path plus its inPublicText flag ("+" or "-"), so a flag change alone changes the key.
 */
function keyOf(
  maps: { path: string; inPublicText?: boolean }[],
  images: { path: string; inPublicText?: boolean }[],
): string {
  const entries = (items: { path: string; inPublicText?: boolean }[]) =>
    items
      .map((item) => item.path + (item.inPublicText ? "+" : "-"))
      .sort()
      .join("\n");
  return entries(maps) + "|" + entries(images);
}
