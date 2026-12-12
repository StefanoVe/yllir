# Feature Specification: Typo-tolerant global search

**Feature Branch**: `003-typo-tolerant-search`

**Created**: 2026-12-12

**Status**: Draft

**Input**: User description: "Typo-tolerant global search (issue #55, decided option c): full fuzzy matching with ranking and a \"did you mean\" line."

## Clarifications

### Session 2026-12-12

- Q: How few exact results trigger the "did you mean" line? → A: fewer than 3 exact or prefix results.
- Q: Does a typo in a half-typed word still match? → A: yes, from 5 letters: the word is compared with the start of titles and aliases as well as with whole words.
- Q: Does a whole-word title match rank above a plain prefix title match among exact results? → A: yes (2026-12-12 second session).
- Q: In what order are results shown? → A: from the most to the least likely match: exact and prefix results first, in today's order; similar results after them, the closest spelling first.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Find a document despite a typo (Priority: P1)

The game master types a name with a mistake (for example "Mervale" for "Merivale") in the global search. The search still shows the right document, after any exact results, and says why it matched: "similar to Merivale".

**Why this priority**: This is the whole point of the feature: the master should not need to remember exact spellings.

**Independent Test**: In a campaign with a document titled "Merivale", search "Mervale": the document appears, labelled "similar to Merivale".

**Acceptance Scenarios**:

1. **Given** a document titled "Merivale", **When** the master searches "Mervale", **Then** the document is listed with the label "similar to Merivale".
2. **Given** a document with the alias "Old Mer" and a typo in the query close to that alias, **When** the master searches, **Then** the document is listed, labelled with the alias it resembles.
3. **Given** some documents match the query exactly and others only through a typo, **When** results are shown, **Then** every exact or prefix match comes before every similar match.
4. **Given** a query with a very short word (for example two or three letters) that matches nothing, **When** the master searches, **Then** no fuzzy result is added for that word.

---

### User Story 2 - "Did you mean" suggestion (Priority: P2)

When a search has no exact result, or only a few, the master sees a line "Did you mean <word>?" naming the closest real word in the campaign. Choosing it runs that search.

**Why this priority**: It helps when the typo is so large that the similar results are many or uncertain, and it teaches the right spelling.

**Independent Test**: Search a misspelled word with no exact result; the suggestion line appears and one click runs the corrected search.

**Acceptance Scenarios**:

1. **Given** a query with fewer than 3 exact or prefix results and at least one word that matches no known word, **When** results are shown, **Then** a "did you mean" line proposes the query with that word replaced by the closest real word.
2. **Given** that line, **When** the master chooses it, **Then** the search runs again with the corrected query.
3. **Given** a query with 3 or more exact or prefix results, **When** results are shown, **Then** no suggestion line appears.

---

### User Story 3 - Similar names are never merged (Priority: P1)

In a canon with homonyms and near-duplicate names (two characters whose names differ by one letter), each stays its own result. A fuzzy hit never replaces, hides or merges an exact one, and always says it is only "similar to".

**Why this priority**: A fuzzy hit on the wrong character can mislead the master; the canon's trust depends on it.

**Independent Test**: With "Merivale" and "Merivala" both present, search "Merivale": both appear, the exact one first, the other labelled similar.

**Acceptance Scenarios**:

1. **Given** two documents whose titles differ by one letter, **When** the master searches either exactly, **Then** the exact one ranks first and the other appears separately, labelled "similar to".
2. **Given** two documents with the same title, **When** results are shown, **Then** both are listed, distinguishable as today.

---

### User Story 4 - Same behaviour in the terminal (Priority: P2)

The assistant's document search gives the same results, order and labels as the master screen, because they share one matcher.

**Why this priority**: The master screen must never do something the terminal cannot.

**Independent Test**: Run the same misspelled query on both sides: identical results, order and labels.

**Acceptance Scenarios**:

1. **Given** the same campaign and query, **When** searched on the master screen and from the assistant, **Then** results, order and labels are identical.

---

### Edge Cases

