import { describe, expect, it } from "vitest";

import type { DriverRef } from "@/lib/api/types";
import { markMine, MAX_POINTS, nicknameProblem, pickProblem, timeLeft } from "@/lib/predictions";

const d = (id: string): DriverRef => ({
  id,
  code: id.slice(0, 3).toUpperCase(),
  full_name: id,
  number: null,
  team_id: null,
  team_name: null,
  color_hex: null,
});
const DRIVERS = ["leclerc", "norris", "piastri", "sainz"].map(d);

describe("prediction form rules (decision 0053)", () => {
  // Why: the form should say what's wrong before a round trip; the server checks again.
  it("needs four picks, a distinct podium and drivers from this race", () => {
    expect(pickProblem({ p1: "leclerc", p2: "", p3: "", fastest_lap: "" }, DRIVERS)).toMatch(/Pick P1/);
    expect(pickProblem({ p1: "leclerc", p2: "leclerc", p3: "norris", fastest_lap: "norris" }, DRIVERS)).toMatch(
      /three different/,
    );
    expect(pickProblem({ p1: "leclerc", p2: "norris", p3: "alonso", fastest_lap: "norris" }, DRIVERS)).toMatch(
      /isn't in this race/,
    );
    // The fastest lap may repeat a podium pick.
    expect(pickProblem({ p1: "leclerc", p2: "norris", p3: "piastri", fastest_lap: "leclerc" }, DRIVERS)).toBeNull();
    expect(MAX_POINTS).toBe(18);
  });

  // Why: format errors are explained on the client; meaning is screened by the server only,
  // so the client never ships the blocklist.
  it("checks the nickname format only", () => {
    expect(nicknameProblem("")).toMatch(/Choose/);
    expect(nicknameProblem("ab")).toMatch(/3-20/);
    expect(nicknameProblem("-abc")).toMatch(/3-20/);
    expect(nicknameProblem("  Tifosi   Ace ")).toBeNull();
  });

  // Why: the signed-in player's own row is highlighted whatever the letter case.
  it("marks the player's own leaderboard row", () => {
    const rows = [
      { rank: 1, nickname: "Tifosi Ace", points: 13, races: 1, exact: 2 },
      { rank: 2, nickname: "Bee Racer", points: 9, races: 1, exact: 1 },
    ];
    expect(markMine(rows, "tifosi ace").map((r) => r.mine)).toEqual([true, false]);
    expect(markMine(rows, null).every((r) => !r.mine)).toBe(true);
  });

  // Why: the lock countdown must stop at lights out.
  it("counts down to lights out", () => {
    const start = "2027-03-07T05:00:00Z";
    expect(timeLeft(start, new Date("2027-03-05T03:00:00Z"))).toBe("2 d 2 h");
    expect(timeLeft(start, new Date("2027-03-07T02:48:00Z"))).toBe("2 h 12 min");
    expect(timeLeft(start, new Date("2027-03-07T04:59:30Z"))).toBe("under a minute");
    expect(timeLeft(start, new Date("2027-03-07T05:00:00Z"))).toBeNull();
  });
});
