# Chat agent evaluation

Generated 2026-12-29T07:35:08+00:00 by `make eval` ([run_eval.py](run_eval.py)) on [golden.jsonl](golden.jsonl): 66 questions (rules, history, stats). Retrieval: hybrid (vector + full-text) (8869 embedded chunks), searched as the agent does (rules questions filtered to FIA documents).

| Metric | Score | Target |
|---|---|---|
| Retrieval hit@5 (rules + history) | 97% | 70% |
| … rules (FIA) | 94% | |
| … history (Wikipedia, summaries) | 100% | |
| Stats answers that used `query_stats` | 100% | 95% |
| Answer correctness (key facts), 66 answered | 98% | |
| … history | 95% | |
| … rules | 100% | |
| … stats | 100% | |
| Answers within the 160-word cap | 97% | |
| Seasons 2008-2022 (14 questions): retrieval hit@5 | 100% | |
| … stats answers that used `query_stats` | 100% | |
| … answer correctness | 93% | |

Retrieval misses: rules-11.  
Wrong answers: hist-17.  
Unanswered (providers busy): none.  
Over the word cap: rules-09, rules-12.
