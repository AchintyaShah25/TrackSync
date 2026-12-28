# 0056: Exact vector search when the chat filters by source

- **Status:** Accepted
- **Date:** 2026-12-28
- **Milestone:** v2 (follow-up to [0027](0027-hybrid-retrieval-and-embeddings.md))

## Context
The first chat eval run against production, on 2026-12-27 (66 questions, 8,476 embedded
chunks), measured rules retrieval hit@5 at 53%, down from 76% on 2026-11-15 (local, 982
embedded chunks, most of them FIA). The rules questions and the FIA documents (2026 Sporting
Regulations issue 9, General Provisions issue 3) had not changed. All 17 rules answers were
still correct, but the agent was working from weaker context.

The cause is in the vector half of `knowledge.search`:
- There is one HNSW index over all chunks. Rules questions filter to `source = 'fia'`, which
  is about 690 chunks, roughly 8% of the corpus once 2008-2026 Wikipedia and summaries were
  embedded.
- pgvector's HNSW scan returns only about `hnsw.ef_search` (default 40) neighbours, and the
  join filter on `rag_documents.source` runs after the scan.
- In a test that forces this plan, 40 rows come out of the index and 0 survive the filter.
  In production a few survive, but they are whichever FIA chunks ranked near the top across
  the whole corpus, not the nearest FIA chunks. Reciprocal rank fusion still gives them high
  ranks, so they push good full-text hits out of the top 5.
- A retrieval-only run on 2026-12-28, where 30 of 37 queries fell back to full-text because
  the Gemini quota was spent, scored rules at 82%. The vector half was making results worse
  than full-text alone.

The agent's `search_knowledge` tool uses the same function, so live chat had the same
weakness.

## Options considered
1. **Exact search when a source filter is set** (a materialized CTE of that source's
   chunks, then order by distance).
   - Pros: deterministic, perfect recall, a small SQL change, no schema change, and
     testable locally.
   - Cons: cost grows with the size of one source. That is negligible today (FIA ~700
     chunks, about 2 MB of vectors).
2. **`hnsw.iterative_scan = relaxed_order`** (pgvector 0.8).
   - Pros: keeps the index.
   - Cons: still approximate; needs `SET LOCAL` inside a transaction behind Supabase's
     transaction pooler; a scan cap (`max_scan_tuples`) to tune.
3. **Raise `hnsw.ef_search`.**
   - Pros: one setting.
   - Cons: only shrinks the problem, and slows every search.
4. **A partial HNSW index per source.**
   - Pros: exact filter, indexed.
   - Cons: `source` lives on `rag_documents`, so it would have to be copied onto
     `rag_chunks`. That is a migration, an ETL change, and a backfill.

## Decision
Use option 1. A search with a `source` filter computes the exact nearest chunks of that
source. Searches without one, including season-only filters, which also match every
season-less document, keep the HNSW index.

## Consequences
- Rules questions get the true nearest FIA passages. The full-text half, fusion, candidate
  counts and the response shape are unchanged.
- `services/api/tests/test_knowledge.py` reproduces the old failure: it forces the HNSW plan
  with 60 nearer Wikipedia chunks and asserts that a FIA-filtered search still returns FIA.
- Revisit if one source grows past about 20,000 chunks. Option 4, or option 2 once
  pgvector's iterative scans are routine on Supabase, would then be cheaper.
- The word-frequency cache in `knowledge.py` is per process, so tests that use their own
  database must clear it.
