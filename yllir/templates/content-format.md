# Content format: reference for the author and the sheet expander

Framework-side reference of the format of campaign documents. Read the section of a template before writing a document of that kind. Distilled from `docs/Formato dei contenuti.md` (Italian); where they differ, the scripts decide. Section headings are campaign content: the Italian column is the spec's wording, the English column is the one the scripts use. A heading or rule marked **not yet validated** has no script check yet; use the English form given here.

## 1. Rules common to every document

### 1.1 Title

- One level-1 title `#` after the metadata block: the public name of the subject.
- Sections are `##`, subsections `###`.
- For `npc`, `vendor`, `enemy` and `creature` the title must equal the file name without `.md` (checked). Keep this for every other kind too.
- Plot event files have no title (section 2). Chronicle pages have a free title (section 3).

### 1.2 Metadata block

A YAML-like block, first in the file, written as an HTML comment so that Markdown previews hide it. Only these fields are allowed.

Delimiters: line 1 of the file is exactly `<!-- yllir`; the block ends at the first line that is exactly `-->`. The lines in between use the same keys and the same syntax as before (flow lists `[a, b]`, a block list for `relations` and `appearances`). No line inside the block may contain `-->`. A block written in the old `---` form is still read, and the engine converts it to the form above when it saves the document.

| Field | Required for | Form | Meaning |
|---|---|---|---|
| `id` | every document | slug (lowercase letters, digits, hyphens), unique in the campaign | stable identity; never changes, even when the title changes |
| `kind` | `places`, `subjects`, `objects`, `free` categories | `place`, `character`, `creature`, `item`, `faction` or `event` | type of the subject; `kind: place` only in a places category, and a places category holds only places |
| `template` | every subject except places | `npc`, `vendor`, `enemy`, `creature`, `item`, `notice`, `faction`, `event` | sheet model; places have no `template` |
| `provenance` | `places`, `subjects`, `objects`, `free`, `plot`, `chronicle` | `master`, `played` or `generated` | where the content comes from (1.9) |
| `location` | subjects with a position; places use it for their containing place | **always a flow list of place ids**: `[porto-di-selce]`, or `[]` when none | where it is now; a creature living in several places lists them all. Never `none`, never a bare id |
| `relations` | optional | block list (1.2.1) | links to other subjects, with a type |
| `status` | optional | `alive`, `dead`, `missing`, `active`, `destroyed` or `unknown` | state in the timeline |
| `ended` | only with `status: dead` or `status: destroyed` | a number | timeline position of the end |
| `when` | **required for `kind: event`**, forbidden otherwise | a number, integer or decimal, may be negative | position on the world timeline; the calendar convention is in the seed |
| `participants` | only for `kind: event` | flow list of subject ids | subjects taking part in the event |
| `aliases` | optional | flow list of names | other names of the subject |
| `item_type` | optional, only for `kind: item` with `template: item` | one of `book`, `weapon`, `armor`, `equipment`, `consumable`, `key`, `other` | picks the placeholder picture of the Codex when the item has no image. Every new item sheet has it |
| `sketch` | optional | only `true` | marks a sketch (4.12); never replaces a non-sketch document |
| `depends_on` | plot sessions and events | flow list of ids; `[]` when none | prerequisites (section 2) |
| `session`, `items`, `appearances` | plot event files | see section 2 | |
| `played` | chronicle pages | flow list of session ids; `[]` when none | what was played that evening (section 3) |
| `merged_ids` | after a merge | flow list of ids | absorbed identities |
| `generated` | derived main file of a session only | `true` | never written by hand |

Rules of form: keys are lowercase; lists are flow lists `[a, b]`, except `relations`, a block list. A reference (`location`, `depends_on`, `items`, `participants`, `appearances`) always points to an `id`, never to a file name or a link. The name and the category are not repeated in the metadata block. The metadata block holds no secret.

#### 1.2.1 Relations

