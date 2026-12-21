# 0049: Tool calls survive a mid-answer fallback between providers

- **Status:** Accepted
- **Date:** 2026-12-20
- **Milestone:** v2

## Context
The chat answers through a chain of free models (decision 0036): Groq `gpt-oss-120b`,
then `qwen3.8-27b` and `gpt-oss-20b` on Groq, then Gemini `gemini-2.5-flash`. One answer
takes several rounds: the model calls a tool, reads the result, and answers. When the
first model hits its rate limit between rounds, the next model receives a conversation
that already holds the first model's tool calls.

The 2026-12-20 chat eval (66 questions, decision 0045 seasons added) answered nothing
for its first 9 questions:
- **Gemini** rejected every such conversation with HTTP 400: "Function call is missing a
  thought_signature". Gemini signs its own tool calls (`extra_content.google.
  thought_signature`) and requires a signature on every earlier call; Groq's calls have
  none.
- **gpt-oss-20b** sent `"season": null` for the optional season of `search_knowledge`.
  Groq validates tool calls against the schema (`integer`) and rejected the call.
- **qwen3.8-27b** once produced a malformed tool call. That is a model error; the chain
  already moves on without benching the model.

So once `gpt-oss-120b` was rate-limited, every fallback failed and the chat said "all
providers are busy". Live users meet the same path whenever Groq is busy mid-answer.

## Options considered
1. **Restart the whole answer on the fallback model.** Avoids mixed histories, but redoes
   every tool call and costs more quota per answer on the busiest days.
2. **Drop earlier tool calls when switching to Gemini, keeping only their results as
   text.** Works, but changes what the model sees and loses the call/result pairing that
   citations rely on.
3. **Give unsigned calls Google's documented placeholder signature
   (`skip_thought_signature_validator`) when sending to Gemini, and make the optional
   `season` arguments nullable.** Small, keeps the conversation as it is, and leaves
   Gemini's own signatures untouched.

## Decision
Option 3. `OpenAICompatClient` adds the placeholder to unsigned assistant tool calls in
requests to Gemini only (a copy; the agent's list is unchanged). `search_knowledge` and
`simulate_strategy` declare `season` as `["integer", "null"]`; both already treated a
missing season as "any". All four models were checked live with the new schema, and
Gemini answered correctly from a Groq tool call carrying the placeholder.

## Consequences
- A busy minute on Groq now falls through to Gemini mid-answer instead of failing.
- The placeholder skips Gemini's signature check for those calls; Google documents it for
  exactly this case (histories from other models). If Google withdraws it, option 2 is
  the fallback.
- Tests cover the placeholder (Gemini only, real signatures kept, input not changed) and
  the nullable schema.
- The eval runs with a longer pause between questions (10 s) so it measures answers,
  not Groq's per-minute token limit.

## Follow-up (2026-12-21)
The empty final answer from Gemini that this eval found (stats-28) is traced and fixed in
decision 0050, with the citation shapes and the beginner glossary.
