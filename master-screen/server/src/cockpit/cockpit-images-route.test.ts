// GET /api/cockpit/images: the master's image picker lists maps, battlemaps or images of the campaign.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cockpitApi, type CockpitApiDeps } from "./api.js";
import type { ImageAsset } from "./ports.js";
import type { TurnManager } from "./turns.js";

/** Fields the picker does not read, filled as the index fills them. */
const extra = { docs: [], alt: [] };
const IMAGES: ImageAsset[] = [
  { ...extra, path: "img/maps/zeta.png", title: "Zeta map", area: "Shuren", kind: "map", audience: "master" },
  { ...extra, path: "img/maps/alpha.png", title: "Alpha map", area: "Shuren", kind: "map", audience: "master" },
  { ...extra, path: "img/battle/cripta.png", title: "Cripta battle", area: "Shuren", kind: "battlemap", audience: "master" },
  { ...extra, path: "img/battle/torre.png", title: "Torre battle", area: "Shuren", kind: "battlemap", audience: "master" },
  { ...extra, path: "img/pics/corvo.png", title: "Corvo", area: "Shuren", kind: "image", audience: "master" },
  { ...extra, path: "img/cards/spada.png", title: "Spada card", area: "Shuren", kind: "card", audience: "players" },
];

/** The api with stub deps: the images route uses only the images dependency. */
function apiWith(images?: () => ImageAsset[]) {
  const deps = {
    store: {} as never,
    turns: {} as TurnManager,
    bus: {} as never,
    live: {} as never,
    resolve: (() => null) as never,
    provider: "claude",
    ...(images ? { images } : {}),
  } as CockpitApiDeps;
  return cockpitApi(deps);
}

async function get(api: ReturnType<typeof apiWith>, query: string) {
  const response = (await api(
    new Request(`http://localhost/api/cockpit/images${query}`),
  ))!;
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

test("kind is required and must be map, battlemap or image", async () => {
  const api = apiWith(() => IMAGES);
  const missing = await get(api, "");
  assert.equal(missing.status, 400);
  assert.equal(typeof missing.body.error, "string");
  assert.equal(missing.body.error, "Tipo di immagine non valido");

  const wrong = await get(api, "?kind=foo");
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.error, "Tipo di immagine non valido");
});

test("a search longer than 300 characters is refused", async () => {
  const api = apiWith(() => IMAGES);
  const response = await get(api, `?kind=map&q=${"a".repeat(301)}`);
  assert.equal(response.status, 400);
  assert.equal(response.body.error, "Ricerca troppo lunga");
});

test("kind=map without q lists the maps by title, with exactly five fields", async () => {
  const api = apiWith(() => IMAGES);
  const response = await get(api, "?kind=map");
  assert.equal(response.status, 200);
  assert.deepEqual(
    response.body.images.map((image: { title: string }) => image.title),
    ["Alpha map", "Zeta map"],
  );
  for (const image of response.body.images)
    assert.deepEqual(Object.keys(image).sort(), ["area", "audience", "kind", "path", "title"]);
});

test("kind=image lists the images and the item cards, both as image", async () => {
  const api = apiWith(() => IMAGES);
  const response = await get(api, "?kind=image");
  assert.equal(response.status, 200);
  assert.deepEqual(
    response.body.images.map((image: { path: string; kind: string }) => [image.path, image.kind]),
    [
      ["img/pics/corvo.png", "image"],
      ["img/cards/spada.png", "image"],
    ],
  );
});

test("kind=battlemap with q equal to a battlemap title puts that battlemap first", async () => {
  const api = apiWith(() => IMAGES);
  const response = await get(api, `?kind=battlemap&q=${encodeURIComponent("Torre battle")}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.images[0].path, "img/battle/torre.png");
  assert.equal(response.body.images[0].kind, "battlemap");
  for (const image of response.body.images) assert.equal(image.kind, "battlemap");
});

test("an api built without images returns an empty list", async () => {
  const api = apiWith();
  const response = await get(api, "?kind=map");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body, { images: [] });
});

test("at most 30 images are returned", async () => {
  const many: ImageAsset[] = Array.from({ length: 35 }, (_, index) => ({
    ...extra,
    path: `img/maps/map-${index}.png`,
    title: `Mappa ${String(index).padStart(2, "0")}`,
    area: "Shuren",
    kind: "map" as const,
    audience: "master" as const,
  }));
  const api = apiWith(() => many);
  const response = await get(api, "?kind=map");
  assert.equal(response.status, 200);
  assert.equal(response.body.images.length, 30);
  assert.equal(response.body.images[0].title, "Mappa 00");
});
