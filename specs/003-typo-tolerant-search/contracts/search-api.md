# Contract: search

## GET /search?q=<text>&view=
Unchanged request. Response `SearchResponse`:

```json
{
  "query": "Mervale",
  "hits": [
    { "path": "world/people/merivale.md", "title": "Merivale", "snippet": "…", "masterOnly": false, "similarTo": "Merivale" }
  ],
  "didYouMean": "Merivale"   // the whole corrected query, e.g. "capitano Merivale"
}
```

- `similarTo` appears only on similar hits; exact and prefix hits are as today.
- `didYouMean` is the whole query with the unknown word replaced by the closest real word (as written in a title or alias). It appears only when fewer than 3 exact/prefix hits exist and a word of the query is unknown. The client just searches it again.
- Limit stays 30 hits; similar hits come last.
- `view=public` searches only public text, aliases included.

## Assistant tool `search_docs`
Same hits and order (same `searchIndex`). A similar hit's text line ends with `(similar to <word>)`; when `didYouMean` is set, the tool answer ends with `Did you mean: <word>`. Limit stays 12 hits.

## UI
- Result row: an icon with tooltip and a visible text "similar to <word>" (not colour alone), only on similar hits.
- Suggestion line above results: "Did you mean <corrected query>?"; choosing it sets the query and searches. Same in the search page and the palette.
- Texts via the client i18n in the campaign language; master vocabulary.
