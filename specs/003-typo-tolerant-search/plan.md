# Implementation Plan: Typo-tolerant global search

**Branch**: `003-typo-tolerant-search` | **Date**: 2026-12-12 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/003-typo-tolerant-search/spec.md` (issue #55, option c)

## Summary

Add a second matching tier to the existing search: titles and aliases are compared with a bounded edit distance when a query word has no exact or prefix hit. Similar results rank after every exact result and carry "similar to <word>". When exact results are few, a "did you mean" word is offered. One pure module serves both the master screen (`GET /search`) and the assistant's `search_docs` tool, so they cannot diverge. Body text is not fuzzed (decided). From 5 letters a query word is also compared with word beginnings (decided).

## Technical Context

**Language/Version**: TypeScript (Node.js server, Angular client)

**Primary Dependencies**: none new (own bounded edit-distance function; no library)

**Storage**: none; in-memory search index already cached per campaign

**Testing**: `node --test` / `npm test` in `master-screen/server`; Angular spec for the client row and suggestion line

**Target Platform**: local master screen on 127.0.0.1, offline

**Project Type**: web application (server + client + shared types)

**Performance Goals**: results in under 1 s for 2,000 documents

**Constraints**: exact/prefix behaviour unchanged; master-only marking and public view unchanged; texts in the campaign language

**Scale/Scope**: one matcher module, one index field, two response fields, two UI elements

## Constitution Check

`.specify/memory/constitution.md` is an unfilled template, so there are no speckit gates. The binding rules are those of `CLAUDE.md` and issue #55:

- Deterministic script does the mechanics: PASS (pure function, no agent).
- Master screen shows nothing the terminal cannot do: PASS (shared `searchIndex`, also used by `search_docs`).
- Master-only never reaches public views: PASS (no change to view filtering; aliases of a master-only document are indexed only in the master view).
- Text for the master uses campaign language and master vocabulary: PASS (new texts go through `client/src/app/i18n`; no "index", "canon", "frontmatter").
- Interface guidelines (icons with tooltips, contrast, theme variables): PASS, to verify in review; the UI brief loads `frontend-design` and `dashboard-design:dashboard-design`.
- Versioning: master-screen minor bump, matching pin in `yllir/master-screen.json`, framework patch bump, news file.

Re-check after design: no violations.

## Project Structure

### Documentation (this feature)

```text
specs/003-typo-tolerant-search/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/search-api.md
└── tasks.md             # created by /speckit-tasks
```

### Source Code (repository root)

```text
master-screen/
├── API.md                                   # GET /search and search_docs updated
├── shared/src/types.ts                      # SearchHit.similarTo, SearchResponse.didYouMean
├── server/src/docs/
│   ├── fuzzy.ts                             # NEW: bounded edit distance, tolerance, closest word
│   ├── fuzzy.test.ts                        # NEW
│   ├── index-cache.ts                       # alias words in SearchDoc; searchIndex second tier
│   └── docs.test.ts                         # fixtures: homonyms, aliases, near-duplicates
├── server/src/routes/docs.ts                # pass didYouMean through
├── server/src/cockpit-host/archive.ts       # search_docs text carries "similar to"
└── client/src/app/search/
    ├── search-hit.ts / search-query.ts      # "similar to" label, suggestion line
    ├── search.html, palette.html            # suggestion line
    └── *.spec.ts                            # client specs
```

**Structure Decision**: extend the existing docs search in place; the only new file is the pure matcher module.

## Complexity Tracking

No violations.
