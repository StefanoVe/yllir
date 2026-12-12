---
description: "Task list for Typo-tolerant global search"
---

# Tasks: Typo-tolerant global search

**Input**: Design documents from `specs/003-typo-tolerant-search/`.

**Prerequisites**: [plan.md](plan.md), [spec.md](spec.md), [research.md](research.md), [data-model.md](data-model.md), [contracts/search-api.md](contracts/search-api.md), [quickstart.md](quickstart.md).

**Issue**: StefanoVe/yllir#55. Commits carry `Refs #55`; `Fixes #55` only when its acceptance is met.

**Tests**: the issue asks for matcher unit tests and a client spec. Each task updates the `*.test.ts` / `*.spec.ts` next to the file it changes, so files stay disjoint between tasks.

**Executors**: Haiku sub-agents (CLAUDE.md). Tasks marked [P] write disjoint files. Every task that writes UI (html or css) loads `frontend-design` and `dashboard-design:dashboard-design` first.

**Paths**: server `master-screen/server/src/` (`srv/`), client `master-screen/client/src/app/` (`app/`), shared `master-screen/shared/src/types.ts`. Tests: `cd master-screen/server && npm test`, `cd master-screen/client && npm run test:unit`.

**Shared files**: `master-screen/API.md` and `master-screen/shared/src/types.ts` already have uncommitted changes from another task. Edit only the lines for this feature and stage only those hunks at commit.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 [P] Add `similarTo?: string` to `SearchHit` and `didYouMean?: string` to `SearchResponse` in `master-screen/shared/src/types.ts`, as in [data-model.md](data-model.md) (SearchHit, SearchResponse).
- [X] T002 [P] Add the labels `search.similarTo` (param `word`, "similar to {word}" / "simile a {word}") and `search.didYouMean` (param `word`, "Did you mean {word}?" / "Forse intendevi {word}?") in `app/i18n/en.ts` and `app/i18n/it.ts`, next to `search.results`.

---

## Phase 2: Foundational (matcher module, blocks all stories)

- [X] T003 Create `srv/docs/fuzzy.ts` with pure functions and no dependency: `editDistance(a, b, limit)` (Damerau-Levenshtein, optimal string alignment, a swap of neighbouring letters costs 1, returns `limit + 1` as soon as the distance exceeds `limit`), `toleranceFor(word)` (under 4 letters: 0; 4 to 7: 1; 8 or more: 2) and `closestWord(word, vocabulary)` (closest word within tolerance, ties: shorter distance then alphabetical, never the word itself). Rules in [research.md](research.md) (Edit distance, Tolerance). Create `srv/docs/fuzzy.test.ts` (node:test) with: swap, insertion, deletion, substitution, limit early exit, words under 4 letters never match, 4-7 letters distance 1 only, 8+ distance 2, `closestWord` ties.
- [X] T004 In `srv/docs/index-cache.ts` read the `aliases` list of the frontmatter (the frontmatter module `mods.frontmatter.parseFrontmatter` is already used there; `aliases` is a list of strings, ignore anything else) and extend the index per [data-model.md](data-model.md): `SearchDoc.aliasWords` (SearchDoc.aliasWords: folded words of each alias with the alias as written) and `SearchIndex.vocabulary` (SearchIndex.vocabulary: distinct folded words of all titles and aliases). Aliases follow the same view rules as the rest of the document. Update `srv/routes/docs.test.ts` only for the index shape if existing tests break. Depends on T003.

**Checkpoint**: `cd master-screen/server && npm test` green; search behaviour unchanged.

---

## Phase 3: User Story 1 - Find a document despite a typo (P1)

**Goal**: "Mervale" finds "Merivale", labelled similar, after all exact results.

**Independent Test**: `searchIndex` over a fixture with "Merivale" (alias "Old Mer") and a long name; see the tests below.