A block list; each entry has exactly the keys `to` (an id) and `type`:

```yaml
relations:
  - to: gilda-del-sale
    type: depends-on
  - to: borgo-cenere
    type: member-of
```

The five types are `member-of` (membership), `kin-of` (kinship), `ally-of` (alliance), `rival-of` (rivalry) and `depends-on` (dependence: debt, service, need). Any other key or type is an error. Omit the key when there are none; never write `relations: []`.

### 1.3 Public part and master block

Everything above the master block is public. Exports and the encyclopedia read only the public part. The master block is the last content of the file, in this exact form:

```markdown
<!-- master -->
## Master

### Indicazioni per il master

Testo riservato al master.
<!-- /master -->
```

The public part holds only what the players may know: what they can see, what anyone in the world would know, and what the master needs at the table without spoiling the story (statistics, stock, voice and manner). A purpose, a destination, a true nature or a link to the plot that the players have not learned goes only in the master block. Example: a key whose players do not know it opens the door of the final dungeon says, in public, only what the key looks like. When the players learn a secret in play, the sheet is not changed. The Codex (public encyclopedia) shows only the sections that each template in section 4 marks as **Codex**.

- At most one block per file. Each marker stands alone on its line.
- The first line of the block is `## Master`; only `###` or lower headings follow.
- Nothing follows `<!-- /master -->`.
- Never put a marker, a fenced block or a master-only heading in the public part.
- Master-only headings (`Indicazioni per il master`, `Segreti`, `Agganci`, `Motivazioni`) appear only inside the block.
- An invention never appears as a quote of a source; an invented secret goes only in the block.

### 1.4 Image under the title

Optional, before the first section: `![Lanterna di ottone con vetro annerito](img/lanterna-da-bordo.png)`. The alt text describes the image and does not repeat the file name. Image names are lowercase with hyphens, live in the `img/` folder of the owning category or place, and must exist.

### 1.5 File names

- The file name is the title without `#`. Spaces, apostrophes and accented letters are allowed; `/ \ : * ? " < > |` are not.
- Two files in one folder never share a name, not even in another case.
- A place with sub-places is a folder holding the file of the same name: `Mondo/Costa di Selce/Costa di Selce.md`.
- A chronicle page is named with its date: `AAAA-MM-GG.md`.

### 1.6 Links

- Only relative Markdown links, spaces written `%20`, pointing to existing files inside the campaign.
- A section anchor is the lowercase slug of the heading: `scheda.md#indicazioni-per-il-master`.
- Authors write the names of other subjects as plain text. The engine adds the links when a batch is committed.
- Write the full name of a subject with its own sheet, never a shortened form. See section 1.12.

### 1.7 Narrative italics

Text the master reads aloud, or what characters perceive, is one paragraph in italics: `_La nebbia sale dal molo prima dell'alba._` Italics mark the function, not emphasis. A full text of an object or a notice (a letter, a book) is ordinary prose: no italics, no quote marker.

### 1.8 Fenced blocks

Three-backtick blocks are allowed inside the master block, and in plot documents for the master's notes. Outside the block, in any other document, they are an error: they would leave a note in the part the exports read.

### 1.9 Provenance

`master` is what the master said; `played` is what happened at the table; `generated` is what the framework invented. What the master said or what was played is never overwritten or contradicted. A `generated` document can be regenerated or changed. When the master edits a `generated` document by hand, the engine keeps the edit and sets the provenance to `master`.

- **Inline marker.** When the framework adds generated text inside a `master` document, it wraps each generated passage between `<!-- generated -->` and `<!-- /generated -->`, each marker on its own line. Passages are balanced and never nested. The master's own text is never wrapped and never changed. When the master edits a marked passage by hand, the engine drops the two markers of that passage; unedited passages keep them. Markers are never used in `generated` or `played` documents. Unbalanced or nested markers, or markers in a non-master document, are an engine error.
- **No silent promotion.** The only allowed change of provenance is `generated` to `master`, by the master's own hand edit or by a commit with `--promote "<path>,<path>"` listing the documents, used only when the master clearly said so. Without it the engine rejects a draft that turns `generated` into `master`. A sketch is never expanded into a full document by promotion: expansion keeps its provenance.

