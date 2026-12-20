# 0045: Seasons 2008-2022 from Jolpica: laps, pit-stop stints, curated colours, Actions backfill

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** v2
- **Implements:** [0039](0039-older-seasons-scope.md) (data side); the web side is
  [0046](0046-race-data-availability-and-laps-tab.md)

## Context
Decision 0039 chose to add seasons 2008-2022 with results, standings, lap times and pit
stops from Jolpica, after Milestone 4. Before building it we checked the sources and the
code (2026-12-18):

- **Jolpica** caps pages at 100 rows. A race has 750-1,400 lap rows, so 8-14 requests
  per race. Pit stops start in 2011; 2010 returns none. Old schedules give practice and
  qualifying dates without times.
- **FastF1 3.9.2** limits its own Jolpica calls to 200 an hour and raises
  `RateLimitExceededError` past that (its comment asks users not to change the limits).
  Its limiter also records refused calls. About 290 calls a season means about 1.5 hours
  a season, or about 22 hours for the 15 seasons.
- **Schema:** `laps.compound`, `tyre_life`, `stint`, `track_status` and
  `stints.compound` are nullable, so no migration is needed.
- **Model fitting** read every race lap with no season filter.
- **Size:** laps cost about 182 bytes a row locally. About 320,000 more laps is about
  60 MB, which takes production from about 76 MB to about 140 MB (500 MB limit).

## Options considered
1. **Call Jolpica directly** with our own limiter at its published 500/hour: about
   twice as fast. But it adds a second Jolpica client, and CLAUDE.md keeps Jolpica access
   behind FastF1.
2. **Keep FastF1 and wait out its cap:** about 22 hours of unattended run time, with no
   new client code.
3. **Stints from pit stops** with an unknown compound, or **no stints** before 2023.
   Stints from stops let the strategy timeline show when each car stopped. With no
   stints, that tab would be empty for 2011-2022.
4. **Team colours:** one neutral colour for all old teams (unreadable on a 20-car
   position chart), or a small curated map.
5. **How to run the backfill:** locally into production (needs the production database
   URL on a laptop), or GitHub Actions, which already holds that secret.

## Decision
- **Jolpica through FastF1, within its limits.** Laps (`lap_times`) and pit stops
  (`pit_stops`) are paged 100 rows at a time. When FastF1's hourly cap is hit, the call
  waits in 5-minute steps (up to 75 minutes) instead of failing the event.
- **The Jolpica path skips OpenF1.** Seasons before 2023 never call OpenF1. Laps get
  `lap_time_ms`, `position`, and `pit_in` on the stop lap and `pit_out` on the next lap.
  `stint` is "stops so far + 1". `compound`, `tyre_life` and `track_status` stay null and
  `is_accurate` is false.
- **Stints:** from 2011 they are built from pit stops with a null compound. Stops on or
  after a driver's last lap open no stint. Before 2011 there are no stints and `stint`
  is null, rather than a made-up one-stop race.
