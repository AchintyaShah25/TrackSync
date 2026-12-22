import type { DriverRef, LeaderboardRow, PredictionIn } from "./api/types";

// Race prediction leaderboard (decision 0053). Mirrors services/api/app/schemas/predictions.py.

export const POINTS = { exact: 5, podium: 2, fastest: 3 } as const;
export const MAX_POINTS = 3 * POINTS.exact + POINTS.fastest;
/** The first season predictions could be made (the feature shipped in the 2026-27 off-season). */
export const PREDICTIONS_FIRST_SEASON = 2027;

export const NICKNAME_RULE = "3-20 letters, numbers, spaces, - or _";
const NICKNAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{1,18}[A-Za-z0-9]$/;

/** Format check only; the server also screens the meaning (decision 0053). */
export function nicknameProblem(raw: string): string | null {
  const name = raw.split(/\s+/).filter(Boolean).join(" ");
  if (!name) return "Choose a nickname.";
  return NICKNAME.test(name) ? null : `Use ${NICKNAME_RULE}, starting and ending with a letter or number.`;
}

export type PickDraft = { p1: string; p2: string; p3: string; fastest_lap: string };

/** Why a draft can't be saved yet, or null when it can. */
export function pickProblem(draft: PickDraft, allowed: DriverRef[]): string | null {
  const ids = new Set(allowed.map((d) => d.id));
  const { p1, p2, p3, fastest_lap } = draft;
  if (!p1 || !p2 || !p3 || !fastest_lap) return "Pick P1, P2, P3 and the fastest lap.";
  if (new Set([p1, p2, p3]).size !== 3) return "Pick three different drivers for the podium.";
  if (![p1, p2, p3, fastest_lap].every((d) => ids.has(d))) return "One of those drivers isn't in this race.";
  return null;
}

export function toPrediction(draft: PickDraft): PredictionIn {
  return { p1: draft.p1, p2: draft.p2, p3: draft.p3, fastest_lap: draft.fastest_lap };
}

/** Leaderboard rows with the signed-in player's own row marked. */
export function markMine(rows: LeaderboardRow[], nickname: string | null): (LeaderboardRow & { mine: boolean })[] {
  const me = nickname?.toLowerCase();
  return rows.map((r) => ({ ...r, mine: !!me && r.nickname.toLowerCase() === me }));
}

/** "2 d 4 h", "3 h 12 min", "45 min", "under a minute": time left until lights out. */
export function timeLeft(startIso: string, now: Date): string | null {
  const ms = new Date(startIso).getTime() - now.getTime();
  if (ms <= 0) return null;
  const min = Math.floor(ms / 60_000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${min % 60} min`;
  return min > 0 ? `${min} min` : "under a minute";
}
