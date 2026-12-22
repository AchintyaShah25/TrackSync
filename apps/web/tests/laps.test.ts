import { describe, expect, it } from "vitest";

import type { Availability, EventDetail, LapChartResponse } from "@/lib/api/types";
import {
  defaultLapDrivers,
  describePositions,
  hiddenLaps,
  lapTimeRows,
  ordinal,
  positionRows,
} from "@/lib/charts/laps";
import { hasView, unavailableReason, visibleTabs } from "@/lib/raceViews";

const ALL: Availability = {
  laps: true,
  positions: true,
  stints: true,
  compounds: true,
  pit_stops: true,
  traces: true,
  forecast: true,
  replay: true,
};

function event(season: number, availability: Partial<Availability>, has_data = true): EventDetail {
  return {
    id: season * 100 + 1,
    season,
    round: 1,
    name: "Test Grand Prix",
    slug: "test-grand-prix",
    format: "conventional",
    circuit_id: "test",
    circuit_name: "Test",
    locality: null,
    country: null,
    race_start_utc: null,
    sessions: [],
    has_data,
    drivers: [],
    data_sessions: ["R"],
    trace_sessions: [],
    total_laps: 50,
    availability: { ...ALL, ...availability },
  };
}

describe("race tabs follow data availability (decision 0046)", () => {
  // Why: a 2024 race has everything; hiding any tab there would lose a feature.
  it("shows every tab for a fully loaded race", () => {
    expect(visibleTabs(event(2024, {}))).toEqual(["", "laps", "telemetry", "strategy", "forecast", "track", "replay"]);
  });

  // Why: snapshots recorded before decision 0052 have no replay flag; a race trace and race
  // laps still mean the race can be replayed, and no race trace means no Replay tab.
  it("infers the replay flag for older snapshots", () => {
    const old: Partial<Availability> = { ...ALL };
    delete old.replay;
    const withTrace = { ...event(2024, {}), availability: old as Availability, trace_sessions: ["Q", "R"] };
    expect(hasView(withTrace, "replay")).toBe(true);
    expect(hasView({ ...withTrace, trace_sessions: ["Q"] }, "replay")).toBe(false);
  });

  // Why: 2011-2022 races have laps and pit-stop stints but no telemetry, compounds or model.
  it("shows results, laps and strategy for a 2012 race", () => {
    const e = event(2012, { compounds: false, traces: false, forecast: false, replay: false });
    expect(visibleTabs(e)).toEqual(["", "laps", "strategy"]);
  });

  // Why: before 2011 there are no pit stops, so the strategy tab would be empty.
  it("shows results and laps only for a 2009 race", () => {
    const e = event(2009, { stints: false, pit_stops: false, compounds: false, traces: false, forecast: false, replay: false });
    expect(visibleTabs(e)).toEqual(["", "laps"]);
    expect(hasView(e, "strategy")).toBe(false);
  });

  // Why: an upcoming 2026 race keeps its tabs so visitors see what will appear after the weekend.
  it("keeps every tab for an upcoming race", () => {
    const none = { laps: false, positions: false, stints: false, compounds: false, pit_stops: false, traces: false, forecast: false };
    expect(visibleTabs(event(2026, none, false))).toHaveLength(7);
  });

  // Why: an old race's empty view must say the data was never recorded, not promise a weekly update.
  it("explains missing views by era", () => {
    expect(unavailableReason(event(2010, {}), "telemetry").body).toMatch(/from 2023/);
    expect(unavailableReason(event(2009, {}), "strategy").body).toMatch(/from 2011/);
    expect(unavailableReason(event(2025, {}), "telemetry").body).toMatch(/weekly/);
    expect(unavailableReason(event(2012, {}), "replay").title).toBe("Replays start in 2023");
  });
});

const DATA: LapChartResponse = {
  event_id: 201220,
  session: "R",
  total_laps: 4,
  drivers: [
    { id: "button", code: "BUT", full_name: "Jenson Button", number: null, team_id: "mclaren", team_name: "McLaren", color_hex: "#8C9196" },
    { id: "alonso", code: "ALO", full_name: "Fernando Alonso", number: null, team_id: "ferrari", team_name: "Ferrari", color_hex: "#F91536" },
    { id: "senna", code: "SEN", full_name: "Bruno Senna", number: null, team_id: "williams", team_name: "Williams", color_hex: "#37BEDD" },
  ],
  series: [
    { driver_id: "button", grid: 2, laps: [1, 2, 3, 4], positions: [1, 1, 2, 1], lap_time_ms: [90000, 95000, 99000, 89000], pit_laps: [2] },
    { driver_id: "alonso", grid: 7, laps: [1, 2, 3, 4], positions: [3, 2, 1, 2], lap_time_ms: [91000, 90500, 90400, 90300], pit_laps: [] },
    { driver_id: "senna", grid: null, laps: [1], positions: [18], lap_time_ms: [130000], pit_laps: [] },
  ],
};

describe("lap chart data", () => {
  // Why: lap 0 must be the grid so the chart shows places gained off the start.
  it("puts the grid at lap 0 and ends a retired car's line at its last lap", () => {
    const rows = positionRows(DATA);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ lap: 0, button: 2, alonso: 7 });
    expect(rows[0].senna).toBeUndefined(); // pit-lane start: no grid slot
    expect(rows[3]).toMatchObject({ button: 2, alonso: 1 });
    expect(rows[2].senna).toBeUndefined();
  });

  // Why: in- and out-laps and slow laps would squash the scale and hide real pace.
  it("hides in-laps, out-laps and laps over 107% of the median", () => {
    expect([...hiddenLaps(DATA.series[0])].sort()).toEqual([2, 3]);
    const slow = { ...DATA.series[1], lap_time_ms: [120000, 90500, 90400, 90300] };
    expect(hiddenLaps(slow).has(1)).toBe(true);
  });

  // Why: the toggle must bring every timed lap back.
  it("builds lap-time rows in seconds, filtered unless all laps are asked for", () => {
    const clean = lapTimeRows(DATA, ["button", "alonso"]);
    expect(clean.map((r) => r.lap)).toEqual([1, 2, 3, 4]);
    expect(clean[1].button).toBeUndefined();
    expect(clean[0]).toMatchObject({ button: 90, alonso: 91 });
    const all = lapTimeRows(DATA, ["button"], true);
    expect(all.map((r) => r.button)).toEqual([90, 95, 99, 89]);
  });

  // Why: the default highlight is the podium front, and the screen-reader summary names the story.
  it("defaults to the top two and summarises winner and biggest climb", () => {
    expect(defaultLapDrivers(DATA)).toEqual(["BUT", "ALO"]);
    const text = describePositions(DATA);
    expect(text).toContain("Jenson Button finished first from 2nd on the grid");
    expect(text).toContain("Fernando Alonso gained the most places: 5");
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
  });
});
