# 0053: Prediction leaderboard: API-only writes, scores computed on read, moderated nicknames

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** v2 (the SPEC M3 optional item, "race prediction leaderboard")

## Context
Signed-in users pick the podium and the fastest lap before each race, and a public season
leaderboard ranks them.
- **No race to predict yet.** It's the 2026-27 off-season and the 2027 calendar isn't
  loaded.
- **Owner's choices:**
  - The page opens by itself when the calendar loads.
  - Players choose a public nickname, and emails are never shown.
  - Scoring is 5 per exact podium spot, 2 per podium driver in the wrong spot, and 3 for
    the fastest lap (at most 18 a race).
  - Nicknames must not be vulgar or inappropriate.
- **The existing `/me` tables** (decision 0030) let signed-in users write their own rows
  directly through Supabase's REST API. That is fine for preferences, but not for a
  competition, where the lock time and the name rules must hold.

## Options considered
1. **Users write their own rows (as `/me` does), with checks in the API.** Anyone can skip
   the API and write a late prediction or a rude nickname with their own token.
2. **The API writes as the service role; users can only read their own rows.** All checks
   live in one place and can't be skipped. A trigger also refuses late predictions, even
   from the service role.
3. **Scores stored by an ETL step after each race.** Fast reads, but another job to run and
   scores that can go stale if results are corrected.
4. **Scores computed when read.** Predictions are a few rows per player per race, so a
   query joins them with race results and lap times.
5. **Nickname moderation by an AI model.** Free-tier rate limits, a network call on every
   save, and results that vary from run to run.
6. **A curated term list with normalization.** Deterministic, offline and testable, but it
   can't catch everything.

## Decision
Options 2, 4 and 6.
- **Tables** (migration `20261221120000_predictions.sql`):
  - `players` (nickname, a case-insensitive unique key, `hidden`).
  - `predictions` (p1, p2, p3 and the fastest lap; the podium must be distinct).
  - Row-level security gives signed-in users `select` on their own rows only. Insert,
    update and delete are revoked from `authenticated` and `anon`.
  - The trigger `predictions_before_lights_out` refuses any write once `race_start_utc` is
    past or missing.
- **API:**
  - `GET /predictions/open`: the next race and its entry list, or `off-season`. The entry
    list is the drivers of the latest raced event; for a season's first race it comes from
    the previous season, with a note that line-ups may change.
  - `GET /predictions/leaderboard/{season}`: the top 100 by points, then exact spots.
    Ties share a rank. This replaces the plan's "earlier prediction" tie-break, which was
    hard to explain.
  - `GET/PUT /me/player` and `GET /me/predictions`, plus `PUT /me/predictions/{event_id}`,
    which needs a nickname, refuses picks outside the entry list (422) and late saves (409),
    and is limited to 10 writes a minute per user.
  - The fastest lap is the quickest race lap in `laps`, ignoring deleted laps.
- **Nickname rules** (`app/services/nicknames.py`, `nickname_terms.py`):
  - **Format:** 3–20 ASCII letters, digits, spaces, `-` or `_`.
  - **Two leetspeak readings:** 1 is read as i and as l, and 0/3/4/5/7/8/9 become letters.
  - **Matching:** each term is a pattern in which every letter may repeat, so "fuuuck"
    matches and "kkk" needs three k's.
  - **Two tiers:** unambiguous terms are blocked anywhere in the name. Terms that hide
    inside innocent words are blocked only as whole words; the cases tested are
    Cassandra, Scunthorpe, Dickens, Therapist, Grapes, Torpedo, Analyst, Raccoon, Spicy,
    Swanky and Bobsled.
  - **Also blocked:** reserved names (admin, moderator, official, tracksync, FIA,
    Formula 1, …) and any real driver's full name or code.
  - **Message:** rejections say only "Please choose a different nickname."
- **Web:**
  - `/predict`, linked in the header from tablet width up and in the footer on phones.
    It has the rules, the open race with a countdown and the pick form, your predictions
    with points, and the season leaderboard.
  - The account page gets a nickname field.

## Consequences
- **Opens by itself.** The form opens when the weekly ETL loads the 2027 calendar, with no
  deploy.
- **Scores always match the latest results**, with no extra job. Reads cost a small join.
- **The word list can't catch everything.** The owner backstop is one SQL update:
  `update players set hidden = true where nickname_key = '…'` drops a player from the
  board, and an update to `nickname` and `nickname_key` renames them. New terms go in
  `nickname_terms.py` with a test case.
- **Entry lists before the first race of a season come from the previous season**, so a
  rookie can't be picked until the first results load.
- **Found on the way:**
  - The e2e "no sideways scroll" check compared with `window.innerWidth`. On a mobile
    viewport that grows with overflowing content, so the check could never fail. It now
    uses `clientWidth`.
  - The corrected check caught two real overflows. The header with the new link, fixed
    by showing the link from tablet width up. And the teammate battles' screen-reader
    table (decision 0051), which made season pages scroll sideways on phones, fixed by
    putting `sr-only` on a wrapper.
