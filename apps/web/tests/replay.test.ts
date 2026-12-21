import { describe, expect, it } from "vitest";

import type { DriverRef, LapChartResponse } from "@/lib/api/types";
import {
  buildTimeline,
  carStates,
  describeMoment,
  lapAtTime,
  leaderboard,
  periodAt,
  pointAt,
  timeAtLap,
} from "@/lib/replay";

function driver(id: string): DriverRef {
  return { id, code: id.toUpperCase().padEnd(3, "X"), full_name: id, number: null, team_id: id, team_name: id, color_hex: null };
}

// A 4-lap race (decision 0052). A wins in 400 s. B has no lap-2 time (filled with the lap-2
// field median, 106 s) and pits on lap 2. C retires after lap 2. D finishes a lap down.
const DATA: LapChartResponse = {
  event_id: 1,
  session: "R",
  total_laps: 4,
  drivers: [driver("a"), driver("b"), driver("d"), driver("c")],
  series: [
    { driver_id: "a", grid: 2, laps: [1, 2, 3, 4], positions: [1, 1, 1, 1], lap_time_ms: [100e3, 100e3, 100e3, 100e3], pit_laps: [] },
    { driver_id: "b", grid: 1, laps: [1, 2, 3, 4], positions: [2, 2, 2, 2], lap_time_ms: [101e3, null, 101e3, 101e3], pit_laps: [2] },
    { driver_id: "d", grid: 4, laps: [1, 2, 3], positions: [4, 3, 3], lap_time_ms: [150e3, 150e3, 150e3], pit_laps: [] },
    { driver_id: "c", grid: 3, laps: [1, 2], positions: [3, 4], lap_time_ms: [106e3, 106e3], pit_laps: [] },
  ],
};
const REF = { x: [0, 1, 1], y: [0, 0, 1], t: [0, 0.5, 1] };

describe("race replay timeline (decision 0052)", () => {
  // Why: OpenF1 leaves some lap times empty; without a fill a car would jump ahead or stall.
  it("sums lap times into race clocks and fills gaps with the field median", () => {
    const tl = buildTimeline(DATA);
    const b = tl.drivers.find((d) => d.driver.id === "b")!;
    expect(b.cross).toEqual([0, 101, 207, 308, 409]);
    expect(tl.winnerFinish).toBe(400);
    expect(tl.duration).toBe(450);
    expect(tl.drivers.map((d) => [d.driver.id, d.finished])).toEqual([
      ["a", true],
      ["b", true],
      ["d", true], // a lap down, but still running when the winner finished
      ["c", false],
    ]);
  });

  // Why: within a lap, cars follow the fastest lap's timing, so the map must interpolate
  // along the path by time share, clamped at the ends.
  it("interpolates along the reference lap by time share", () => {
    expect(pointAt(REF, 0.25)).toEqual({ x: 0.5, y: 0 });
    expect(pointAt(REF, 0.75)).toEqual({ x: 1, y: 0.5 });
    expect(pointAt(REF, 1.2)).toEqual({ x: 1, y: 1 });
  });

  // Why: the start order must be the grid; the map and tower must agree mid-lap; pit and
  // retirement states are what viewers look for.
  it("places cars, orders the tower and marks pit stops and retirements", () => {
    const tl = buildTimeline(DATA);
    expect(leaderboard(tl, REF, 0).map((r) => r.driver.id)).toEqual(["b", "a", "c", "d"]);

    const mid = leaderboard(tl, REF, 150);
    expect(mid.map((r) => [r.driver.id, r.gap])).toEqual([
      ["a", "Leader"],
      ["b", "+1.000"],
      ["c", "+6.000"],
      ["d", "+50.000"],
    ]);
    const a = carStates(tl, REF, 150).find((c) => c.driver.id === "a")!;
    expect([a.x, a.y, a.lap, a.progress]).toEqual([1, 0, 2, 1.5]);

    const statusAt = (t: number, id: string) => carStates(tl, REF, t).find((c) => c.driver.id === id)!.status;
    expect(statusAt(150, "b")).toBe("running");
    expect(statusAt(200, "b")).toBe("pit"); // end of the in-lap
    expect(statusAt(210, "b")).toBe("pit"); // start of the out-lap
    expect(statusAt(250, "b")).toBe("running");
    const c = carStates(tl, REF, 250).find((s) => s.driver.id === "c")!;
    expect([c.status, c.x]).toEqual(["out", null]);
  });

  // Why: at the flag, gaps are measured at the line; a lapped finisher shows "+1 lap" and a
  // retirement drops to the bottom.
  it("shows the finishing order with lapped cars and retirements", () => {
    const tl = buildTimeline(DATA);
    const end = leaderboard(tl, REF, 460);
    expect(end.map((r) => [r.driver.id, r.status, r.gap])).toEqual([
      ["a", "finished", "Leader"],
      ["b", "finished", "+9.000"],
      ["d", "finished", "+1 lap"],
      ["c", "out", "Out"],
    ]);
    expect(describeMoment(leaderboard(tl, REF, 150), 2)).toBe("Lap 2: a leads, b +1.000, c +6.000.");
  });

  // Why: a timing screen reorders at the line; sorting by live track position made the
  // order disagree with the gaps (Ocon +18.243 above Gasly +18.045 in the first build).
  it("changes the order at the line, not mid-lap", () => {
    const pass: LapChartResponse = {
      event_id: 2,
      session: "R",
      total_laps: 3,
      drivers: [driver("x"), driver("y")],
      series: [
        { driver_id: "x", grid: 2, laps: [1, 2, 3], positions: [2, 1, 1], lap_time_ms: [100.5e3, 95e3, 95e3], pit_laps: [] },
        { driver_id: "y", grid: 1, laps: [1, 2, 3], positions: [1, 2, 2], lap_time_ms: [100e3, 100e3, 100e3], pit_laps: [] },
      ],
    };
    const tl = buildTimeline(pass);
    const onTrack = carStates(tl, REF, 180);
    expect(onTrack[0].progress).toBeGreaterThan(onTrack[1].progress); // x is ahead on track
    expect(leaderboard(tl, REF, 180).map((r) => [r.driver.id, r.gap])).toEqual([
      ["y", "Leader"],
      ["x", "+0.500"], // but the tower waits for the line
    ]);
    expect(leaderboard(tl, REF, 196).map((r) => r.driver.id)).toEqual(["x", "y"]); // x crossed at 195.5
  });

  // Why: the scrubber works in the winner's laps; converting must round-trip.
  it("converts between race time and the winner's laps, and finds safety-car laps", () => {
    const tl = buildTimeline(DATA);
    expect(timeAtLap(tl, 1.5)).toBe(150);
    expect(lapAtTime(tl, 150)).toBe(1.5);
    expect(timeAtLap(tl, 9)).toBe(400);
    const periods = [{ kind: "SC" as const, start_lap: 3, end_lap: 5 }];
    expect(periodAt(periods, 4)).toBe("SC");
    expect(periodAt(periods, 6)).toBeNull();
  });
});
