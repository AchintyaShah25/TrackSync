import { describe, expect, it } from "vitest";

import type { DriverRef, LapChartResponse, LapChartSeries, TeammatesResponse } from "@/lib/api/types";
import { describeH2H, h2hRows } from "@/lib/charts/headToHead";
import { describePace, MIN_PACE_LAPS, paceRows, quantile } from "@/lib/charts/laps";

function driver(id: string, code: string, team = "t"): DriverRef {
  return { id, code, full_name: id, number: null, team_id: team, team_name: team, color_hex: "#123456" };
}

function series(driver_id: string, times: (number | null)[], pit_laps: number[] = []): LapChartSeries {
  return {
    driver_id,
    grid: 1,
    laps: times.map((_, i) => i + 1),
    positions: times.map(() => 1),
    lap_time_ms: times,
    pit_laps,
  };
}

describe("race pace distribution (decision 0051)", () => {
  // Why: the box plot's numbers must be standard quantiles, not an off-by-one variant.
  it("interpolates quantiles linearly", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([10, 20, 30, 40, 50], 0.25)).toBe(20);
    expect(quantile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.1)).toBe(2);
  });

  // Why: pit laps and slow laps (safety cars) would make every box meaningless; drivers with
  // a handful of laps would rank on noise; the order must be fastest median first.
  it("uses clean laps only, drops short races and sorts by median", () => {
    const slow = [80000, 80200, 80400, 80600, 80800, 81000];
    const fast = [79000, 79100, 79200, 79300, 79400, 79500, 95000];
    const data: LapChartResponse = {
      event_id: 1,
      session: "R",
      total_laps: 8,
      drivers: [driver("slow", "SLO"), driver("fast", "FAS"), driver("dnf", "DNF")],
      series: [
        // lap 3 is an in-lap and lap 4 an out-lap: both dropped
        series("slow", [slow[0], slow[1], 70000, 99000, slow[2], slow[3], slow[4], slow[5]], [3]),
        series("fast", fast), // 95 s is over 107% of the median: dropped
        series("dnf", [80000, 80000, null]),
      ],
    };
    const { rows, excluded } = paceRows(data);
    expect(rows.map((r) => r.driver.code)).toEqual(["FAS", "SLO"]);
    expect(rows[0].laps).toBe(6);
    expect(rows[0].median).toBeCloseTo(79.25, 6);
    expect(rows[1].laps).toBe(6);
    expect(rows[1].p10).toBeLessThanOrEqual(rows[1].q1);
    expect(rows[1].q3).toBeLessThanOrEqual(rows[1].p90);
    expect(excluded.map((d) => d.code)).toEqual(["DNF"]);
    expect(MIN_PACE_LAPS).toBe(5);
    expect(describePace(rows)).toContain("SLO +");
  });
});

describe("teammate head-to-head rows (decision 0051)", () => {
  const data: TeammatesResponse = {
    season: 2024,
    teams: [
      {
        team_id: "ferrari",
        team_name: "Ferrari",
        color_hex: "#E80020",
        pairs: [
          {
            a: driver("leclerc", "LEC", "ferrari"),
            b: driver("sainz", "SAI", "ferrari"),
            shared_rounds: 23,
            qualifying: { a: 14, b: 9 },
            races: { a: 14, b: 8 },
            points: { a: 340, b: 290 },
          },
          {
            a: driver("leclerc", "LEC", "ferrari"),
            b: driver("bearman", "BEA", "ferrari"),
            shared_rounds: 1,
            qualifying: { a: 1, b: 0 },
            races: { a: 1, b: 0 },
            points: { a: 16, b: 6 },
          },
        ],
      },
      {
        team_id: "x",
        team_name: "X",
        color_hex: null,
        pairs: [
          {
            a: driver("p", "PPP", "x"),
            b: driver("q", "QQQ", "x"),
            shared_rounds: 5,
            qualifying: { a: 3, b: 2 },
            races: { a: 0, b: 0 },
            points: { a: 0, b: 0 },
          },
        ],
      },
    ],
  };

  // Why: bar widths are shares of the pair's total; a one-round stand-in must not get a bar
  // as wide as a full season's battle.
  it("computes shares and splits off pairs with few shared rounds", () => {
    const { rows, small } = h2hRows(data, "qualifying");
    expect(rows.map((r) => `${r.a.code}-${r.b.code}`)).toEqual(["LEC-SAI", "PPP-QQQ"]);
    expect(rows[0].pa).toBeCloseTo((14 / 23) * 100, 6);
    expect(rows[0].pa + rows[0].pb).toBeCloseTo(100, 6);
    expect(small.map((r) => r.b.code)).toEqual(["BEA"]);
    expect(rows[1].color).toBe("var(--chart-fallback-series)");
  });

  // Why: a pair with no points between them (or no decided races) draws an even split
  // instead of dividing by zero.
  it("draws an even split when neither driver scored", () => {
    const { rows } = h2hRows(data, "points");
    expect(rows[1].pa).toBe(50);
    expect(describeH2H(rows, "points", 2024)).toContain("Ferrari: leclerc 340, sainz 290");
  });
});
