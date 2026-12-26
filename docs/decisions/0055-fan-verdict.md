# 0055: Fan verdict: a driver of the day vote and race rating instead of a community chat

- **Status:** Accepted
- **Date:** 2026-12-26
- **Milestone:** v2 (after the backlog; the owner asked for a post-race community feature)

## Context
The owner wanted somewhere signed-in fans could discuss each race for 2–3 days after it
ends, with guardrails against offensive posts.

A free-text chat was weighed first. Its problems for this project:
- **Moderation.** The nickname word list (decision 0053) works for short names, but
  sentences need context. A real filter would need an AI classifier: either the
  rate-limited free LLM quota or a new service.
- **Someone has to review reports, and that is the owner,** who is often offline. One
  offensive post seen by a reviewer costs the portfolio more than the feature adds.
- **An empty room.** A small site in the off-season would show a chat with no messages.
- **Live updates don't fit the free API,** which sleeps when idle.

The owner chose a lighter feature with no free text:
- Both votes open only after new races, from 2027 onwards.
- The window runs from 2 h after lights out to 72 h after lights out.
- Voters see the live split once they have voted; everyone sees the result when voting
  closes.

## Options considered
1. **Community chat with layered moderation:** a word list, a classifier, reports and a
   review queue. The fullest discussion, but every cost above.
2. **Driver of the day vote and 1–5 race rating.** Fixed choices, so nothing to moderate.
   It is still interesting with ten voters, and the ratings become a data series per season.
3. **Preset reactions on replay moments.** No moderation either, but less to show and harder
   to summarise.

Choices within option 2:
- **Which races:**
  - **(a) Only new races (chosen).** Exactly the owner's idea, but nothing to vote on until
    March 2027.
  - **(b) Rate any race since 2008.** Content from day one, but mixes fresh and looking-back
    ratings.
- **Showing results:**
  - **(a) Live tally.** Early votes sway later ones.
  - **(b) Only at close.** Looks empty all week.
  - **(c) After you vote (chosen).** Your vote isn't swayed, and voters see the split at once.
- **Nickname:** not needed. Only totals are ever shown, so a signed-in account is enough.

## Decision
Build option 2.

**Storage and writes.**
- One `race_votes` row per user per race: an optional driver of the day and an optional 1–5
  rating, at least one of them. The vote can be changed while the window is open.
- The API writes as the service role. Signed-in users can only read their own rows (the
  decision 0053 pattern).
- A trigger refuses writes outside the window, whoever sends them.
- **Candidates:** the race's own drivers once results load (Mondays, 06:00 UTC). Before that,
  the last race's drivers, the same entry list predictions use.

**Endpoints.**
- `GET /events/{id}/verdict` (public): the status. While open: the candidates and the voter
  count, with no split. Once closed: the split.
- `GET`/`PUT /me/votes/{id}`: your vote, plus the live split once you have voted. Writes are
  rate limited to 10 a minute per user.
- `GET /votes/open`: the race whose window is open now, or none.
- `GET /seasons/{y}/ratings`: average ratings and driver of the day winners for a season's
  closed races.

**Web.**
- **Race page:** a "Fan verdict" card on the Results tab. It also shows before results load,
  because they arrive a day into the window.
- **Static pages stay static.** The browser asks the API only from before the race until two
  days after the window closes; race pages are cached for up to a day. A closed result
  comes from the server render, and pages for races before the launch (2026-12-26) never
  call the API for it.
- **Season page:** a "Fan ratings" chart from 2027.
- **`/predict`:** a nudge while a window is open.
- **Ties** share the top spot.

## Consequences
- **Nothing to moderate.** Fixed choices carry no text, so there's no report queue, no word
  list for sentences and no AI moderation calls.
- **Dormant until the first 2027 race.** Race pages look exactly as before until then.
- **Multiple accounts.** One person with several email addresses can vote several times.
  The stakes are low, so this is accepted rather than defended against (no account-age
  gate or captcha).
- **Retention.** Votes are kept: a few hundred bytes per voter per race, far within the
  500 MB plan.
- **Testing.**
  - The browser tests move the launch date back (`NEXT_PUBLIC_VOTES_LAUNCHED`, set only in
    the e2e build) and set the browser clock just after a 2024 fixture race to see the cards.
  - The signed-in ballot is covered by a component test, since e2e has no real sign-in.
- **Revisit:**
  - If real traffic arrives in 2027, the chat could come back, reusing this window and the
    sign-in gate.
  - If ratings for past races turn out to be wanted, option (b) is a small change: a
    separate "looking back" rating with no window.
