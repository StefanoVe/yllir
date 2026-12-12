# Data model: Typo-tolerant global search

## SearchDoc (extended, in memory)
- `titleWords: string[]`: unchanged (folded words of the title).
- `aliasWords: Array<{ word: string; alias: string }>`: NEW. Folded words of each alias, with the alias as written.

## SearchIndex (extended)
- `vocabulary: string[]`: NEW. Distinct folded words of all titles and aliases, built with the index; used for "did you mean".

## SearchResult / SearchHit (extended)
- `similarTo?: string`: NEW. Present only on tier-1 results: the title or alias word as written that the query resembles. Absent means exact or prefix.

## SearchResponse (extended)
- `didYouMean?: string`: NEW. The whole query with its unknown word replaced by the closest real word; only when offered (see research.md).

## Rules
- A hit has `similarTo` if and only if at least one query word matched only by similarity.
- No fuzzy for words under 4 letters; distance limit 1 for 4-7 letters, 2 for 8 or more.
- Tier 1 never precedes tier 0; the total stays within the existing limit.
- Master-only flag unchanged.
