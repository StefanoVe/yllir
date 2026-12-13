import { test } from "node:test";
import { expect } from "../cockpit/test-helpers/expect.js";
import type { Detail } from "../cockpit/ports.js";
import { addressableBlocks, partsForView } from "../docs/markdown.js";
import { referencesOf } from "./refs.js";

const MARKER = "<!-- master -->";

function publicDoc(path: string, raw: string): Detail {
  const parts = partsForView(raw, false, "master", MARKER);
  return {
    path,
    title: path,
    category: "Npc",
    area: "Shuren",
    scope: "Campagna",
    master: false,
    raw,
    html: "",
    headings: [],
    blocks: addressableBlocks(parts),
  };
}

test("inPublicText vale solo per le immagini nella parte pubblica di un documento pubblico", () => {
  const documents = [
    publicDoc(
      "Mondo/Taverna.md",
      "# Taverna\n\n![Ritratto](img/pubblica.png)\n\n<!-- master -->\n\n![Segreto](img/segreta.png)\n",
    ),
  ];
  const references = referencesOf(documents);

  const onlyMaster = references.get("Mondo/img/segreta.png");
  expect(onlyMaster).toMatchObject({ shownToPlayers: true, inPublicText: false });

  const inPublic = references.get("Mondo/img/pubblica.png");
  expect(inPublic).toMatchObject({ shownToPlayers: true, inPublicText: true });
});

test("un documento senza blocchi non rende inPublicText vero", () => {
  const document = publicDoc("Mondo/Taverna.md", "# Taverna\n\n![Ritratto](img/pubblica.png)\n");
  const references = referencesOf([{ ...document, blocks: undefined }]);
  expect(references.get("Mondo/img/pubblica.png")).toMatchObject({ shownToPlayers: true, inPublicText: false });
});
