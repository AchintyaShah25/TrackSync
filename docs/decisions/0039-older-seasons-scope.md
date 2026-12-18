# 0039: Seasons 2008-2022: Jolpica depth, after Milestone 4

- **Status:** Accepted (implemented 2026-12-18 by [0045](0045-jolpica-laps-and-pits-for-2008-2022.md) and [0046](0046-race-data-availability-and-laps-tab.md))
- **Date:** 2026-11-16
- **Milestone:** v2
- **Refines:** the SPEC §8 backlog item "Backfill seasons 2018-2022"; builds on
  [0004](0004-session-data-from-openf1.md)

## Context
The owner wants more seasons. v1 covers 2023 onward because OpenF1, the free source of
laps, stints, telemetry and X/Y position, starts there. Checked 2026-11-16: OpenF1
returns "No results found" for 2018, 2021 and 2022 sessions. Jolpica-F1 (via FastF1's
Ergast interface) has results and standings back to 1950, lap times from 1996 and pit
stops from 2011. Tyre compounds, telemetry and positions on track are not available
for free before 2023 (F1TV-authenticated live timing, rejected in 0004).

## Options considered
1. **When:** before Milestone 4, inside it, or after it. Doing it first would put breadth
   ahead of polish.
2. **Depth:** results and standings only; results plus Jolpica lap times and pit stops;
   or full depth through paid live timing (breaks the $0/month goal).
3. **Range:** 2018-2022 (the original backlog item), 2014-2022 (hybrid era), or further
   back.

## Decision
The owner's choices:
- **After Milestone 4**, as the first v2 item.
- **Results, standings, lap times and pit stops** from Jolpica. Pages for those seasons
  hide telemetry, the track map and tyre strategy; chat stats and Wikipedia history
  cover them.
- **Back to 2008** (first chosen as "further back than 2018", then fixed at 2008 by the
  owner the same day). That is 15 seasons, about 294 races. Lap times exist for all of
  them; Jolpica pit stops start in 2011, so 2008-2010 show results, standings and lap
  charts but no pit stops.

## Consequences
- **Pages must handle missing data per season** (no stints, telemetry or track map),
  with clear empty states rather than errors. The forecaster stays 2023+: it needs
  compounds and stint data to fit degradation.
- **Database budget:** results are small, but Jolpica lap times are about 1,000 rows a
  race, so roughly 300,000 lap rows for 2008-2022. Measure with `make db-size` on one
  season before backfilling the rest (Supabase free is 500 MB).
- **Jolpica rate limits** (a few requests a second, a few hundred an hour) make a deep
  backfill take many hours; it would run season by season, cached like OpenF1.
- **Identity mapping:** older drivers, teams and circuits need ids and team colors that
  OpenF1 doesn't provide for those years; colors need a fallback.
- The knowledge base gains Wikipedia season and race articles for the added years,
  which costs Gemini embedding quota (0034).
