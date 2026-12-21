import type { DriverRef, LapChartResponse, LapChartSeries } from "../api/types";

/** Laps slower than this multiple of a driver's median lap are hidden by default. */
export const OUTLIER_FACTOR = 1.07;

export type PositionRow = { lap: number } & Record<string, number | null>;
export type LapTimeRow = { lap: number } & Record<string, number | null>;

/**
 * One row per lap (0 = the grid) with each driver's position, keyed by driver id. A driver
 * who has retired has no value after their last lap, so their line simply ends.
 */
export function positionRows(data: LapChartResponse): PositionRow[] {
  const rows: PositionRow[] = Array.from({ length: data.total_laps + 1 }, (_, lap) => ({ lap }) as PositionRow);
  for (const s of data.series) {
    if (s.grid != null && rows[0]) rows[0][s.driver_id] = s.grid;
    s.laps.forEach((lap, i) => {
      if (rows[lap]) rows[lap][s.driver_id] = s.positions[i];
    });
  }
  return rows;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Laps to leave out of the lap-time chart: in-laps, out-laps and slow outliers. */
export function hiddenLaps(s: LapChartSeries): Set<number> {
  const hidden = new Set<number>();
  for (const p of s.pit_laps) {
    hidden.add(p);
    hidden.add(p + 1);
  }
  const med = median(s.lap_time_ms.filter((t): t is number => t != null));
  s.laps.forEach((lap, i) => {
    const t = s.lap_time_ms[i];
    if (t == null || (med != null && t > med * OUTLIER_FACTOR)) hidden.add(lap);
  });
  return hidden;
}

/** Lap times in seconds for the chosen drivers; slow and pit laps dropped unless `all`. */
export function lapTimeRows(data: LapChartResponse, driverIds: string[], all = false): LapTimeRow[] {
  const rows = new Map<number, LapTimeRow>();
  for (const s of data.series.filter((x) => driverIds.includes(x.driver_id))) {
    const hidden = all ? new Set<number>() : hiddenLaps(s);
    s.laps.forEach((lap, i) => {
      const t = s.lap_time_ms[i];
      if (t == null || hidden.has(lap)) return;
      const row = rows.get(lap) ?? ({ lap } as LapTimeRow);
      row[s.driver_id] = t / 1000;
      rows.set(lap, row);
    });
  }
  return [...rows.values()].sort((a, b) => a.lap - b.lap);
}

/** Default selection: the top two finishers (data is in finishing order). */
export function defaultLapDrivers(data: Pick<LapChartResponse, "drivers">, n = 2): string[] {
  return data.drivers.slice(0, n).map((d) => d.code);
}

/** Final classified position: the position on the driver's last lap. */
function lastPosition(s: LapChartSeries): number | null {
  for (let i = s.positions.length - 1; i >= 0; i--) if (s.positions[i] != null) return s.positions[i];
  return null;
}

/** A sentence for screen readers: who won from where, and the biggest climb. */
export function describePositions(data: LapChartResponse): string {
  if (!data.series.length) return "No lap data.";
  const byId = new Map<string, DriverRef>(data.drivers.map((d) => [d.id, d]));
  const name = (id: string) => byId.get(id)?.full_name ?? id;
  const winner = data.series[0];
  const parts = [`Race positions lap by lap for ${data.series.length} drivers over ${data.total_laps} laps.`];
  parts.push(
    `${name(winner.driver_id)} finished first${winner.grid ? ` from ${ordinal(winner.grid)} on the grid` : ""}.`,
  );
  let best: { id: string; gain: number } | null = null;
  for (const s of data.series) {
    const end = lastPosition(s);
    if (s.grid == null || end == null || s.laps.at(-1) !== data.total_laps) continue;
    const gain = s.grid - end;
    if (gain > 0 && (!best || gain > best.gain)) best = { id: s.driver_id, gain };
  }
  if (best) parts.push(`${name(best.id)} gained the most places: ${best.gain}.`);
  return parts.join(" ");
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** Clean laps a driver needs to get a row in the race pace chart. */
export const MIN_PACE_LAPS = 5;

export interface PaceRow {
  driver: DriverRef;
  laps: number;
  p10: number; // seconds
  q1: number;
  median: number;
  q3: number;
  p90: number;
}

/** Linear-interpolated quantile of sorted values (the usual "type 7"). */
export function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Race pace per driver from clean laps only (the same in-, out- and slow-lap cut as the
 * lap-time chart; decision 0051), fastest median first. Drivers with too few clean laps are
 * returned separately so the chart can name them.
 */
export function paceRows(data: LapChartResponse): { rows: PaceRow[]; excluded: DriverRef[] } {
  const byId = new Map<string, DriverRef>(data.drivers.map((d) => [d.id, d]));
  const rows: PaceRow[] = [];
  const excluded: DriverRef[] = [];
  for (const s of data.series) {
    const driver = byId.get(s.driver_id);
    if (!driver) continue;
    const hidden = hiddenLaps(s);
    const times = s.laps
      .map((lap, i) => (hidden.has(lap) ? null : s.lap_time_ms[i]))
      .filter((t): t is number => t != null)
      .map((t) => t / 1000)
      .sort((a, b) => a - b);
    if (times.length < MIN_PACE_LAPS) {
      excluded.push(driver);
      continue;
    }
    rows.push({
      driver,
      laps: times.length,
      p10: quantile(times, 0.1),
      q1: quantile(times, 0.25),
      median: quantile(times, 0.5),
      q3: quantile(times, 0.75),
      p90: quantile(times, 0.9),
    });
  }
  rows.sort((a, b) => a.median - b.median);
  return { rows, excluded };
}

/** "Fastest median pace: VER 1:21.432; NOR +0.215 s; ..." for screen readers. */
export function describePace(rows: PaceRow[]): string {
  if (!rows.length) return "Not enough clean laps to compare race pace.";
  const best = rows[0];
  const rest = rows.slice(1).map((r) => `${r.driver.code} +${(r.median - best.median).toFixed(3)} s`);
  return `Race pace on clean laps, by median lap time, for ${rows.length} drivers. Fastest: ${
    best.driver.full_name
  } at ${formatSeconds(best.median)}. Then ${rest.join(", ")}.`;
}

function formatSeconds(s: number): string {
  const m = Math.floor(s / 60);
  const sec = (s - m * 60).toFixed(3).padStart(6, "0");
  return m ? `${m}:${sec}` : sec;
}
