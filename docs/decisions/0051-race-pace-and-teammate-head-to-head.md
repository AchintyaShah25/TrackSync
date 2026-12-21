# 0051: Race pace from the lap chart; teammate head-to-heads per shared round

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** v2 ("Extra charts", SPEC §8)

## Context
The v2 backlog asked for a lap time distribution and a teammate head-to-head. Constraints:
- **Bandwidth.** Render's free tier allows about 5 GB a month, so the charts should not add
  heavy payloads.
- **Coverage.** Both charts should work for every season from 2008, where we have lap times
  and results but no telemetry or compounds (decision 0045).
- **Replacements.** Teams often had three drivers in a season because of mid-season
  replacements (five teams in 2024).

## Options considered
1. **Pace: a new endpoint with precomputed quantiles.** Small, but it duplicates data the
   Laps tab already loads (`/events/{id}/lapchart`, about 5 KB gzipped), and the clean-lap
   rule would then live in two places.
2. **Pace: compute in the browser from the lap chart.** No new request. It reuses
   `hiddenLaps`, the cut the lap-time chart already uses: in-laps, out-laps, and laps over
   107% of the driver's median.
3. **Head-to-head: compare drivers' season totals.** Mixes rounds the drivers never shared,
   and gives a stand-in a full-season comparison.
4. **Head-to-head: pairs per shared event.** A pair is two drivers who drove for the same
   team at the same event, and only those events count. A replacement forms a separate,
   smaller pair.

## Decision
Options 2 and 4.
- **Race pace** is a box plot per driver on the Laps tab:
  - The whiskers run from the 10th to the 90th percentile, the box covers the middle half
    (q1–q3), and a tick marks the median. Quantiles use linear interpolation.
  - It uses clean laps only, and drivers with fewer than 5 clean laps are named but not
    drawn.
  - Rows are sorted by median, fastest first. Drivers highlighted in the picker are solid;
    the rest are muted.
- **Teammate battles** is a section on each season page, served by a new endpoint,
  `GET /seasons/{y}/teammates` (about 1.3 KB gzipped for 2024).
  - It covers qualifying sessions ahead, races finished ahead, and race-plus-sprint points
    in shared rounds.
  - One rule decides who finished ahead, shared with the chat `head_to_head` stat:
    `ahead()` in `app/services/common.py`. A classified result beats a retirement,
    otherwise the lower position wins, and two retirements count for nobody.
  - Within a pair, the driver with more points is listed first. Teams are in constructor
    standings order.
- **Chart encoding:** one split bar per pair.
  - The leader's share is solid team colour on the left.
  - The teammate's share is a lighter team colour with a hatch pattern, so the split does
    not rely on colour alone.
  - A dashed line marks the even split.
  - Pairs with fewer than 3 shared rounds are listed as text, not drawn.
- **Found on the way:** the URL choice parser (`parseChoice`) upper-cased the value and then
  compared it exactly. Lowercase choices therefore never matched, and the Laps tab's
  "All laps" toggle did nothing. It now matches case-insensitively and returns the option's
  own spelling.

## Consequences
- **No extra request on the Laps tab.** The season page makes one more server-side request,
  cached for a day like the other season data.
- **The charts work for every season** that has lap times or results, from 2008. A season
  in progress shows its pairs once they have shared 3 rounds.
- **Pace is only as good as the clean-lap cut.** A long safety-car period inside 107% of
  the median (rare) still counts as racing laps.
- **Points use race and sprint results only.** Penalties applied later through the
  standings, which are rare, are not reflected.
