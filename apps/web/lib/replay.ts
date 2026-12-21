import type { DriverRef, LapChartResponse, ReplayLine, ReplayPeriod } from "./api/types";

// Race replay (decision 0052). Cars are placed from lap times alone: each driver's race clock
// is the running sum of their lap times, and within a lap a car sits where the race's fastest
// lap was at the same share of its lap time. No stored positions are needed.

/** Used when a driver has no lap times at all (never happens with real data). */
const FALLBACK_LAP_S = 90;

export interface DriverTimeline {
  driver: DriverRef;
  /** cross[k] = race time in seconds when the car crossed the line after lap k (cross[0] = 0). */
  cross: number[];
  laps: number; // laps recorded
  grid: number; // starting position (pit-lane starts last), the order before lap 1 ends
  pitLaps: Set<number>; // in-laps
  finished: boolean; // took the chequered flag (last lap ended after the winner finished)
}

export interface Timeline {
  drivers: DriverTimeline[]; // finishing order, as the lap chart gives it
  totalLaps: number;
  winnerFinish: number; // seconds
  duration: number; // seconds until the last car's last recorded lap
}

export type CarStatus = "running" | "pit" | "finished" | "out";

export interface CarState {
  driver: DriverRef;
  progress: number; // laps completed plus the share of the current lap
  lap: number; // the lap the car is on (completed laps once it stopped)
  status: CarStatus;
  x: number | null; // null once the car is off track (finished or out)
  y: number | null;
}

