// The static showcase: example analyses featured on the landing page. Their pages are
// generated at build time with these exact selections so they load instantly even while
// the free API sleeps (CLAUDE.md rule 5). Open decision in SPEC §9; easy to swap.

import type { EventSummary } from "./api/types";

export interface ShowcaseExample {
  title: string;
  blurb: string;
  season: number;
  round: number;
  view: "telemetry" | "strategy" | "track" | "forecast" | "laps";
  session: "Q" | "R";
  drivers: string[]; // codes; telemetry uses two, track and forecast use one, laps highlights up to three
  /** forecast only: strategies in URL form ("M20-H33") and the safety-car mode. */
  strategies?: string[];
  safetyCars?: "random" | "actual";
}

export const SHOWCASE: ShowcaseExample[] = [
  {
    title: "Verstappen vs Norris at Monza",
    blurb: "Qualifying telemetry on the fastest track of the year: braking points and top speed.",
    season: 2024,
    round: 16,
    view: "telemetry",
    session: "Q",
    drivers: ["VER", "NOR"],
  },
  {
    title: "Strategy chaos in São Paulo",
    blurb: "A wet race, a red flag and a safety car: every stint of the 2024 São Paulo GP.",
    season: 2024,
    round: 21,
    view: "strategy",
    session: "R",
    drivers: [],
  },
  {
    title: "Would a one-stop have won Monza for Piastri?",
    blurb: "McLaren stopped twice; Leclerc stopped once and won by 2.7 s. 500 simulated races of Piastri on a one-stop.",
    season: 2024,
    round: 16,
    view: "forecast",
    session: "R",
    drivers: ["PIA"],
    strategies: ["M15-H38", "M21-H32"],
    safetyCars: "actual",
  },
  {
    title: "Hamilton's last-corner title, lap by lap",
    blurb: "Brazil 2008: Massa won at home, but Hamilton passed Glock in the final corners for fifth and the title by one point.",
    season: 2008,
    round: 18,
    view: "laps",
    session: "R",
    drivers: ["HAM", "MAS", "GLO"],
  },
  {
    title: "Monaco, colored by speed",
    blurb: "Pole lap around the slowest circuit on the calendar, from hairpin to tunnel.",
    season: 2025,
    round: 8,
    view: "track",
    session: "Q",
    drivers: [],
  },
];

/**
 * The "latest race" card, derived from the season's events instead of hard-coded: the
 * last event with data. The landing page revalidates daily, so the card follows the
 * calendar (it said "Brazil 2026" for a month after the season ended).
 */
export function latestShowcase(events: Pick<EventSummary, "season" | "round" | "name" | "has_data">[]): ShowcaseExample | undefined {
  const last = events.filter((e) => e.has_data).at(-1);
  if (!last) return undefined;
  return {
    // Full official name: shortening "Brazilian Grand Prix" or "Italian Grand Prix" reads badly.
    title: `Latest race: ${last.season} ${last.name}`,
    blurb: "Tire strategies from the most recent Grand Prix in our data.",
    season: last.season,
    round: last.round,
    view: "strategy",
    session: "R",
    drivers: [],
  };
}

export const showcaseHref = (e: ShowcaseExample) => {
  // Forecast and lap-chart defaults are the preset itself, so the bare URL matches the
  // pre-rendered page.
  if (e.view === "forecast" || e.view === "laps") return `/races/${e.season}/${e.round}/${e.view}`;
  const q = new URLSearchParams({ session: e.session });
  if (e.drivers.length) q.set(e.view === "track" ? "driver" : "drivers", e.drivers.join(","));
  return `/races/${e.season}/${e.round}/${e.view}?${q.toString()}`;
};

/** Preset selection for a race view, if that view is a showcase example. */
export function showcasePreset(season: number, round: number, view: ShowcaseExample["view"]) {
  return SHOWCASE.find((e) => e.season === season && e.round === round && e.view === view);
}
