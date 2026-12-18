import { beforeEach, describe, expect, it, vi } from "vitest";

const responses = new Map<string, unknown>();
let apiDown = false;

vi.mock("@/lib/api/server", () => ({
  serverGetOrNull: vi.fn(async (path: string) => {
    if (apiDown) throw new Error("API asleep");
    return responses.get(path) ?? null;
  }),
}));

const { loadCurrentEvents, loadLastSeason, loadSeasons } = await import("@/lib/seasons");

const ev = (season: number, round: number, has_data: boolean) => ({ season, round, name: `GP ${round}`, has_data });

describe("seasons follow the API (season rollover)", () => {
  beforeEach(() => {
    responses.clear();
    apiDown = false;
  });

  // Why: the site had 2026 hard-coded; when the ETL loads 2027's schedule in January the
  // header, landing page and season list must move to 2027 without a code change.
  it("lists seasons newest first from /seasons", async () => {
    responses.set("/seasons", [
      { year: 2026, events: 23, completed: 23 },
      { year: 2027, events: 24, completed: 0 },
      { year: 2023, events: 22, completed: 22 },
      { year: 2008, events: 18, completed: 18 }, // Jolpica seasons count too (decision 0045)
      { year: 2007, events: 17, completed: 17 }, // before our floor: ignored
    ]);
    expect(await loadSeasons()).toEqual([2027, 2026, 2023, 2008]);
    expect(await loadLastSeason()).toBe(2027);
  });

  // Why: a build while the free API is asleep must still produce working pages.
  it("falls back to 2023-2026 when the API cannot be read", async () => {
    apiDown = true;
    expect(await loadSeasons()).toEqual([2026, 2025, 2024, 2023]);
  });

  // Why: between seasons the new year has a schedule but no results; the countdown should
  // use the new year while "recent races" and the latest card keep the last season.
  it("between seasons, races come from the previous year", async () => {
    responses.set("/seasons", [
      { year: 2027, events: 24, completed: 0 },
      { year: 2026, events: 23, completed: 23 },
    ]);
    responses.set("/seasons/2027/events", [ev(2027, 1, false), ev(2027, 2, false)]);
    responses.set("/seasons/2026/events", [ev(2026, 22, true), ev(2026, 23, true)]);
    const { season, events, raced } = await loadCurrentEvents();
    expect(season).toBe(2027);
    expect(events.map((e) => e.round)).toEqual([1, 2]);
    expect(raced.at(-1)).toMatchObject({ season: 2026, round: 23 });
  });

  // Why: during a season both lists are the same, with no extra API call.
  it("during a season, one list serves both", async () => {
    responses.set("/seasons", [{ year: 2027, events: 24, completed: 3 }]);
    responses.set("/seasons/2027/events", [ev(2027, 1, true), ev(2027, 2, false)]);
    const { events, raced } = await loadCurrentEvents();
    expect(raced).toBe(events);
  });
});