### 1.10 Register and language

The prose register is `prose.register` in `campaign.yaml` (`elevated`, `plain`, `colloquial` or `mixed`) and applies to narrative descriptions only. Statistics, prices, metadata and tables are neutral. Text is in `language.main`. Field names and type words stay in English.

### 1.11 Geographic layout

A document sits in its category folder, at the nearest common ancestor of its `location` and of every place in its explicit `appearances`. A subject with no known location goes to the category's `Da collocare` folder (`Unplaced` in English). The author writes a new draft in the folder of its kind named by the context pack; the engine moves it to its place at commit.

### 1.12 Names and spoken text

**Names for the linker (all text).**

- Write the full name of a subject that has its own sheet: its title, or one of its aliases. Never write only the first name or only the surname.
- The engine links only full names. A shortened name stays unlinked.
- Exception: inside a character's own spoken words, a character may call another by a short name.
- The `check` output lists the shortened names it finds in `shortNames` (entries with `file`, `line`, `text`, `word` and `subjects`). Fix them. This list never blocks a batch.

**Spoken and player text (no rhetorical tics).**

This rule applies to read-aloud paragraphs (the italic ones), a character's spoken lines, and texts handed to the players (letters, notices, books). It does not apply to internal text: descriptions for the master, the master block, metadata and tables.

Do not use these patterns. Each example is invented.

- Negation-first reveal: "It is not a door. It is a mouth."
- Significance designation: "It is the room that holds the answer."
- Abstraction agency: "The silence hides it." / "The dust tells the story."
- Deferred noun: "Five of the six statues face the sea. The sixth does not."
- Coy or thesis-shaped header: a heading that teases or states a thesis instead of naming the content.
- Aphoristic closer: "It is the kind of silence that looks like peace and is not."
- Straw-man knockdown: "'It is only a storm' is the easy reading, and it is wrong."
- Fragment cadence: "Three bells. One tower, one keeper, one rope."
- Dressed metaphor: "That is fear wearing the costume of courtesy."
- Label-first framing: "The left door of this hall."

Say the thing directly instead, with concrete subjects and verbs, as a person would say it at the table.

## 2. Plot texts (sessions and activities)

Plot texts live in the `plot` category (for example `Trama/`): one folder per session, with a derived main file and an `Eventi/` folder.

```text
Trama/
  <Sessione>/
    <Sessione>.md        main file: derived, regenerated by the engine
    Eventi/
      <Evento>.md        one file per main event
```

### 2.1 Main file of a session (derived, never drafted)

The engine regenerates the main file from the event files at every commit. It holds a Mermaid concept map (one node per event, one edge per `depends_on`) and the event list, each linked to its file. It has `generated: true`. Never draft it and never edit it: a draft of this file is an error.

### 2.2 Event files

- The file name is the event's name. There is no `#` title; the text starts at once.
- Metadata block: `id`, `session` (the id of its session), `depends_on` (required; `[]` when none), and optionally `location`, `items`, `appearances`, `enemies`. No `characters` field is written.
- `enemies`: only on an event with a fight. A block list, each entry with exactly the keys `id` and `count`:

  ```yaml
  enemies:
    - id: guardiano-di-sale
      count: 3
    - id: capo-dei-predoni
      count: 1
  ```

  - `id`: an existing subject whose sheet has the template `enemy`, `creature`, `npc` or `vendor`.
  - `count`: a positive integer.
  - The same `id` appears only once in the list.
  - An event with no fight has no `enemies` key.
