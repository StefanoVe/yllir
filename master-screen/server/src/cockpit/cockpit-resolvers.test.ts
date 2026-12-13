import { test } from "node:test";
import { expect } from "./test-helpers/expect.js";
import { createResolver } from "./resolvers.js";
import type { BoardModule } from "../../../shared/src/cockpit-types.js";
import type { Detail, ImageAsset, MapAsset } from "./ports.js";
import type { MusicTrack } from "./ports.js";
import { addressableBlocks, blockFingerprint, partsForView, renderParts } from "../docs/markdown.js";

function doc(path: string, raw: string, extra: Partial<Detail> = {}): Detail {
  return {
    path,
    title: path.split("/").at(-1)!.replace(".md", ""),
    category: path.split("/")[0]!,
    area: "Shuren",
    scope: "Campagna",
    master: false,
    raw,
    html: "",
    headings: [
      { id: "intro", title: "Introduzione", line: 1 },
      { id: "scena", title: "Scena", line: 8 },
      { id: "dopo", title: "Dopo", line: 14 },
    ],
    ...extra,
  };
}
const module = (
  kind: BoardModule["kind"],
  ref: BoardModule["ref"],
): BoardModule => ({
  id: "m",
  kind,
  ref,
  pinned: false,
  reason: "r",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  addedBy: "agent",
  addedAt: "",
  updatedAt: "",
});
test("risolve documento, sezione, ancora assente e carta item", () => {
  const document = doc(
    "Enemies/Shuren/Custode.md",
    "# Custode\nPrima descrizione.\n\n**CA** 15\n**PF** 27\n**GS** 2\n\n## Scena\nQui combatte.\n\n### Dettaglio\nCorpo annidato.\n\n## Dopo\nNon incluso.",
    { card: "Items/Shuren/img/carta-thumbnail.png" },
  );
  const item = {
    ...document,
    path: "Items/Shuren/Lettera.md",
    category: "Items",
    card: "Items/Shuren/img/lettera-thumbnail.png",
  };
  const resolver = createResolver({
    archive: {
      docs: new Map([
        [document.path, document],
        [item.path, item],
      ]),
    },
    maps: () => [],
    tracks: new Map(),
  });
  expect(
    resolver(module("enemy", { type: "doc", path: document.path })),
  ).toMatchObject({
    title: "Custode",
    subtitle: "Shuren · Enemies",
    summary: "Prima descrizione.",
    image: "/api/file?path=Items%2FShuren%2Fimg%2Fcarta-thumbnail.png",
    stats: [
      { label: "CA", value: "15" },
      { label: "PF", value: "27" },
      { label: "GS", value: "2" },
    ],
  });
  expect(
    resolver(
      module("enemy", { type: "doc", path: document.path, anchor: "scena" }),
    ).summary,
  ).toContain("Qui combatte");
  expect(
    resolver(
      module("enemy", {
        type: "doc",
        path: document.path,
        anchor: "inesistente",
      }),
    ).missing,
  ).toBe(true);
  expect(
    resolver(module("item", { type: "doc", path: item.path })).image,
  ).toContain("lettera-thumbnail.png");
});
test("risolve asset, traccia presente/assente e nota", () => {
  const map: MapAsset = {
    path: "World/Shuren/img/mappa.png",
    src: "/api/file?path=World%2FShuren%2Fimg%2Fmappa.png",
    title: "Mappa di Shuren",
    area: "Vestur / Shuren",
    category: "Mappa",
    format: "PNG",
  };
  const track: MusicTrack = {
    id: "track-1",
    title: "Pioggia",
    scene: "Notte",
    path: "Items/Shuren/Lettera.md",
    line: 4,
    area: "Shuren",
    provider: "fake",
    context: "Musica lenta",
    snippet: "piano",
  };
  const resolver = createResolver({
    archive: { docs: new Map() },
    maps: () => [map],
    tracks: new Map([[track.id, track]]),
  });
  expect(
    resolver(module("map", { type: "asset", path: map.path })),
  ).toMatchObject({ title: map.title, subtitle: map.area, image: map.src });
  expect(
    resolver(module("music", { type: "track", trackId: track.id })),
  ).toMatchObject({ title: "Pioggia", summary: "Notte · piano" });
  expect(
    resolver(module("music", { type: "track", trackId: "unknown" })),
  ).toEqual({ title: "Brano" });
  // Not in the cache (e.g. after a restart): the title saved on the card.
  expect(
    resolver(
      module("music", { type: "track", trackId: "gone", title: "BGM Deserto" }),
    ),
  ).toEqual({ title: "BGM Deserto" });
  expect(
    resolver(
      module("note", {
        type: "note",
        text: "Titolo\nSeconda riga descrittiva",
      }),
    ),
  ).toEqual({
    title: "Nota",
    summary: "Titolo\nSeconda riga descrittiva",
  });
});

const MASTER_MARKER = "<!-- master -->";

