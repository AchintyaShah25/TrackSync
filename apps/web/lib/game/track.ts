import type { GameTrack } from "../api/types";

// Track geometry in metres (decision 0054). The API rotates the centerline so index 0 is
// the start line and the points run in driving order.

export interface Track {
  x: number[];
  y: number[];
  n: number;
  /** cum[i] = distance from the start line to point i; cum[n] = lap length. */
  cum: number[];
  length: number;
  halfWidth: number;
}

export interface Projection {
  /** Distance along the lap from the start line, in [0, length). */
  s: number;
  /** Signed distance from the centerline, positive to the left of the driving direction. */
  lateral: number;
  /** Segment index, a hint for the next search. */
  index: number;
}

export function buildTrack(t: Pick<GameTrack, "x" | "y" | "width_m">): Track {
  const n = t.x.length;
  const cum = [0];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    cum.push(cum[i] + Math.hypot(t.x[j] - t.x[i], t.y[j] - t.y[i]));
  }
  return { x: t.x, y: t.y, n, cum, length: cum[n], halfWidth: t.width_m / 2 };
}

function projectSegment(track: Track, i: number, px: number, py: number) {
  const j = (i + 1) % track.n;
  const ax = track.x[i];
  const ay = track.y[i];
  const dx = track.x[j] - ax;
  const dy = track.y[j] - ay;
  const len2 = dx * dx + dy * dy || 1;
  const u = Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / len2, 0), 1);
  const qx = ax + dx * u;
  const qy = ay + dy * u;
  const dist = Math.hypot(px - qx, py - qy);
  const side = dx * (py - ay) - dy * (px - ax) >= 0 ? 1 : -1; // cross product: left is +
  return { dist, s: track.cum[i] + (track.cum[i + 1] - track.cum[i]) * u, lateral: side * dist };
}

/**
 * Nearest point on the centerline. Searches a window around `hint` (the last segment), and
 * the whole lap when that fails (a respawn or the first call).
 */
export function project(track: Track, px: number, py: number, hint = -1, window = 14): Projection {
  let best = { dist: Infinity, s: 0, lateral: 0, index: 0 };
  const scan = (i: number) => {
    const r = projectSegment(track, i, px, py);
    if (r.dist < best.dist) best = { ...r, index: i };
  };
  if (hint >= 0) {
    for (let k = -window; k <= window; k++) scan((((hint + k) % track.n) + track.n) % track.n);
  }
  if (best.dist > 60) for (let i = 0; i < track.n; i++) scan(i);
  return { s: best.s % track.length, lateral: best.lateral, index: best.index };
}

/** Position and driving direction at distance `s` along the centerline. */
export function pointAtDistance(track: Track, s: number): { x: number; y: number; heading: number } {
  const d = ((s % track.length) + track.length) % track.length;
  let i = 0;
  while (i < track.n - 1 && track.cum[i + 1] <= d) i++;
  const j = (i + 1) % track.n;
  const seg = track.cum[i + 1] - track.cum[i] || 1;
  const u = (d - track.cum[i]) / seg;
  return {
    x: track.x[i] + (track.x[j] - track.x[i]) * u,
    y: track.y[i] + (track.y[j] - track.y[i]) * u,
    heading: Math.atan2(track.y[j] - track.y[i], track.x[j] - track.x[i]),
  };
}

/** Gate positions in metres from the start line. */
export function gateDistances(track: Track, gates: number[]): number[] {
  return gates.map((g) => g * track.length);
}