- Characters are not a field. The characters of an event are the character sheets linked in its text, derived by the engine: the event links each character it names or makes act or speak, and each must have a sheet. `items`: relevant items used in the event, when they have value, effects, secrets or a plot role; each id must have an item sheet.
- `appearances`: a list of `subject` and `location` pairs (`subject: <id>`, `location: [<place ids>]`), only for presences the text states. Presence is never inferred from `items`, links, names or mentions.
- `##` is a minor action inside the event.
- `###` is used only for checks. A check is a heading `### Check: <value>` (Italian: `### Prova: <value>`), an optional line under it that says who rolls or when, then two headings `#### Success` and `#### Failure` (Italian: `#### Successo` and `#### Fallimento`), each followed by a paragraph that says what happens and what the players learn or get. An outcome is never a single word, and never "succeeds" or "fails".
- The value is in the adapter's format: for D&D 2024, `<Ability> (<Skill>) DC <n>`, `<Ability> DC <n>` or `<Ability> saving throw DC <n>` (Italian: `<Caratteristica> (<Abilità>) CD <n>`, `<Caratteristica> CD <n>` or `Tiro salvezza su <Caratteristica> CD <n>`). For Fabula Ultima, the value is `<A> + <B> DL <n>` with n 7, 10, 13 or 16, or `<A> + <B> contrapposta` (English `opposed`), with the attributes DES, INT, VIG, VOL (English DEX, INS, MIG, WLP). Without an adapter (`system.adapter: none`), the value is in words, with the difficulty in words: `### Prova: convincere Sibilla (difficile)` (English: `### Check: persuade Sibilla (hard)`).
- A check is never asked in prose. Do not write "ask the players for a Wisdom check" in the text of a scene: write the check as its own heading.
- Dependencies come only from `depends_on`, never from the text.
- A scene never states who a character is; that belongs to the sheet. A scene that makes a character act against its sheet is a question for the master.

A direct address to the players is a quote block (`>`). It defines no identity.

Example of a check in an Italian campaign:

```markdown
### Prova: Carisma (Persuasione) CD 13

Chi parla con Sibilla tira.

#### Successo

Il gruppo ottiene un consiglio sulla strada per il bosco.

#### Fallimento

Il gruppo riceve soltanto un invito a tornare il giorno dopo.
```

