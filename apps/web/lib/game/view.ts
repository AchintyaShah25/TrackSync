import type { BrakePoint } from "../api/types";
import { wrapAngle } from "./physics";
import { pointAtDistance, type Track } from "./track";

// Pure helpers for how the game is drawn and steered on touch (decision 0058).

export const CAMERA_TAU = 0.2; // s: the car-up camera eases to the travel direction this fast
export const PAD_FULL_PX = 56; // px of horizontal drag for full steering on the touch pad

/** Ease the camera angle toward the car's travel direction, the short way round. */
export function cameraAngle(prev: number, target: number, dt: number, tau = CAMERA_TAU): number {
  return wrapAngle(prev + wrapAngle(target - prev) * (1 - Math.exp(-dt / tau)));
}

/** Touch pad: horizontal drag (px, right positive) to steering (-1 right .. 1 left). */
export function padSteer(dx: number, full = PAD_FULL_PX): number {
  const s = -dx / full;
  return s === 0 ? 0 : Math.max(-1, Math.min(1, s)); // no -0
}

export interface Stripe {
  x: number;
  y: number;
  heading: number;
  dark: boolean;
}

const KERB_RADIUS_M = 160; // corners tighter than this get kerbs
const STRIPE_M = 4;

/**
 * Kerb stripes along both edges of every corner tighter than KERB_RADIUS_M, alternating
 * light and dark. Computed once per track; passing them is the main cue for speed.
 */
export function kerbStripes(track: Track, offset: number): Stripe[] {
  const { n, x, y } = track;
  const tight: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i - 2 + n) % n;
    const c = (i + 2) % n;
    const ab = Math.hypot(x[i] - x[a], y[i] - y[a]);
    const bc = Math.hypot(x[c] - x[i], y[c] - y[i]);
    const ac = Math.hypot(x[c] - x[a], y[c] - y[a]);
    const cross = Math.abs((x[i] - x[a]) * (y[c] - y[a]) - (y[i] - y[a]) * (x[c] - x[a]));
    const k = ab * bc * ac > 0 ? (2 * cross) / (ab * bc * ac) : 0;
    tight.push(k > 1 / KERB_RADIUS_M);
  }
  const out: Stripe[] = [];
  let count = 0;
  for (let s = 0; s < track.length; s += STRIPE_M) {
    let i = 0;
    while (i < n - 1 && track.cum[i + 1] <= s) i++;
    if (!tight[i]) continue;
    const p = pointAtDistance(track, s + STRIPE_M / 2);
    const nx = -Math.sin(p.heading);
    const ny = Math.cos(p.heading);
    const dark = count++ % 2 === 0;
    for (const side of [1, -1]) {
      out.push({ x: p.x + nx * offset * side, y: p.y + ny * offset * side, heading: p.heading, dark });
    }
  }
  return out;
}

export interface Board {
  x: number;
  y: number;
  heading: number;
  metres: 0 | 50 | 100;
}

/** Trackside boards 100, 50 and 0 m before each brake point, on the corner's outside. */
export function brakeBoards(track: Track, points: BrakePoint[], offset: number): Board[] {
  const out: Board[] = [];
  for (const b of points) {
    for (const metres of [100, 50, 0] as const) {
      const p = pointAtDistance(track, b.distance_m - metres);
      const side = b.side === "left" ? 1 : -1; // track lateral: left is positive
      out.push({
        x: p.x - Math.sin(p.heading) * offset * side,
        y: p.y + Math.cos(p.heading) * offset * side,
        heading: p.heading,
        metres,
      });
    }
  }
  return out;
}
