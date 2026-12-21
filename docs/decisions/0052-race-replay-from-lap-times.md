# 0052: Race replay from lap times and the race's fastest lap

- **Status:** Accepted
- **Date:** 2026-12-21
- **Milestone:** v2 ("Race replay animation on the track map", SPEC §8)

## Context
The v2 backlog asked for a race replay on the track map.
- **We store no car positions over time.** OpenF1's location feed has samples about 3.7
  times a second for every car for the whole race (decision 0004). Keeping that for every
  season does not fit a 500 MB database, which is why only downsampled 300-point laps are
  stored (decision 0006).
- **What we do store:** every driver's lap times and positions (decision 0045), and for
  2023+ races each driver's fastest race lap as a 300-point trace with x/y and speed.
- **The owner chose** to replay 2023+ races only, so each replay uses that race's own lap,
  and to put it in a new Replay tab.

## Options considered
1. **Store position samples for replays.** Accurate, but it adds raw telemetry to the
   database, which the free tier's 500 MB cannot hold for every season.
2. **Interpolate evenly between timing lines.** Cars would move at a constant speed, with
   no slowing for corners.
3. **Lap times plus the race's fastest lap.** Each car's race clock is the running sum of
   its lap times. Within a lap, a car sits where the fastest lap was at the same share of
   its lap time. Its speed profile comes from integrating distance over speed along that
   trace, so cars slow where the fastest car slowed. No new storage is needed.

## Decision
Option 3.
- **`GET /events/{id}/replay`** returns the race's fastest R-session lap as a path (x, y,
  and `t`, the time share at each point) plus SC and VSC periods. Periods come from
  `racemodel.events`, with red flags counted as SC like the chat stat. It is about 2.5 KB
  gzipped. The browser combines it with the lap chart, which the Laps tab already loads.
- **`Availability.replay`** is true when race laps and a race trace exist. Snapshots
  recorded earlier infer it from `trace_sessions`.
- **Missing lap times** (OpenF1 leaves about 5% of first laps empty) get the field median
  for that lap, or the driver's own median.
- **Timing tower:**
  - Its order changes at the line, like a real timing screen: most laps completed first,
    then who crossed first, and grid order before lap 1 ends.
  - Gaps are measured at the last line both cars crossed, so order and gaps always agree.
    The first build sorted by live track position, and the order then disagreed with the
    gaps.
  - Lapped cars show "+N laps", retired cars "Out", and "Pit" shows at the end of an
    in-lap and the start of an out-lap.
- **Drawing** is SVG like the track map (decision 0011), with a frame helper now shared
  between the two.
  - Cars are team-colour dots, and the second driver of a team is a ring (the
    dashed-teammate rule).
  - Up to three labelled drivers. Each label takes the first of four spots that doesn't
    overlap another.
- **Accessibility:**
  - No autoplay. With reduced motion, playback shows lap-end snapshots.
  - The tower is a table.
  - Pausing or scrubbing announces the top three through a polite live region and writes
    `?lap=`, so a moment can be shared.

## Consequences
- **One small request per replay**, and none of it changes the database budget.
- **An approximation.** Every car follows the fastest car's line and corner speeds. Pit
  stops show as slower laps, not trips down the pit lane. Overtakes happen smoothly
  between lines rather than at the exact corner.
- **2023+ only**, by the owner's choice. Races from 2008 to 2022 could reuse a recorded lap
  from the same circuit, but with today's layout. Revisit if that is wanted.
- **Data gaps:** a race without a race trace (a gap in OpenF1) gets no Replay tab.
