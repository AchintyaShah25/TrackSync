# 0059: Chat polish: numbers in the text, labelled head-to-heads, race endings, a fair grader

- **Status:** Accepted
- **Date:** 2026-12-29
- **Milestone:** v2 (follows [0049](0049-cross-provider-tool-call-fallback.md) and
  [0050](0050-final-answer-retry-citations-glossary.md))

## Context
The production eval on 2026-12-28 (66 questions) scored 97% retrieval and 92% correctness.
The remaining misses and rough edges:
- **Chart instead of an answer:** stats-08 answered only "The chart above shows their
  finishing positions…", with no counts.
- **Wrong field:** stats-19 asked about qualifying and got the race count ("15 races to
  8"). `head_to_head` returns both counts, and the model picked the wrong one.
- **Missing ending:** hist-05, "How did the 2025 Canadian GP end?", listed the result but
  not that the race finished behind the safety car. `race_result` had no such information,
  though the laps record it (track status 4 on the last three laps).
- **Invented arithmetic:** hist-17 (Alonso, 2010) stated "231 + 25 + 18 = 274", a total no
  tool gave.
- **Grader false negative:** stats-28 said the data "isn\u2019t available", and the grader,
  looking for "not available", marked it wrong.
- **Length:** 7 of 66 answers ran past the 160-word beginner cap, 6 of them rules answers
  (up to 237 words). The cap was the last clause of the last rule.

## Options considered
1. **A second LLM pass** to check or shorten answers. It doubles free-tier requests on
   every long answer and adds latency.
2. **Truncate at a token limit.** Answers would be cut mid-sentence.
3. **Fix the causes in the prompt, the tool outputs and the grader**, measured by the same
   eval. No extra calls.

## Decision
Use option 3.

**Prompt** (`services/api/app/services/chat/agent.py`):
- A chart supports the answer and never replaces it; the key numbers always go in the text.
- Use numbers exactly as the tools return them: don't add, subtract or combine figures
  unless a tool gives the total. Prefer a tool's `summary` wording.
- The shape rule leads with the level's word cap ("Keep the answer under 160 words"),
  followed by the answer first in one or two sentences, then at most four bullets. `LEVEL`
  now carries the cap as a number, used by both the prompt and the eval.
- The 0050 rules are kept: no example terms and no glossary.

**Tools** (`services/api/app/services/chat/stats.py`):
- `head_to_head` adds a `summary` sentence that labels every count ("qualifying LEC 1-0
  NOR; races finished ahead…; race points…"). It also offers a qualifying-position series
  to chart beside the finishing one, and its description names each field.
- `race_result` adds `ending` when a safety car or VSC covers the final lap: "The race
  finished under the safety car (from lap N to the end…)", using the same period logic as
  `safety_cars`. It's `None` for a green finish, and also when track status isn't
  recorded (before 2023), so missing data never reads as "no safety car".

**Eval** (`evals/chat/run_eval.py`):
- The grader normalises curly quotes and spells "n't" as " not", as it already did for
  non-breaking spaces. "isn\u2019t available" now matches "not available".
- The golden set is unchanged: no accepted phrasing was added after seeing an answer.
  Re-grading the stored 2026-12-28 answers changes only stats-28 (92% → 94%).
- New metric: the share of answers within the beginner word cap, and which answers ran
  over.

## Consequences
- **Tests:**
  - `test_chat_stats.py` covers the summary labels, the qualifying series, and the ending
    (safety-car finish, green finish, and an old race without status).
  - `test_chat.py` pins the new prompt rules.
  - `test_eval_grader.py` checks that typography and contractions match while a different
    meaning still fails.
- **Results:** the next full eval against production measures the effect. The targets are
  stats-08, stats-19 and hist-05 answered correctly, and at least 95% of answers within the
  cap. hist-17 depends on the model's reasoning, so it's a hope rather than a target.
- **Unsolved:** prompt rules lower the odds of invented arithmetic and long answers, but
  they don't guarantee either. If a model keeps overrunning, option 1 is the next step, at
  a measured quota cost.