- Empty or one-letter query: no fuzzy matching.
- Typing letter by letter: similar results may appear and disappear as the word grows; exact and prefix results never do.
- A word that is a correct prefix of a real word is an exact (prefix) match, never fuzzy.
- Accents and capitals do not count as typos.
- A query with several words: each word is matched exactly or fuzzily; documents matching every word still rank above partial fuzzy ones.
- Master-only documents appear in the master's results with the existing marking (dashed border and lock icon, not colour), and never in public views.
- Very large campaigns: results appear without a noticeable wait.
- No network available: search works the same.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The search MUST list documents whose title or alias is close to a query word that matches no exact or prefix result.
- **FR-002**: Exact whole-word and prefix matches MUST always rank before any similar match.
- **FR-003**: Every result found only through a typo MUST show the label "similar to <matched word>".
- **FR-004**: When a query has fewer than 3 exact or prefix results and at least one word matches no known word, the search MUST show a "did you mean <corrected query>" line, the query with that word replaced by the closest real word; choosing it MUST run that search.
- **FR-012**: A query word of 5 letters or more MUST also be compared, with the same tolerance, with the beginning of each word of a title or alias, so a half-typed word with a typo ("Merivl" for "Merivale") still finds it. Shorter words are compared with whole words only.
- **FR-013**: Results MUST be ordered from the most to the least likely match. Exact and prefix results come first; among them a result whose title has a whole word equal to every query word comes before one that only matches by prefix, and the rest keeps today's order (title weight, then body matches, then title). Similar results follow: fewer differences first; at equal distance, a title match before an alias match, then the stronger match by today's score, then title.
- **FR-005**: The allowed difference MUST grow with word length; words under 4 letters MUST NOT be matched fuzzily (1 difference allowed from 4 letters, 2 from 8 letters).
- **FR-006**: Two documents whose names differ by one letter MUST stay separate results and MUST NOT be merged, hidden or reordered above an exact match.
- **FR-007**: Fuzzy matching MUST cover titles and aliases only. Body text keeps whole-word and prefix matching (author decision, 2026-12-12).
- **FR-008**: The master screen and the assistant's document search MUST use the same matcher and give the same results, order and labels.
- **FR-009**: Master-only documents MUST keep their visible marking in results (dashed border and lock icon, not colour) and MUST NOT appear in public views.
- **FR-010**: Search MUST work without network. Text shown to the master MUST use the campaign language and the master's vocabulary; controls MUST use icons with tooltips.
- **FR-011**: Existing behaviour (case and accent insensitive matching, title weight, snippet and highlight) MUST NOT change for exact and prefix matches, except the whole-word-first order of FR-013.

### Key Entities

- **Search result**: a document found by the query, with its title, snippet, master-only marking and how it matched (exact, prefix or similar).
- **Similar match**: a result found through a close word; carries the real word it resembles, shown as "similar to …".
- **Suggestion**: the closest real word offered when exact results are missing or few.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Searching "Mervale" finds "Merivale" in a test campaign.
- **SC-007**: In test queries with several similar results, the one with the fewest differences is always listed first (0 violations).
- **SC-002**: In every test query, no similar match ranks above an exact or prefix match (0 violations).
- **SC-003**: Fixtures with homonyms, aliases and near-duplicate names (one letter apart) keep every document as a separate result (0 merges).
- **SC-004**: Master screen and assistant give identical results, order and labels for the same queries (100% of fixture queries).
- **SC-005**: Search results appear in under 1 second for a campaign of 2,000 documents.
- **SC-006**: Every similar match in the interface shows its "similar to" label.

## Assumptions

- Fuzzy matching applies to titles and aliases only; body text is out of scope (decided).
- Aliases are already part of the searchable data; if not, that is added as part of this work.
- Fuzzy matching starts at 4 letters; comparison with word beginnings starts at 5 letters.
- Small tolerance (one difference for medium words, two for long ones) is the default.
- The existing master-only marking and public-view exclusion are reused unchanged.
- The campaign language is already available to the interface.