- [X] T005 [US1] In `searchIndex` in `srv/docs/index-cache.ts` add the second tier per [research.md](research.md) (What is compared, Ranking): for a document that fails the exact/prefix test, each query word without an exact or prefix hit in that document is compared (folded) with the words of its title and `aliasWords` using `editDistance` and `toleranceFor`; a query word of 5 letters or more is also compared with the first letters of each such word (same length as the query word), a word of 4 letters only with whole words (FR-012); the document is kept when every word matches exactly, by prefix or by similarity, and at least one by similarity only. Tier 0 (today's results) stays first and untouched; tier 1 follows, ordered by total distance (fewest differences first), then a title match before an alias match, then today's score, then title, then path (FR-013); the total stays within `limit`. Each tier-1 result gets `similarTo` (the title or alias as written). Add `similarTo?: string` to `SearchResult`. Add cases to `srv/routes/docs.test.ts`: "Mervale" finds "Merivale" with `similarTo`; an exact match ranks first; alias typo is found; a 3-letter wrong word finds nothing; a prefix is never marked similar; accents and capitals are not typos; "Merivl" finds "Merivale" as similar and "Mer" does not; two-word query where one word is exact and one has a typo; master-only document in the public view never appears; limit holds; a synthetic index of 2,000 documents answers a typo query in under 1 second (SC-005); similar results are ordered by distance (a 1-letter difference before a 2-letter one), then title before alias. Depends on T004.
- [X] T006 [P] [US1] In `srv/routes/docs.ts` (the `/search` handler around the `searchIndex` call) pass `similarTo` through to each hit of the response, per [contracts/search-api.md](contracts/search-api.md) (GET /search). Add a case to `srv/routes/docs.test.ts` if that file tests `/search`, otherwise in `srv/routes/docs.test.ts`. Depends on T005.
- [X] T007 [P] [US1] Client row: in `app/search/search-query.ts` add `similarTo?: string` to `SearchEntry` and copy it in `hitEntries`; in `app/search/search-hit.ts` (and `app/search/search-hit.css` if needed) show, only when `similarTo` is set, a visible text `search.similarTo` next to the row path, with an icon and a tooltip (text, not colour alone; theme variables from `master-screen/client/src/styles.css`; contrast 4.5:1). Text rendered as text, never HTML. Update `app/search/palette.spec.ts` (or a new `app/search/search-hit.spec.ts`) to check the label appears for a similar hit and not for an exact one. Depends on T001, T002. Load the frontend skills first.

**Checkpoint**: quickstart steps 1, 2 (labels) and 4 pass.

---

## Phase 4: User Story 3 - Similar names are never merged (P1)

**Goal**: near-duplicates and homonyms stay separate; exact always first.

**Independent Test**: fixture with "Merivale", "Merivala" and two documents titled "Aldric".

- [X] T008 [US3] In `srv/routes/docs.test.ts` add a fixture suite: "Merivale" and "Merivala" both present; searching "Merivale" lists both, exact first, the other with `similarTo`; searching "Merivala" the reverse; two documents with the same title are both listed; a similar hit never appears above an exact one for any query in the suite. Fix `searchIndex` in `srv/docs/index-cache.ts` only if a test fails. Depends on T005.

---

## Phase 5: User Story 2 - "Did you mean" (P2)

**Goal**: a suggestion line when exact results are missing or few; choosing it searches again.

**Independent Test**: unit test of the suggestion rule, client spec for the line.

- [X] T009 [US2] In `srv/docs/index-cache.ts` add `suggestFor(index, query, fold, exactCount)` returning the whole query with its first unknown word (no exact or prefix hit in the vocabulary) replaced by the closest vocabulary word, only when `exactCount` is under 3 (rule in [research.md](research.md), "Did you mean"; uses `closestWord` and `SearchIndex.vocabulary`), else `undefined`. Add cases to `srv/routes/docs.test.ts`: "Mervale" suggests "Merivale" and "capitano Mervale" suggests "capitano Merivale" (words as written in a title or alias, mapped back from the folded form), an exact query suggests nothing, 3 or more exact hits suggest nothing, a 3-letter word suggests nothing. Depends on T005.
- [X] T010 [US2] In `srv/routes/docs.ts` add `didYouMean` (the whole corrected query) to the `/search` response using `suggestFor`, per [contracts/search-api.md](contracts/search-api.md). Add a route test in `srv/routes/docs.test.ts`. Depends on T006, T009.
- [X] T011 [P] [US2] Client suggestion line: in `app/search/search-query.ts` keep `didYouMean` from the response in a signal (empty when absent or when the query is empty) and add a method that sets the query to it and searches again; render the line `search.didYouMean` as a button above the results in `app/search/search.html` and `app/search/palette.html` (CSS in `app/search/search.css` and `app/search/palette.css`). Visible focus, keyboard reachable, light and dark theme. Update `app/search/palette.spec.ts` to check the line appears with a suggestion, is absent without one, and that choosing it re-runs the search. Depends on T001, T002, T010. Load the frontend skills first.

**Checkpoint**: quickstart step 1 (suggestion) passes.

---

## Phase 6: User Story 4 - Same behaviour in the terminal (P2)

**Goal**: the assistant's `search_docs` gives the same hits and order and says "similar to".

- [X] T012 [US4] In `srv/cockpit-host/archive.ts` (`search`) carry `similarTo` from the result onto the hit (add an optional `similarTo` field to the `Hit` type in `srv/cockpit/ports.ts`) and in `srv/cockpit/tools.ts` (the `search_docs` handler, line ~980) end a similar hit's line with `(similar to <word>)`; do not change the limits (12 hits, SEARCH_LIMIT). Add a case to `srv/cockpit/cockpit-tools.test.ts`: same query as `searchIndex` gives the same paths in the same order and the similar hit carries the text. Depends on T005.

---

## Phase 7: Polish and release

- [X] T013 [P] Update `master-screen/API.md`: the `GET /search` row (similar matches, `similarTo`, `didYouMean`, max 30 hits) and the `search_docs` line (similar hits, same order). Edit only these lines. Depends on T010, T012.
- [X] T014 Run `cd master-screen/server && npm test` and `cd master-screen/client && npm run test:unit`; fix nothing outside this feature; report failures. Then run the quickstart manual steps in [quickstart.md](quickstart.md). Depends on all above.
- [X] T015 Release (main agent, not an executor): bump `master-screen/VERSION` minor, set the same version and release URL in `yllir/master-screen.json`, bump the framework patch in `yllir/.claude-plugin/plugin.json` (read the version from HEAD), add `yllir/news/<framework version>.md` (English, no technical terms: the search now finds documents even with a typo and says "similar to"; nothing to decide; documents untouched). One commit with only this feature's files and hunks, message `Typo-tolerant search ...; version X.Y.Z (master screen A.B.C)`, with `Refs #55`. Comment on #55 with progress.

---

## Dependencies and order

- T001, T002, T003 start in parallel. T004 after T003. T005 after T004.
- After T005: T006, T007, T008, T009, T012 are independent (T007 also needs T001, T002).
- T010 after T006 and T009; T011 after T010; T013 after T010 and T012; T014 and T015 last.
- Same-file tasks never run together: `index-cache.ts` (T004, T005, T008, T009), `docs.test.ts` (T005, T008, T009), `routes/docs.ts` (T006, T010), `palette.spec.ts` (T007, T011), `search-query.ts` (T007, T011).

## Parallel example

After T005: run T006 (route), T007 (row UI), T012 (terminal) at once; then T008 and T009 in sequence on `index-cache.ts`.

## Implementation strategy

- **MVP**: Phase 1 to 3 (typo found, labelled, ranked after exact) plus T008 (never merged).
- Then "did you mean" (Phase 5), then terminal text (Phase 6), then release.

## Phase 8: Convergence

- [X] T016 Run the manual steps of `quickstart.md` on a real master screen preview (typo, "similar to" label, "did you mean" line, public view, assistant search) and record the result in a comment on #55, per SC-001, SC-006 and US1 to US4 (partial)
- [X] T017 Make `search_docs` match `contracts/search-api.md` ("Assistant tool"): in `master-screen/server/src/cockpit/tools.ts` and `master-screen/server/src/cockpit-host/archive.ts`, give the assistant the `didYouMean` text (the whole corrected query) next to the hits and a "(similar to <word>)" mark per similar hit, with a test in `master-screen/server/src/cockpit-host/archive-similar.test.ts`, per FR-008 and plan: terminal parity (partial; today only the `similarTo` field is returned)
- [X] T018 [P] Replace the inline SVG copy of the icon in `master-screen/client/src/app/search/palette.html` with the lucide icon already available through `LucideAngularModule` in `palette.ts`, per FR-010 and the interface guidelines (unrequested)
- [X] T019 In `searchIndex` in `master-screen/server/src/docs/index-cache.ts`, sort tier 0 so that documents whose title has a word equal to every query word (whole word, folded) come before those that match only by prefix; ties keep today's order (score, title, path); add cases in `master-screen/server/src/routes/docs.test.ts` (a title "Meri" before "Merivale" for the query "Meri"; a body-only match after both), per FR-013 (partial)
