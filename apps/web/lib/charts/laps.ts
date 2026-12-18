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
