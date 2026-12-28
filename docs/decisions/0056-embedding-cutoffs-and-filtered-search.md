# 0056: Count embedding cut-offs as unfinished, and search filtered sources exactly

- **Status:** Accepted
- **Date:** 2026-12-28
- **Milestone:** v2 (follow-up to [0027](0027-hybrid-retrieval-and-embeddings.md),
  [0034](0034-gemini-daily-embedding-quota.md) and [0041](0041-error-tracking-without-a-hosted-service.md))

## Context
The first chat eval against production, on 2026-12-27 (66 questions), measured rules
retrieval hit@5 at 53%, down from 76% on 2026-11-15. All 17 rules answers were still correct,
but the agent was working from the wrong passages.

**The first guess was wrong.** We suspected HNSW post-filtering: a single index over every
chunk returns about 40 neighbours (`hnsw.ef_search`) before the `source = 'fia'` filter runs.
A test that forces that plan does lose every FIA row. But an eval on a branch with exact
filtered search scored the same 53%, so production was not doing that.

**The cause was missing data, reported as finished.** A diagnostic mode in the eval
(`run_eval.py --diagnose`) ranks each half of the hybrid search alone:
- The vector half only ever ranked **297** FIA chunks: the General Provisions (Section A).
- The **Sporting Regulations (Section B, 393 chunks)** had no embeddings, so every Section B
  article was absent from the vector ranking. Section A passages filled the vector top 5 and
  fusion pulled them into the results.
- Full-text alone found 14 of 17 rules articles in its top 5; fused, it was 9.

The 2026-12-27 daily ETL run explains why:
- Gemini's per-day quota ran out partway through that document's four batches.
  `Embedder.embed` returns None for the whole document.
- `store_documents` then saved the document text-only (hash `pending`, so the next run
  retries it) but counted it as stored, not deferred.
- The summary read `rag_embedded: 631` of `rag_chunks: 1024` with no `rag_deferred`, and that
  was taken as "embeddings done". 1024 − 631 = 393.

## Options considered
1. **Count a cut-off as deferred, and fail the run on any non-quota failure.**
   - Pros: the run summary can no longer look complete while vectors are missing. A refused
     document turns the run red (as decision 0041 intends), instead of staying text-only
     behind a green tick every day.
   - Cons: a transient Gemini error fails a run; the next day retries.
2. **Keep the batches that did embed** (store vectors per chunk, embed the rest later).
   - Pros: saves quota on very large documents.
   - Cons: needs per-chunk hashing and partial-document state. The largest document (393
     chunks) fits easily in one day's 1,000-text quota, so this isn't needed.
3. **Exact vector search when a source filter is set** (a materialized CTE of that source's
   chunks, ordered by distance), whatever the cause.
   - Pros: removes the HNSW post-filter risk for good, at a few milliseconds per search
     (FIA is ~700 chunks).
   - Cons: did not change today's score, because the planner already ranks exactly at this
     size.

## Decision
Do options 1 and 3.
- **Option 1:** `store_documents` counts a document whose embedding stops partway as
  `rag_deferred` (quota) or `rag_embed_failed` (anything else). A document whose text is
  already stored is left alone. `check_embedding_outcome` fails the run when
  `rag_embed_failed` is non-zero.
- **Option 3:** `knowledge.search` ranks exactly whenever a `source` filter is set, so
  filtered recall doesn't depend on the planner choosing a sort over the HNSW index as the
  corpus grows. Unfiltered and season-only searches keep the index.

## Consequences
- "Embeddings done" now means `rag_deferred` and `rag_embed_failed` are both absent from the
  `run ok` line. An unembedded document is visible the day it happens.
- Search uses the true nearest chunks of the filtered source, and
  `services/api/tests/test_knowledge.py` guards that with the HNSW plan forced.
- `services/etl/tests/test_rag.py` covers the cut-off: counted as deferred, kept text-only,
  left alone on a second cut-off, and embedded the next day.
- The eval's `--diagnose` mode (workflow input `diagnose`) stays for future retrieval
  questions. It needs no LLM quota and about one embedding per question.
- The partial batches of a cut-off document are thrown away; revisit (option 2) only if a
  single document ever nears the daily quota.
- Revisit option 3 if one source passes about 20,000 chunks.