- **Model fitting** reads only `season >= 2023` (decision 0021's fit needs compounds).
  Loading old laps doesn't trigger a refit.
- **Team colours** come from a curated map (`transform/team_colors.py`):
  - Teams still racing keep their 2023 OpenF1 colour.
  - McLaren is silver until 2016 and Force India turns pink in 2017.
  - Defunct teams get a colour close to their livery.
  - A test keeps every pair of teams on the same grid at least 40 apart in RGB distance.
- **Schedules:** a session goes into `events.sessions` only when it has a time, so there
  are no fake midnight starts. The race keeps its start time.
- **Race summaries** (knowledge base) leave out the safety-car sentence when there is no
  track status. With no compounds they name the stop laps ("2 pit stops, on laps 23 and
  57") instead of compounds.
- **The backfill runs on GitHub Actions** with the new `seasons` input, which maps to
  `--seasons 2008-2022 --missing-only --time-budget-min 300`:
  - It runs newest season first.
  - It skips events already loaded.
  - It stops starting events after 5 hours and ends green ("partial"), listing what it
    didn't reach. The next run resumes there.
  - It doesn't refresh each race's knowledge; the daily full `--rag` run picks them up.
  - A final step prints table sizes only.

## Consequences
- **Run time:** about 22 hours spread over about 5 runs. Runs must not be queued
  together, because the `etl` concurrency group keeps only one pending run.
- **Charts:** the position chart works for every season. The lap-time chart works too,
  but it has no clean-lap flag before 2023, so the web app filters outliers itself.
- **Strategy tab:** for 2011-2022 it shows stop timing with an unknown compound. For
  2008-2010 it is hidden (0046).
- **Chat** can answer lap, position and stop questions for old races. It must say
  "not recorded" for safety cars and compounds there, not "none" (0046).
- **Knowledge base:** grows by about 300 Wikipedia articles and summaries (about 1,800
  chunks), about 2 days of the free Gemini embedding quota.
- **If FastF1 raises its cap**, or Jolpica offers an authenticated tier, backfills get
  faster with no code change. Live timing for older seasons stays out of scope (0004).

## Follow-up (same day): first production run
The 2022 run (GitHub run 50395367700, 71 minutes) loaded 20 of 22 races: 840 results,
21,156 laps, 1,119 stints. Jolpica then answered 502 and later 530 for every request. Two
races and the standings failed, and the standings exception ended the run, so the
database-size step was skipped.

Changes:
- Jolpica server errors (FastF1 reports only the reason phrase: 'Bad Gateway', 'Service
  Unavailable', 'Gateway Timeout', 'Internal Server Error', or none for 530) are retried
  after 1, 2, 5, 10 and 10 minutes. A real 'Bad Request' still fails at once.
- A failed standings call is recorded like a failed event, and later seasons still run.
- The size step runs after a failed backfill too.

## Follow-up (2026-12-19): backfill runs 1 and 2; phantom laps
- **Run 1** (GitHub run 50421964103, 5 h 19 min, ended "partial" on its time budget)
  loaded 2021, 2020, 2019 and 2018 rounds 1-3 with no failures. The database grew from
  83.4 MB to 93.0 MB, about 3 MB per season (2022's re-run earlier showed 83.4 MB in all).
  FastF1's 200 calls/hour cap sets the pace: about 100 minutes per season. Jolpica's own
  429s (41 in this run) each recovered after one 60-second retry.
- **Run 2** (run 50467810987) loaded 2018 rounds 4-21 except two, plus 2017, 2016 and
  2015 rounds 1-5 (database 103.1 MB). The 2018 Italian GP (round 14) and United States
  GP (round 18) failed with FastF1's `ValueError: All arrays must be of the same length`.
- **Cause:** Jolpica lists a few lap rows without a `position` after a driver retired
  (Monza 2018: Ricciardo on lap 46, but his laps stop at 23; Hartley, out on lap 1, on
  lap 6). FastF1's DataFrame parser fails on any page that holds such a row.
- **Change:** lap times and pit stops are now read through FastF1's raw result type
  (same rate limit, cache and paging) and parsed by our own code, which drops rows
  without a position and turns an unreadable lap time into a null instead of failing the
  race. Results and standings still use FastF1's DataFrames.
- `--missing-only` treats an event as loaded only when it has race results and race
  laps, so the next run retries both races.

## Follow-up (2026-12-20): backfill complete
- **Runs 3-5** (GitHub runs 50508035157, 50559088338, 50592596262) loaded the rest with
  no failed events. Run 3 retried the 2018 Italian and US GPs first and loaded them (925
  and 931 laps) with the raw-JSON parser. Run 5 ended "ok", not on its time budget.
- **In total** 2008-2022 took seven runs and about 25 hours: the 2022 run and its re-run,
  then five `seasons=2008-2021` runs. Jolpica answered about 40 "Too Many Requests" per
  run, each recovered after one 60-second retry.
- **Database:** 135.7 MB of 500 (laps 58.6 MB and 442,000 rows; knowledge base 29.5 MB;
  traces 27.7 MB; results 3.0 MB; stints 2.5 MB). Each old season adds about 3 MB, under
  the plan's 4 MB estimate. 19 seasons and 387 events.
- **The no-pit-data seasons were not much faster.** 2008-2010 skip the pit-stop call,
  but lap pages are most of the calls, so a season still took about 100 minutes.