export interface BoardRow extends CarState {
  position: number;
  gap: string; // "Leader", "+1.234", "+1 lap", "+2 laps", "–"
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Race clocks per driver. A missing lap time is filled with the field's median for that lap,
 * or the driver's own median when nobody has one (OpenF1 leaves about 5% of first laps empty).
 */
export function buildTimeline(data: LapChartResponse): Timeline {
  const byLap = new Map<number, number[]>();
  for (const s of data.series) {
    s.laps.forEach((lap, i) => {
      const t = s.lap_time_ms[i];
      if (t != null) byLap.set(lap, [...(byLap.get(lap) ?? []), t / 1000]);
    });
  }
  const fieldMedian = new Map<number, number>();
  for (const [lap, times] of byLap) fieldMedian.set(lap, median(times)!);

  const byId = new Map(data.drivers.map((d) => [d.id, d]));
  const drivers: DriverTimeline[] = [];
  for (const s of data.series) {
    const driver = byId.get(s.driver_id);
    if (!driver || !s.laps.length) continue;
    const own = new Map<number, number | null>();
    s.laps.forEach((lap, i) => own.set(lap, s.lap_time_ms[i] != null ? s.lap_time_ms[i]! / 1000 : null));
    const ownMedian = median([...own.values()].filter((t): t is number => t != null)) ?? FALLBACK_LAP_S;
    const last = Math.max(...s.laps);
    const cross = [0];
    for (let lap = 1; lap <= last; lap++) {
      const t = own.get(lap) ?? fieldMedian.get(lap) ?? ownMedian;
      cross.push(cross[lap - 1] + t);
    }
    drivers.push({ driver, cross, laps: last, grid: s.grid ?? 99, pitLaps: new Set(s.pit_laps), finished: false });
  }
  const winner = drivers[0];
  const winnerFinish = winner ? winner.cross[winner.laps] : 0;
  for (const d of drivers) d.finished = d === winner || d.cross[d.laps] >= winnerFinish;
  const duration = Math.max(0, ...drivers.map((d) => d.cross[d.laps]));
  return { drivers, totalLaps: data.total_laps, winnerFinish, duration };
}

/** Index i with arr[i] <= v < arr[i + 1] (arr ascending); clamps to the ends. */
function bracket(arr: number[], v: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  if (v <= arr[0]) return 0;
  if (v >= arr[hi]) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** The point on the reference lap at a given share of its lap time (0..1). */
export function pointAt(ref: Pick<ReplayLine, "x" | "y" | "t">, share: number): { x: number; y: number } {
  const f = Math.min(Math.max(share, 0), 1);
  const i = bracket(ref.t, f);
  const j = Math.min(i + 1, ref.t.length - 1);
  const span = ref.t[j] - ref.t[i];
  const k = span > 0 ? (f - ref.t[i]) / span : 0;
  return { x: ref.x[i] + (ref.x[j] - ref.x[i]) * k, y: ref.y[i] + (ref.y[j] - ref.y[i]) * k };
}

/** Where every car is at race time `t` (seconds). */
export function carStates(tl: Timeline, ref: Pick<ReplayLine, "x" | "y" | "t">, t: number): CarState[] {
  return tl.drivers.map((d) => {
    const end = d.cross[d.laps];
    if (t >= end) {
      return { driver: d.driver, progress: d.laps, lap: d.laps, status: d.finished ? "finished" : "out", x: null, y: null };
    }
    const k = bracket(d.cross, t); // laps completed
    const share = (t - d.cross[k]) / (d.cross[k + 1] - d.cross[k]);
    const lap = k + 1;
    // Pit stops: the end of the in-lap and the start of the out-lap.
    const pit = (d.pitLaps.has(lap) && share >= 0.8) || (d.pitLaps.has(k) && share <= 0.2);
    const { x, y } = pointAt(ref, share);
    return { driver: d.driver, progress: k + share, lap, status: pit ? "pit" : "running", x, y };
  });
}

/** Laps a driver had completed at race time `t`. */
function lapsAt(d: DriverTimeline, t: number): number {
  return Math.min(bracket(d.cross, t), d.laps);
}

/**
 * Timing tower at race time `t`. Like a real timing screen, the order changes at the line:
 * most laps completed first, then who crossed the line first (grid order before anyone has),
 * so the order always agrees with the gaps. Retired cars go last. Gaps are measured at the
 * last line both the car and the leader crossed. The map still moves every frame.
 */
export function leaderboard(tl: Timeline, ref: Pick<ReplayLine, "x" | "y" | "t">, t: number): BoardRow[] {
  const states = carStates(tl, ref, t);
  const byId = new Map(tl.drivers.map((d) => [d.driver.id, d]));
  const crossAt = (s: CarState) => byId.get(s.driver.id)!.cross[Math.floor(s.progress)];
  const live = states
    .filter((s) => s.status !== "out")
    .sort(
      (a, b) =>
        Math.floor(b.progress) - Math.floor(a.progress) ||
        crossAt(a) - crossAt(b) ||
        byId.get(a.driver.id)!.grid - byId.get(b.driver.id)!.grid,
    );
  const out = states.filter((s) => s.status === "out").sort((a, b) => b.progress - a.progress);
  const leader = live[0] ? byId.get(live[0].driver.id)! : null;
  return [...live, ...out].map((s, i) => {
    const d = byId.get(s.driver.id)!;
    let gap = "–";
    if (s.status === "out") gap = "Out";
    else if (i === 0) gap = "Leader";
    else if (leader) {
      const k = Math.floor(s.progress);
      if (k > 0 && k <= leader.laps) {
        const down = lapsAt(leader, d.cross[k]) - k;
        gap = down >= 1 ? `+${down} lap${down === 1 ? "" : "s"}` : `+${(d.cross[k] - leader.cross[k]).toFixed(3)}`;
      }
    }
    return { ...s, position: i + 1, gap };
  });
}

/** Safety car or VSC on this lap, if any. */
export function periodAt(periods: ReplayPeriod[], lap: number): ReplayPeriod["kind"] | null {
  return periods.find((p) => lap >= p.start_lap && lap <= p.end_lap)?.kind ?? null;
}

/** Race time when the winner reached a (fractional) lap count; the scrubber's scale. */
export function timeAtLap(tl: Timeline, lap: number): number {
  const w = tl.drivers[0];
  if (!w) return 0;
  const l = Math.min(Math.max(lap, 0), w.laps);
  const k = Math.floor(l);
  if (k >= w.laps) return w.cross[w.laps];
  return w.cross[k] + (w.cross[k + 1] - w.cross[k]) * (l - k);
}

/** The winner's (fractional) lap count at race time `t`; inverse of timeAtLap. */
export function lapAtTime(tl: Timeline, t: number): number {
  const w = tl.drivers[0];
  if (!w) return 0;
  if (t >= w.cross[w.laps]) return w.laps;
  const k = bracket(w.cross, t);
  return k + (t - w.cross[k]) / (w.cross[k + 1] - w.cross[k]);
}

/** "Lap 23: Max Verstappen leads, Lando Norris +1.234, ..." for the live region. */
export function describeMoment(rows: BoardRow[], lap: number, n = 3): string {
  const top = rows.filter((r) => r.status !== "out").slice(0, n);
  if (!top.length) return `Lap ${lap}.`;
  const [first, ...rest] = top;
  return `Lap ${lap}: ${first.driver.full_name} leads${rest.length ? ", " : ""}${rest
    .map((r) => `${r.driver.full_name} ${r.gap}`)
    .join(", ")}.`;
}
