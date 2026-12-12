# Research: Typo-tolerant global search

## Edit distance
- **Decision**: Damerau-Levenshtein (optimal string alignment): insertion, deletion, substitution and swap of two neighbouring letters each cost 1. Bounded: stops as soon as the distance exceeds the limit.
- **Rationale**: Swapped letters are the commonest typo; bounded computation keeps the cost small. Written in a few lines, no dependency.
- **Alternatives**: plain Levenshtein (swap costs 2, misses "Merviale"); n-gram or phonetic matching (more false matches on invented names); a fuzzy library (new dependency for a 30-line function).

## Tolerance by word length (folded, letters and digits)
- **Decision**: fewer than 4 letters: no fuzzy. 4 to 7: distance 1. 8 or more: distance 2.
- **Rationale**: Short words differ by one letter often and mean different things; longer invented names tolerate more.
- **Alternatives**: a fixed distance of 1 (misses long names with two slips); a ratio (harder to explain and test).

## What is compared
- **Decision**: each query word against whole words of the title and of the aliases of each document (folded). Not the body (author decision 2026-12-12). A query word of 5 letters or more is compared both with the whole word and with the first N letters of it (N = length of the query word), so a half-typed word with a typo still matches (author decision 2026-12-12); words of 4 letters are compared with whole words only. A word that already matches exactly or by prefix anywhere in that document is never fuzzed.
- **Rationale**: spec FR-001, FR-007; keeps cost proportional to titles, not text.
- **Alternatives**: body fuzzing (rejected by the author: cost and false matches).

## Ranking
- **Decision**: tier 0 = every query word matches exactly or by prefix (today's ranking, unchanged). Tier 1 = at least one word matched only by similarity; ordered by total distance (fewest differences first), then a title match before an alias match, then today's score, then title, then path. Tier 0 keeps today's order (FR-011), except that documents whose title has a whole word equal to every query term come before the rest (FR-013, author decision 2026-12-12). Tier 1 is only appended after tier 0 and shares the 30-hit limit, so it never displaces tier 0.
- **Rationale**: FR-002, FR-006; "Merivale" and "Merivala" stay separate, exact first.

## "Did you mean"
- **Decision**: offered when tier 0 has fewer than 3 results and some query word has no exact or prefix hit anywhere in the vocabulary of titles and aliases. Proposes the whole query with that word replaced by the closest vocabulary word within tolerance, as written (ties: shorter distance, then alphabetical). The client searches the proposed query as it is.
- **Rationale**: FR-004. Vocabulary is built once with the index.
- **Alternatives**: suggest from body words (body not fuzzed); always show (noise).

## Aliases
- **Finding**: aliases are in the frontmatter (`aliases`, parsed in `yllir/scripts/lib/subjects.mjs`). The search index does not hold them today, so they are added to the indexed document (title words list), with the alias text kept to show "similar to <alias>".
- **Privacy**: aliases are indexed per view like the rest, so the public view never sees a master-only document.

## Terminal parity
- **Finding**: `search_docs` calls `archive.search`, which calls the same `searchIndex`. Sharing is by construction; the tool text gains "similar to" lines.
