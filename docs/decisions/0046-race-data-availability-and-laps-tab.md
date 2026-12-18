# 0046: Per-race data availability, hidden tabs, and a Laps tab on a compact lap-chart endpoint

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** v2
- **Implements:** [0039](0039-older-seasons-scope.md) (web and API side); data from
  [0045](0045-jolpica-laps-and-pits-for-2008-2022.md)

## Context
After 0045, races carry very different amounts of data:

| Seasons | Laps and positions | Pit stops and stints | Compounds | Telemetry and map | Forecast |
|---|---|---|---|---|---|
| 2023+ | yes | yes | yes | yes | yes (fitted circuits) |
| 2011-2022 | yes | yes (compound unknown) | no | no | no |
| 2008-2010 | yes | no | no | no | no |

**What existed before this decision:**
- Every race page showed all five tabs (results, telemetry, strategy, forecast, track).
- Each tab's empty state said the data "arrives with the weekly update", which is wrong
  for 2008.
- The site had no lap or position chart, so the lap data 0045 adds would only be reachable
  through chat.
- `EventDetail` reported results and trace sessions and `total_laps`, but nothing about
  stints, pit stops or compounds.

## Options considered
1. **Tabs:** keep every tab and fix the empty-state wording, or hide the tabs a race
   can't fill.
2. **Availability:** have the web infer it, which takes several requests per page and
   guesses by year; or have the API report it per event.
3. **Lap chart data:**
   - Reuse `/events/{id}/laps`, which is row-per-lap and paged, at about 250 KB raw for a
     race.
   - Or a dedicated columnar endpoint.
4. **Scope:** results only for old races (the smallest change), or a Laps tab for every
   season.

## Decision
- **The API reports availability.** `EventDetail.availability` is
  `{laps, positions, stints, compounds, pit_stops, traces, forecast}`, computed with
  `exists` subqueries in the event query. `forecast` means the race has compounds and its
  circuit has fitted model parameters.
- **New `GET /events/{id}/lapchart?session=R`** returns, per driver in finishing order:
  `grid`, `laps[]`, `positions[]`, `lap_time_ms[]` and `pit_laps[]`. A pit-lane start
  (grid 0) becomes null. It measures 4.5-6.6 KB gzipped on real 2008, 2012 and 2024 races.
- **The web hides the tabs a race can't fill:**
  - Telemetry and Track map need `traces`.
  - Strategy needs `stints`.
  - Forecast needs `forecast`.
  - Laps needs `laps`.
  - A hidden tab opened by URL explains why ("telemetry and tyre data start in 2023") and
    doesn't promise a weekly update. That wording stays only for recent races still
    loading.
- **A Laps tab for every season**, with a position chart (grid as lap 0, pit-lap markers,
  team colours) and a lap-time chart for selected drivers. Pit and outlier laps are hidden
  by default because there is no clean-lap flag before 2023.
- **The strategy chart** draws unknown-compound stints in a neutral colour, labelled
  "compound not recorded".
- **Chat stats** say "not recorded" for safety cars before 2023 and for pit stops before
  2011. They label stints without compounds, and `wins` counts from the first stored
  season.

## Consequences
- **Old races** show two to three useful tabs instead of five, two of which used to be
  empty.
- **Races from 2023** gain a position chart at no extra data cost.
- **One more endpoint to cache and test.** It is public and read-only, with the same
  cache headers as the other event routes.
- **Payload:** the payload grows with drivers × laps. About 25 cars × 78 laps (Monaco) is
  still about 8 KB gzipped, well inside the Render bandwidth budget.
- **If telemetry for older seasons ever becomes free**, the flags switch the tabs on
  without web changes.