**Validated:** the engine checks, at commit, that every `###` heading of an event file is a check; that each check has both `#### Successo` (`#### Success`) and `#### Fallimento` (`#### Failure`), each with a non-empty paragraph; that no event uses the old list form `- **Successo:**`; and that no check is asked in prose outside a check heading (for example "ask the players for a Wisdom check", or "CD 15" in running text). An event file with `provenance: master` (a scene brought over from the master's own notes) is checked the same way, but its findings are warnings that never block the save.

## 3. Chronicle page

A chronicle page records what happened at the table; it is written after a session from the game log. It lives in the `chronicle` category (for example `Cronaca/`), one file per evening.

```markdown
<!-- yllir
id: cronaca-2026-11-14
played: [il-faro-spento-01]
-->

# Il faro si spegne

## Accaduto

Il gruppo scende al porto all'alba e trova la lanterna spenta.

## Fili aperti

- Il registro del faro è sparito.
```

- `id` is `cronaca-` followed by the file name without `.md`. `played` is required (`[]` when empty). Provenance is `played`.
- One free `#` title: a short name of what happened.
- `## Accaduto` (English: `## What happened`) is required, prose in the past tense. `## Fili aperti` (English: `## Open threads`) is optional, as a list.
- A master block is optional. A chronicle never anticipates what has not happened.

**Not yet validated:** the chronicle checks are in the spec only.

## 4. Templates

Sections are listed in their required order. Optional sections keep the order given here. A required section must exist and have text.

### 4.1 Place (`kind: place`)

- Category: nested folders under the places category.
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- Metadata block: `id`, `kind: place`, `provenance`, `location` (the containing place, `[]` for a top place). **No `template` field.**
- Required: the title and `## Descrizione` (English: `## Description`), opening with an italic paragraph.
- Optional, after the description: `## Abitanti` (English: `## Inhabitants`), `## Punti d'interesse` (English: `## Points of interest`); `## Da definire` (English: `## To define`), required when gaps remain.
- Master block: `### Indicazioni per il master` (English: `### Master notes`), optionally `### Agganci` (English: `### Hooks`).
- Codex: `Sinossi`, and the battle map and the atlas plan of the place when they exist. The battle map is drawn from the public part only.

**Not yet validated:** no script checks place sections yet.

### 4.2 Character (`template: npc`)

- Category: `Personaggi/`. Metadata block: `id`, `kind: character`, `template: npc`, `provenance`, `location` (where it normally is).
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- Required: the title, `## Ruolo` (English: `## Role`), `## Aspetto e modi` (English: `## Appearance and manner`), `## Al tavolo` (English: `## At the table`) with voice, manner of speech and what the character wants, and `## Statistiche` (English: `## Statistics`) with the tables of 4.3 and at least one combat action, even for a character who does not seek a fight (a minimal profile, such as an unarmed strike).
- Optional, in order: an image (portrait), before `## Ruolo`; `## Da definire` (English: `## To define`).
- Master block: `### Indicazioni per il master` (English: `### Master notes`), then any of `### Motivazioni` (English: `### Motives`), `### Segreti` (English: `### Secrets`), `### Agganci` (English: `### Hooks`).
- Links to other subjects go in `relations`; the prose of `Ruolo` may describe them.
- Codex: `Sinossi` only.

Validated: the sections, their order, `location` as a list of place ids, the statistics tables.

### 4.3 Statistics tables (`npc`, `vendor`, `enemy`)

`## Statistiche` (English: `## Statistics`) holds up to three tables, each under its `###` heading, in this order. Values come from the game system's adapter; the framework checks the shape.

An amount the master rolls at the table (damage, healing, temporary hit points, a number of creatures) is written as its dice only, never with a precomputed result: `Colpisce: 1d6 + 1 danni perforanti`, not `Colpisce: 4 (1d6 + 1) danni perforanti`. A value the sheet fixes keeps its number (hit points in the Characteristics table). The adapter checks it.

For `npc`, `vendor` and `enemy` the table `### Attacchi e capacità` (English: `### Attacks and abilities`) has at least one row.

| Heading (it / en) | Columns (it / en) |
|---|---|
| `### Caratteristiche` / `### Characteristics` | `Caratteristica`, `Valore` / `Characteristic`, `Value` |
| `### Attacchi e capacità` / `### Attacks and abilities` | `Attacco o capacità`, `Dettagli` / `Attack or ability`, `Details` |
| `### Equipaggiamento` / `### Equipment` | `Oggetto`, `Dettagli` / `Item`, `Details` |

### 4.4 Vendor (`template: vendor`)

- The character sheet (4.2) with `template: vendor` and the sections below.
- Required in addition: `## Assortimento` (English: `## Stock`), whose first table has the columns `Oggetto`, `Prezzo`, `Nota` (English: `Item`, `Price`, `Note`), in this order.
- Optional, in order after the stock: `## Trattare` (English: `## Haggling`); `## Deroghe` (English: `## Exceptions`), required when a price leaves the economy ranges, with the reason.
- Prices are written as `<number> <currency>`, in a currency of the economy document (4.11), for example `2 scudi`.
- A price outside the range of its category (4.11, with the factor of the vendor's place) needs the item named in `## Deroghe` (English `## Exceptions`), with the reason, as one line `- <item name>: <reason>`.

Validated: the stock columns and order, and the required sections.

```markdown
## Assortimento

| Oggetto | Prezzo | Nota |
| --- | --- | --- |
| Corda di canapa | 2 scudi | prezzo di base |
```

### 4.5 Enemy and creature (`template: enemy` or `creature`)

- Category: `Creature/`. Metadata block: `id`, `kind: creature`, `template`, `provenance`, `location` (every place where it lives; `[]` when it wanders).
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- `enemy` fights; `creature` does not (animals, mounts).
- Required: the title, `## Natura` (English: `## Nature`), public lore, and `## Statistiche` (English: `## Statistics`). An `enemy` has the tables (4.3), with at least one combat action. A `creature` writes in that section the sentence `Nessuna statistica: non combatte` (English: `No statistics: it does not fight`).
- Optional, in order: an image; `## Bottino` (English: `## Loot`); `## Da definire` (English: `## To define`).
- Master block: `### Indicazioni per il master` (English: `### Master notes`): conduct, tactics, when it flees.
- Codex: `Sinossi` only.

Validated: the sections and their order, the no-statistics sentence for `creature`, the statistics tables for `enemy`.

### 4.6 Item (`template: item`)

- Category: `Oggetti/`. Metadata block: `id`, `kind: item`, `template: item`, `item_type`, `provenance`, `location` (where it is now).
- Required, in order: the title; `## In breve` (English: `## In brief`), a public summary of the item as the players know it; `## Descrizione` (English: `## Description`); `## Effetti` (English: `## Effects`), with only the effects known to the players, in the adapter's format, or the sentence `Nessun effetto di gioco` (English: `No game effect`) when no effect is known to the players.
- Optional, in order after Effects: `## Origine` (English: `## Origin`); `## Testo` (English: `## Text`), full text of a letter or book, ordinary prose; `## Valore` (English: `## Value`).
- Master block: `### Indicazioni per il master` (English: `### Master notes`), with the full context of the item: what it really is, its true origin, its complete real effects, its secrets, its plot uses, and what the players do not know yet, and where and how the party can find it (this was the public section `Ritrovamento` before). Public sections never state or hint at these.
- Codex: `In breve`, `Descrizione`, `Effetti`, `Testo`.

Validated: exactly one public level-1 title; `In breve`, `Descrizione`, `Effetti` in this order and non-empty; optional sections in order without duplicates; master block. An old `## Ritrovamento` section is still accepted; the update moves it into the master block.

### 4.7 Notice (`template: notice`)

- Category: `Oggetti/`: a notice is an item, the sheet of the paper pinned to a board. Metadata block: `id`, `kind: item`, `template: notice`, `provenance`, `location` (the board's place only).
- Required, in order: the title; `## Testo` (English: `## Text`), the text as posted; `## Premio` (English: `## Reward`), written as `<number> <currency>` in a currency of the economy document (4.11), for example `10 scudi`, or `Nessun premio` (English: `No reward`).
- Optional: `## Indizi` (English: `## Clues`) after the title's image.
- Master block: `### Indicazioni per il master` (English: `### Master notes`), with the real client and hidden conditions.
- Codex: `Testo`, `Premio`.

**Not yet validated:** the item check skips notices.

### 4.8 Faction (`template: faction`)

- Category: `Fazioni/`. Metadata block: `id`, `kind: faction`, `template: faction`, `provenance`, `location` (its seat; `[]` when none).
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- Required: the title and `## Chi sono` (English: `## Who they are`), what characters can know.
- Optional, in order: an image; `## Obiettivi` (English: `## Goals`); `## Membri` (English: `## Members`).
- Master block: `### Indicazioni per il master` (English: `### Master notes`), `### Segreti` (English: `### Secrets`), `### Agganci` (English: `### Hooks`).
- A member points to the faction with a `member-of` entry in its own `relations`.
- Codex: `Sinossi` only.

**Not yet validated:** no script checks faction sections yet.

### 4.9 Historical event (`kind: event`, `template: event`)

- Category: `Storia/`. Not a plot event: no `depends_on`, not in `Trama/`. Metadata block: `id`, `kind: event`, `template: event`, `provenance`, `when` (required), optional `participants` and `location` (lists).
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- Required: the title and `## Accaduto` (English: `## What happened`), prose in the past tense. Optional: `## Conseguenze` (English: `## Consequences`).
- Master block: `### Indicazioni per il master` (English: `### Master notes`).
- Codex: `Sinossi` only.

Validated by the world graph: `when` is a number, `participants` and `location` are lists, the timeline rules. **Not yet validated:** the sections.

### 4.10 Concept of history (`free`)

- Category: `Storia/`. Metadata block: `id`, `kind`, `provenance`. Required: the title and `## Definizione` (English: `## Definition`). Optional: `## Come appare` (English: `## How it appears`), `## Da definire`. Master block: `### Indicazioni per il master`.
- Optional first section: `## Sinossi` (English: `## Synopsis`), one to three sentences for the players, with no spoiler (1.3). Every full document written by the framework has it. The Codex shows it.
- Codex: `Sinossi` only.

### 4.11 Economy document

- File `Storia/Economia.md` (English `History/Economy.md`), one per campaign; find it by `id: economia`. Metadata block: `id: economia`, `provenance`.
- Required, in order: the title; `## Valute` (English: `## Currencies`): `Valuta`, `Equivalenza`, `Nota`; `## Prezzi base` (English: `## Base prices`): `Categoria`, `Minimo`, `Massimo`, `Unità`; `## Salari` (English: `## Wages`): `Mestiere`, `Paga`, `Periodo`; `## Variazioni per luogo` (English: `## Variations by place`): `Luogo` (an id), `Fattore`, `Motivo`.
- Optional: `## Deroghe in vigore` (English: `## Exceptions in force`); `## Da definire` (English: `## To define`). Then the master block: `### Indicazioni per il master` (English: `### Master notes`), with one line that says where the prices come from.
- A table may hold only its header and separator rows (no data rows): that is valid.
- Numbers use a dot as decimal separator.
- **Currency (`Valuta`).** One currency per row. The cell lists its written forms separated by ` / `; the first form is the name, for example `scudo / scudi`.
- **Equivalence (`Equivalenza`).** Exactly one row says `unità di conto` (English `unit of account`): that currency is the reference unit. Every other row says `<number> <currency form>`, meaning one unit of this currency is worth that many of the named one: `10 scudi` on the row `corona / corone`. Chains are allowed and are resolved to the reference unit.
- **`Minimo` and `Massimo` (`Prezzi base`).** Plain numbers, never `<number> <currency>`, with `.` as decimal separator (`1`, `0.5`). Their currency is the one named in the `Unità` cell of the same row.
- **Price text (`Paga`, and every price or reward in other documents).** `<number> <currency>`, for example `2 scudi` or `0.5 scudo l'uno`. A sum joins its pairs with `e` (English `and`): `1 corona e 5 scudi`. Text in parentheses is ignored.
- **`Unità` (`Prezzi base`).** The name of a currency of `## Valute`.
- **Place factor (`Fattore`).** A positive number. It multiplies the price range of the vendors whose place is that `Luogo`, or whose nearest place above it has a row (4.4).
- **Later `Prezzi base` row.** A row may be added later, from a price the master confirmed (`authoring.md` section 12): one row per category, with the same column rules.

Example with two currencies:

```markdown
<!-- yllir
id: economia
provenance: master
-->

# Economia

## Valute

| Valuta | Equivalenza | Nota |
| --- | --- | --- |
| scudo / scudi | unità di conto | moneta del regno |
| corona / corone | 10 scudi | moneta del nord |

## Prezzi base

| Categoria | Minimo | Massimo | Unità |
| --- | --- | --- | --- |
| Corda | 1 | 3 | scudo |

## Salari

| Mestiere | Paga | Periodo |
| --- | --- | --- |
| Guardia | 2 scudi | giorno |

## Variazioni per luogo

| Luogo | Fattore | Motivo |
| --- | --- | --- |
| costa-di-selce | 1.5 | porto, merci importate |

<!-- master -->
## Master

### Indicazioni per il master

I prezzi vengono dal regno; le corone sono monete del nord.
<!-- /master -->
```

### 4.12 Sketch (`sketch: true`)

- Any kind and template. Metadata block: `sketch: true`, `kind`, `provenance`, `location` and `relations` if any, `template`, and `when` for an event.
- Content: the title and one sentence under the first required section of its template. The other sections are not written yet.
- Validated: the title and the first required section only. A sketch has no statistics.
- When the master names a sketch, or a session uses it, it is expanded into a full document.
- A sketch has no `Sinossi` yet; it gets one when it is expanded.
- A sketch draft may never replace an existing document that is not a sketch: engine error `sketch-over-canon`.
- Expanding a sketch keeps its `id`, `kind`, `relations` and `location` exactly; a change to any of them is engine error `sketch-expansion-changed`.
- There is no `draft` state. The only states are canon (the default), sketch (`sketch: true`), secret (the master block) and provenance; nothing else is added.

### 4.13 Player character (`master-only`)

- Category: `Giocatori/` (English `Players/`), one file per character; the whole file is master-only. Metadata block: `id`, `kind: character`, no `template`, and optionally `level: <positive integer>`: the character level, as the player's sheet states it, used by encounter balancing. Class and every other mechanic stay in `## Scheda`.
- Required: the title, `## Scheda` (English: `## Sheet`), `## Integrazione con la trama` (English: `## Plot integration`). Optional, in this order: `## Background`, `## Domande aperte` (English: `## Open questions`), `## Originali` (English: `## Originals`). No other `##` heading. No master block: the whole file is private.
- `## Integrazione con la trama` holds the hooks. Each hook is one `###` heading with a short name, followed by exactly these four list items, in this order, with the labels of the language of the campaign:

  ```markdown
  ### Il registro del faro
  - Gancio: il registro del faro è sparito la notte del naufragio.
  - Innesco: il gruppo entra nel faro.
  - Posta: Ilde scopre che il padre ha firmato il registro.
  - Stato: da proporre
  ```

  | Item (it / en) | Meaning |
  | --- | --- |
  | `- Gancio:` / `- Hook:` | the link to the story, with non-empty text |
  | `- Innesco:` / `- Trigger:` | what makes the hook start, with non-empty text |
  | `- Posta:` / `- Stakes:` | what is at risk, with non-empty text |
  | `- Stato: pronto` or `- Stato: da proporre` / `- Status: ready` or `- Status: to propose` | the only two allowed values |

  A hook may add more list items after the four (for example `- Sessioni: [...]`).
- A hook that would add a fact to the canon is `da proporre` / `to propose` until the master says yes; then it becomes `pronto` / `ready`.
- The file never links to the master block of another document. No public document links to a player character file.

## 5. Seed of the world

The seed is the document named by `campaign.seed` in `campaign.yaml`. Its whole content is inside the master block, so no public output can show it.

- Title `# <seed name>`, then the master block with `## Master` and one `###` heading per seed section, in the campaign language: Genre and tone, Themes, Central conflicts, Factions, Cultures, Naming conventions, Power level, Calendar, To avoid (the sections may be a subset when the master has said little).
- Metadata block: `id` is the slug of the seed name; `provenance: master` for what the master said; `generated` only when the whole seed was invented.
- The Calendar section holds the convention that turns a date into a `when` number.

## 6. What the framework checks

Without a model: metadata block fields and forms; `id` unique; `location` a flow list; `relations` well formed; `when` only for events; `status` and `ended` consistent; references to missing subjects; a `location` that is not a place; an event involving a subject or place after its `ended`; the same participant in two places at the same `when`; sheet sections, order and names; stock and statistics tables; title equal to the file name; master block form; item section order; relative links and anchors that resolve.
