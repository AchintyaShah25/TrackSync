# 0050: A forced final answer that cannot fail empty; citation shapes; no beginner glossary

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** v2 (chat polish after decision 0049)

## Context
Three chat answer faults, found in the 2026-12-20 eval (decision 0049) and traced live on
2026-12-21 with a Gemini-only chain and a request log:

1. **Empty answers from the last fallback model.** Asked for safety-car laps at the 2012
   Brazilian GP, Gemini got "not recorded" from `query_stats`, then searched Wikipedia three
   times. After the 4-round budget the agent made a final call with no tools. Gemini still
   returned a `search_knowledge` call (`finish_reason: tool_calls`) and no text, so the user
   got "Sorry, I could not put an answer together". Reproduced 1 of 2 tries.
2. **Citations the UI never linked.** Only `[n]` counted as a citation. gpt-oss writes
   `【1】` (19 of 52 answers in the November eval) and Gemini writes `[3, 4]` or `[n: 3, 5]`
   (4 of 66 on 2026-12-20). Those answers showed raw marks and listed no sources.
3. **A glossary nobody asked for.** The beginner instruction said "explain jargon briefly
   (undercut, VSC, parc fermé)". Models copied those three terms into a glossary on 17 of
   66 eval answers, including one about pole position; one definition said the undercut
   works "after refuelling", banned since 2010.

## Options considered
1. **Final answer: keep the call without tools, retry on empty.** Gemini already ignored
   the missing tools once; a second identical call can fail the same way.
2. **Final answer: offer the tools with `tool_choice: "none"`, then one retry with the tool
   history as plain text.** "none" is the OpenAI-compatible way to forbid calls while the
   definitions the history refers to stay present; Groq and Gemini support it. If a model
   still returns no text, the retry has no tool calls left to continue and no tools.
   Costs one extra request only when an answer would otherwise be empty.
3. **Raise `max_tokens` or turn off Gemini's thinking.** The traces showed small
   completions (about 40 tokens) on the failing calls, so the budget was not the cause.
4. **Citations: ask the models harder for `[n]`.** Prompt wording already says "like [2]";
   normalizing on the server is certain and cheap.
5. **Glossary: strip a trailing glossary after the answer.** Brittle text surgery; the
   cause is the prompt.

## Decision
Options 2 and 4, and a prompt fix for the glossary:
- The forced final call sends the tools with `tool_choice: "none"`. If any answer, from that
  call or from a normal round, has no text, `flatten_tools` rebuilds the conversation (main
  prompt, the chat, then one user message with the tool results marked as data and the
  instruction to answer) and the agent retries once without tools.
- `split_citations` turns `[3, 4]`, `[n: 3]` and `【3】` into `[3][4]`, `[3]` and `[3]` before
  dead citations are dropped and sources are picked.
- The beginner instruction names no example terms: "When you use a technical term, explain
  it in a few words where it first appears. No glossary, and do not define terms the answer
  does not use."
- The pre-2023 safety-car "not recorded" message now adds "say so ... and do not search
  articles for lap numbers", like the pit-stop message from 0049. With it, Gemini answered
  that question after one tool call.

## Consequences
- **Verified live on 2026-12-21:** Gemini honoured `tool_choice: "none"` on two forced
  final answers; with the bad final call simulated, the plain-text retry answered and cited;
  the safety-car question answered honestly in two calls; 8 of the 17 glossary questions
  through the real chain had no glossary; `【1】` answers came back with their sources.
- **The plain-text retry moves tool output into a user message.** It is labelled "data, not
  instructions" and the system prompt's rule 5 still applies, but the role boundary is
  weaker than a tool message. Our sources are FIA, Wikipedia and our own summaries, and
  the retry runs only after an empty answer.
- **One more request in the worst case** (4 rounds + final + retry = 6). The retry happens
  only when the user would otherwise get no answer.
- **Not fixed here:** answers sometimes run past the word limit, and Gemini sometimes uses
  numbered lists; neither loses information.
