import { paths } from "./api/client";
import { serverGetOrNull } from "./api/server";
import type { EventSummary } from "./api/types";

// Which seasons the site shows comes from the API's /seasons list, not a constant: the
// weekly ETL loads a new year's schedule in early January, and pages follow without a
// code change or redeploy (they revalidate daily).

/** Oldest season we load: results, laps and pit stops from Jolpica (decisions 0039, 0045). */
export const FIRST_SEASON = 2008;
/**
 * Used only when /seasons cannot be read (API down during a build, or the e2e fixtures):
 * the OpenF1 seasons, whose pages every build has fixtures for.
 */
export const FALLBACK_FIRST_SEASON = 2023;
export const FALLBACK_LAST_SEASON = 2026;

interface SeasonRow {
  year: number;
  events: number;
  completed: number;
}

/** Seasons with a schedule, newest first. */
export async function loadSeasons(): Promise<number[]> {
  const rows = await serverGetOrNull<SeasonRow[]>(paths.seasons()).catch(() => null);
  const years = (rows ?? []).filter((s) => s.year >= FIRST_SEASON && s.events > 0).map((s) => s.year);
  if (years.length) return years.sort((a, b) => b - a);
  return Array.from({ length: FALLBACK_LAST_SEASON - FALLBACK_FIRST_SEASON + 1 }, (_, i) => FALLBACK_LAST_SEASON - i);
}

/** The newest season with a schedule (it may not have raced yet, e.g. in January). */
export async function loadLastSeason(): Promise<number> {
  return (await loadSeasons())[0];
}

/**
 * The newest season's events, plus the events of the newest season that has results:
 * the same list during a season, the previous one between seasons. Pages use the first
 * for the countdown and the second for "recent races" and the latest-race card.
 */
export async function loadCurrentEvents(): Promise<{ season: number; events: EventSummary[]; raced: EventSummary[] }> {
  const seasons = await loadSeasons();
  const season = seasons[0];
  const events = (await serverGetOrNull<EventSummary[]>(paths.events(season))) ?? [];
  if (events.some((e) => e.has_data) || seasons.length < 2) return { season, events, raced: events };
  const raced = (await serverGetOrNull<EventSummary[]>(paths.events(seasons[1]))) ?? [];
  return { season, events, raced };
}
