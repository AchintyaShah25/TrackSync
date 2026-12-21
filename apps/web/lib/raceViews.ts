import type { Availability, EventDetail } from "./api/types";

// Which race tabs a race can fill (decision 0046). Seasons before 2023 come from Jolpica:
// laps and positions, pit stops from 2011, no compounds, telemetry or track map (0045).

/** Telemetry, tyre compounds and the track map exist from this season (OpenF1). */
export const DETAILED_FIRST_SEASON = 2023;
/** Jolpica has pit stops from this season. */
export const PITS_FIRST_SEASON = 2011;

export type RaceView = "" | "laps" | "telemetry" | "strategy" | "forecast" | "track" | "replay";

export const RACE_TABS: { view: RaceView; label: string }[] = [
  { view: "", label: "Results" },
  { view: "laps", label: "Laps" },
  { view: "telemetry", label: "Telemetry" },
  { view: "strategy", label: "Strategy" },
  { view: "forecast", label: "Forecast" },
  { view: "track", label: "Track map" },
  { view: "replay", label: "Replay" },
];

/** The API's flags, or a best guess from older fields (snapshots recorded before 0046). */
export function availabilityOf(event: EventDetail): Availability {
  // Snapshots recorded before decision 0052 have no replay flag: a race trace means a replay.
  const replay = (event.total_laps != null && event.trace_sessions.includes("R")) || false;
  if (event.availability) return { ...event.availability, replay: event.availability.replay ?? replay };
  const laps = event.total_laps != null;
  const detailed = event.season >= DETAILED_FIRST_SEASON;
  return {
    laps,
    positions: laps,
    stints: laps && event.season >= PITS_FIRST_SEASON,
    compounds: laps && detailed,
    pit_stops: laps && event.season >= PITS_FIRST_SEASON,
    traces: event.trace_sessions.length > 0,
    forecast: laps && detailed,
    replay,
  };
}

const NEEDS: Record<Exclude<RaceView, "">, keyof Availability> = {
  laps: "laps",
  telemetry: "traces",
  track: "traces",
  strategy: "stints",
  forecast: "forecast",
  replay: "replay",
};

/** Can this race fill the view? Results always show (they explain their own gaps). */
export function hasView(event: EventDetail, view: RaceView): boolean {
  return view === "" || Boolean(availabilityOf(event)[NEEDS[view]]);
}

/**
 * The tabs to show. A race that hasn't been raced yet keeps every tab, so a visitor can see
 * what will appear after the weekend (each tab says the data is on its way).
 */
export function visibleTabs(event: EventDetail): RaceView[] {
  if (!event.has_data && event.season >= DETAILED_FIRST_SEASON) return RACE_TABS.map((t) => t.view);
  return RACE_TABS.map((t) => t.view).filter((v) => hasView(event, v));
}

/** Why a view is empty: never recorded for this season, or not loaded yet. */
export function unavailableReason(event: EventDetail, view: Exclude<RaceView, "">): { title: string; body: string } {
  const old = event.season < DETAILED_FIRST_SEASON;
  if (old) {
    switch (view) {
      case "telemetry":
      case "track":
        return {
          title: "Not recorded for this season",
          body: `Telemetry and car positions on track are freely available from ${DETAILED_FIRST_SEASON} on. For ${event.season}, see the results and the lap-by-lap chart.`,
        };
      case "strategy":
        return {
          title: "No pit stop data for this season",
          body: `Pit stops are recorded from ${PITS_FIRST_SEASON}, and tyre compounds from ${DETAILED_FIRST_SEASON}.`,
        };
      case "forecast":
        return {
          title: "Forecasts start in 2023",
          body: `The strategy forecaster needs tyre compounds, which are recorded from ${DETAILED_FIRST_SEASON} on.`,
        };
      case "laps":
        return { title: "No lap data", body: "Lap times for this race aren't available." };
      case "replay":
        return {
          title: "Replays start in 2023",
          body: `A replay needs a recorded lap of the circuit from the race itself, which we have from ${DETAILED_FIRST_SEASON} on. For ${event.season}, the lap-by-lap chart shows how the race unfolded.`,
        };
    }
  }
  switch (view) {
    case "telemetry":
      return { title: "No telemetry yet", body: "Telemetry appears after the weekly data update." };
    case "track":
      return { title: "No track data yet", body: "The map appears after the weekly data update." };
    case "strategy":
      return { title: "No stint data yet", body: "Tyre data arrives with the weekly update after the race." };
    case "forecast":
      return {
        title: "Forecast not available yet",
        body: "Forecasts need the race's lap data and a fitted model for the circuit; both update weekly.",
      };
    case "laps":
      return { title: "No lap data yet", body: "Lap times arrive with the weekly update after the race." };
    case "replay":
      return { title: "No replay yet", body: "The replay appears after the weekly data update." };
  }
}
