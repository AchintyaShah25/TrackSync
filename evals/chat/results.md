# Chat agent evaluation

Generated 2026-12-28T08:48:39+00:00 by `make eval` ([run_eval.py](run_eval.py)) on [golden.jsonl](golden.jsonl): 66 questions (rules, history, stats). Retrieval: hybrid (vector + full-text) (8869 embedded chunks), searched as the agent does (rules questions filtered to FIA documents).

| Metric | Score | Target |
|---|---|---|
| Retrieval hit@5 (rules + history) | 97% | 70% |
| … rules (FIA) | 94% | |
| … history (Wikipedia, summaries) | 100% | |
| Stats answers that used `query_stats` | 100% | 95% |
| Answer correctness (key facts), 66 answered | 92% | |
| … history | 90% | |
| … rules | 100% | |
| … stats | 90% | |
| Seasons 2008-2022 (14 questions): retrieval hit@5 | 100% | |
| … stats answers that used `query_stats` | 100% | |
| … answer correctness | 86% | |

Retrieval misses: rules-11.  
Wrong answers: hist-05, hist-17, stats-08, stats-19, stats-28.  
Unanswered (providers busy): none.
