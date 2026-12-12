# Quickstart: validating typo-tolerant search

## Prerequisites
- `master-screen/server` dependencies installed; a test campaign with documents "Merivale" (alias "Old Mer"), "Merivala", and a long name such as "Thornwickshire".

## Automated
1. `cd master-screen/server && npm test` (matcher and docs tests).
2. `cd master-screen/client && npm test` (row label and suggestion line specs).

## Manual (see contracts/search-api.md)
1. Open the master screen, press Ctrl/Cmd+K, type `Mervale`: "Merivale" appears labelled "similar to Merivale"; "Did you mean Merivale?" appears.
2. Type `Merivale`: "Merivale" first, "Merivala" after it labelled "similar to Merivale"; no suggestion line.
3. Type `Mer`: prefix results as before, nothing similar.
4. Type `Thornwikshire` (two slips): "Thornwickshire" found; type a 3-letter wrong word: nothing fuzzy.
5. Switch to the public view: master-only documents never appear.
6. Ask the assistant to find "Mervale": `search_docs` returns the same hits and order, with "(similar to …)".
