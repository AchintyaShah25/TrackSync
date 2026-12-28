# Chat agent evaluation

Generated 2026-12-27T18:37:10+00:00 by `make eval` ([run_eval.py](run_eval.py)) on [golden.jsonl](golden.jsonl): 66 questions (rules, history, stats). Retrieval: hybrid (vector + full-text) (8476 embedded chunks), searched as the agent does (rules questions filtered to FIA documents).

| Metric | Score | Target |
|---|---|---|
| Retrieval hit@5 (rules + history) | 76% | 70% |
| … rules (FIA) | 53% | |
| … history (Wikipedia, summaries) | 95% | |
| Stats answers that used `query_stats` | 100% | 95% |
| Answer correctness (key facts), 66 answered | 94% | |
| … history | 90% | |
| … rules | 100% | |
| … stats | 93% | |
| Seasons 2008-2022 (14 questions): retrieval hit@5 | 100% | |
| … stats answers that used `query_stats` | 100% | |
| … answer correctness | 93% | |

Retrieval misses: hist-12, rules-05, rules-06, rules-07, rules-08, rules-10, rules-11, rules-15, rules-17.  
Wrong answers: hist-05, hist-17, stats-08, stats-19.  
Unanswered (providers busy): none.