/** A document numbered by the real docs module: blocks and headings come from the same parse. */
function realDoc(rel: string, raw: string, master = false): Detail {
  const parts = partsForView(raw, master, "master", MASTER_MARKER);
  const rendered = renderParts(parts, { docRel: rel, canLink: () => true });
  const headingLines = raw
    .split("\n")
    .flatMap((text, index) => (/^#{1,6}\s/.test(text) ? [index + 1] : []));
  return {
    path: rel,
    title: rendered.title ?? rel,
    category: "Npc",
    area: "Shuren",
    scope: "Campagna",
    master,
    raw,
    html: "",
    headings: rendered.headings.map((heading, index) => ({
      id: heading.id,
      title: heading.text,
      line: headingLines[index]!,
    })),
    blocks: addressableBlocks(parts),
  };
}

function blockRef(path: string, anchor: string, n: number, text: string): BoardModule["ref"] {
  return { type: "doc", path, anchor, block: { n, text: blockFingerprint(text) } };
}

function resolveWith(document: Detail, ref: BoardModule["ref"]) {
  const resolver = createResolver({
    archive: { docs: new Map([[document.path, document]]) },
    maps: () => [],
    tracks: new Map(),
  });
  return resolver(module("npc", ref));
}

test("blocco ritrovato con lo stesso testo e dopo una riscrittura", () => {
  const original = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Scena\n\nIl locandiere saluta i viaggiatori con calore.\n");
  const found = resolveWith(
    original,
    blockRef(original.path, "scena", 0, "Il locandiere saluta i viaggiatori con calore."),
  );
  expect(found).toMatchObject({
    title: "Scena",
    summary: "Il locandiere saluta i viaggiatori con calore.",
    source: { path: original.path, anchor: "scena", block: { n: 0 } },
  });
  expect(found.missing).toBeUndefined();
  expect(found.fallback).toBeUndefined();

  const reworded = realDoc(
    "Npc/Locandiere.md",
    "# Locandiere\n\n## Scena\n\nIl locandiere saluta i viaggiatori con grande calore.\n",
  );
  expect(
    resolveWith(reworded, blockRef(original.path, "scena", 0, "Il locandiere saluta i viaggiatori con calore.")),
  ).toMatchObject({ source: { block: { n: 0 } }, summary: "Il locandiere saluta i viaggiatori con grande calore." });
});

test("blocco ritrovato per testo dopo un nuovo blocco inserito sopra", () => {
  const original = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Scena\n\nPrimo paragrafo.\n\nIl locandiere saluta i viaggiatori.\n");
  const ref = blockRef(original.path, "scena", 1, "Il locandiere saluta i viaggiatori.");
  const shifted = realDoc(
    "Npc/Locandiere.md",
    "# Locandiere\n\n## Scena\n\nNuovo paragrafo inserito sopra.\n\nPrimo paragrafo.\n\nIl locandiere saluta i viaggiatori.\n",
  );
  const found = resolveWith(shifted, ref);
  expect(found).toMatchObject({ summary: "Il locandiere saluta i viaggiatori.", source: { block: { n: 2 } } });
  expect(found.fallback).toBeUndefined();
});

test("blocco sparito con titolo ancora presente: contenuto della sezione e fallback", () => {
  const original = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Scena\n\nIl locandiere saluta i viaggiatori.\n");
  const ref = blockRef(original.path, "scena", 0, "Il locandiere saluta i viaggiatori.");
  const rewritten = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Scena\n\nTutt'altro testo qui.\n");
  expect(resolveWith(rewritten, ref)).toMatchObject({
    title: "Scena",
    summary: "Tutt'altro testo qui.",
    fallback: true,
    source: { path: rewritten.path, anchor: "scena" },
  });
});

test("titolo di sezione rinominato: il riferimento risulta mancante", () => {
  const original = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Scena\n\nIl locandiere saluta.\n");
  const ref = blockRef(original.path, "scena", 0, "Il locandiere saluta.");
  const renamed = realDoc("Npc/Locandiere.md", "# Locandiere\n\n## Atto\n\nIl locandiere saluta.\n");
  expect(resolveWith(renamed, ref)).toMatchObject({ missing: true });
});

test("due voci di lista identiche si risolvono ciascuna al proprio numero", () => {
  const document = realDoc("Npc/Bottino.md", "# Bottino\n\n## Scena\n\n- Treasure\n- Treasure\n");
  expect(resolveWith(document, blockRef(document.path, "scena", 0, "Treasure"))).toMatchObject({
    source: { block: { n: 0 } },
  });
  expect(resolveWith(document, blockRef(document.path, "scena", 1, "Treasure"))).toMatchObject({
    source: { block: { n: 1 } },
  });
});

test("blocco nella parte master: master vero", () => {
  const document = realDoc(
    "Npc/Locandiere.md",
    "# Locandiere\n\n## Scena\n\nSaluto pubblico.\n\n" + MASTER_MARKER + "\n\n## Segreti\n\nLa verita nascosta.\n",
  );
  expect(resolveWith(document, blockRef(document.path, "segreti", 0, "La verita nascosta."))).toMatchObject({
    master: true,
    summary: "La verita nascosta.",
  });
});

test("asset con immagine senza testo pubblico: master vero; con testo pubblico: nessun master", () => {
  const hidden: ImageAsset = {
    path: "Npc/img/segreto.png",
    title: "Segreto",
    area: "Shuren",
    kind: "card",
    audience: "master",
    docs: [],
    alt: [],
    inPublicText: false,
  };
  const shown: ImageAsset = { ...hidden, path: "Npc/img/ritratto.png", title: "Ritratto", inPublicText: true };
  const resolver = createResolver({
    archive: { docs: new Map() },
    maps: () => [],
    images: () => [hidden, shown],
    tracks: new Map(),
  });
  expect(resolver(module("item", { type: "asset", path: hidden.path }))).toMatchObject({ master: true });
  expect(resolver(module("item", { type: "asset", path: shown.path }))).not.toHaveProperty("master");
});
