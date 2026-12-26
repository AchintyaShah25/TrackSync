import type { DotdShare, MyVote, Verdict } from "./api/types";

// Fan verdict (decision 0055). Mirrors services/api/app/services/votes.py.

const HOUR = 3_600_000;
export const OPENS_AFTER_MS = 2 * HOUR;
export const CLOSES_AFTER_MS = 72 * HOUR;
/** Voting shipped on this date; races whose window closed earlier have no votes to fetch.
 *  The browser tests move it back (NEXT_PUBLIC_VOTES_LAUNCHED) so a 2024 fixture race can
 *  stand in for a new one; production leaves it unset. */
export const VOTES_LAUNCHED_MS = Date.parse(process.env.NEXT_PUBLIC_VOTES_LAUNCHED || "2026-12-26T00:00:00Z");
/** Race pages are cached for up to a day, so the browser keeps asking for two days after the
 *  window closes; a page cached during the window still shows the final result. */
const LIVE_AFTER_CLOSE_MS = 48 * HOUR;

export const RATING_MAX = 5;
/** Screen-reader and tooltip words for each star. */
export const STAR_LABELS = ["Dull", "Forgettable", "Decent", "Exciting", "A classic"] as const;

export function windowOf(raceStartIso: string): { opens: Date; closes: Date } {
  const start = Date.parse(raceStartIso);
  return { opens: new Date(start + OPENS_AFTER_MS), closes: new Date(start + CLOSES_AFTER_MS) };
}

/** Whether the browser should ask the API: an upcoming, open or just-closed window after launch.
 *  Older race pages never call the API for this (they work while the free API sleeps). */
export function shouldFetchLive(raceStartIso: string | null, now: Date): boolean {
  if (!raceStartIso) return false;
  const { closes } = windowOf(raceStartIso);
  if (closes.getTime() < VOTES_LAUNCHED_MS) return false;
  return now.getTime() < closes.getTime() + LIVE_AFTER_CLOSE_MS;
}

/** Whether the server should fetch the final verdict when rendering the page. */
export function isClosedAfterLaunch(raceStartIso: string | null, now: Date): boolean {
  if (!raceStartIso) return false;
  const { closes } = windowOf(raceStartIso);
  return closes.getTime() >= VOTES_LAUNCHED_MS && now.getTime() >= closes.getTime();
}

export type CardState = "hidden" | "upcoming" | "open" | "voted" | "closed";

/** Which card to show. A closed race without votes, or one with no start time, shows nothing. */
export function cardState(verdict: Verdict | null | undefined, mine: MyVote | null | undefined): CardState {
  if (!verdict) return "hidden";
  switch (verdict.status) {
    case "upcoming":
      return "upcoming";
    case "open":
      return mine?.split ? "voted" : "open";
    case "closed":
      return verdict.split ? "closed" : "hidden";
    default:
      return "hidden";
  }
}

export function formatShare(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function formatAverage(average: number): string {
  return average.toFixed(1);
}

export function fansText(voters: number): string {
  return voters === 1 ? "1 fan has voted" : `${voters} fans have voted`;
}

/** The driver(s) of the day: everyone sharing the top rank. */
export function winners(dotd: DotdShare[]): DotdShare[] {
  return dotd.filter((s) => s.rank === 1);
}

export function winnerText(dotd: DotdShare[]): string | null {
  const top = winners(dotd);
  if (!top.length) return null;
  const names = top.map((s) => s.driver.full_name);
  const joined = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${joined} (${formatShare(top[0].share)}${top.length > 1 ? " each" : ""})`;
}

export type VoteDraft = { dotd: string | null; rating: number | null };

export function voteProblem(draft: VoteDraft): string | null {
  return draft.dotd === null && draft.rating === null ? "Pick a driver of the day, a rating, or both." : null;
}

/** The first season with fan votes; older season pages never ask for ratings. */
export const VOTES_FIRST_SEASON = 2027;
