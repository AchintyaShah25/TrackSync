import type { DriverRef, TeammatePair, TeammatesResponse } from "../api/types";

export const H2H_METRICS = ["qualifying", "races", "points"] as const;
export type H2HMetric = (typeof H2H_METRICS)[number];

/** Pairs with fewer shared rounds than this are listed as text, not drawn (decision 0051). */
export const MIN_SHARED_ROUNDS = 3;

export interface H2HRow {
  key: string;
  teamId: string;
  teamName: string;
  color: string;
  a: DriverRef;
  b: DriverRef;
  va: number; // count (or points) for a
  vb: number;
  pa: number; // a's share in percent; 50/50 when neither scored
  pb: number;
  sharedRounds: number;
  pair: TeammatePair;
}

/** One row per teammate pair for the chosen metric; small pairs are split off. */
export function h2hRows(data: TeammatesResponse, metric: H2HMetric): { rows: H2HRow[]; small: H2HRow[] } {
  const rows: H2HRow[] = [];
  const small: H2HRow[] = [];
  for (const team of data.teams) {
    for (const pair of team.pairs) {
      const { a: va, b: vb } = pair[metric];
      const total = va + vb;
      const pa = total ? (va / total) * 100 : 50;
      const row: H2HRow = {
        key: `${team.team_id}:${pair.a.id}:${pair.b.id}`,
        teamId: team.team_id,
        teamName: team.team_name,
        color: team.color_hex ?? "var(--chart-fallback-series)",
        a: pair.a,
        b: pair.b,
        va,
        vb,
        pa,
        pb: 100 - pa,
        sharedRounds: pair.shared_rounds,
        pair,
      };
      (pair.shared_rounds >= MIN_SHARED_ROUNDS ? rows : small).push(row);
    }
  }
  return { rows, small };
}

const LABEL: Record<H2HMetric, string> = { qualifying: "qualifying", races: "races", points: "points" };

export function formatValue(v: number, metric: H2HMetric): string {
  return metric === "points" ? String(Math.round(v * 10) / 10) : String(v);
}

/** "Leclerc 14, Sainz 9" style sentence per pair, for the caption and screen readers. */
export function describeH2H(rows: H2HRow[], metric: H2HMetric, season: number): string {
  if (!rows.length) return `No teammate pairs with ${MIN_SHARED_ROUNDS} or more shared rounds in ${season}.`;
  const parts = rows.map(
    (r) => `${r.teamName}: ${r.a.full_name} ${formatValue(r.va, metric)}, ${r.b.full_name} ${formatValue(r.vb, metric)}`,
  );
  return `Teammate head-to-head in ${LABEL[metric]}, ${season}. ${parts.join(". ")}.`;
}
