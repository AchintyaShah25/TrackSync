import type { GamePhysics } from "../api/types";

// Arcade handling with a grip limit (decision 0054). Speeds and grip come from the API's
// shared constants, so the server's checks use the same numbers. Pure and deterministic:
// the same inputs give the same car on every machine.

export const DT = 1 / 120; // fixed physics step, seconds
export const WHEELBASE = 3.6; // m
export const STEER_MAX = 0.32; // rad of front-wheel angle at walking pace
export const STEER_FALLOFF = 28; // m/s: steering halves by this speed (stability)
export const SLIP_RATE = 10; // how fast the travel direction catches the nose, 1/s
export const SLIP_DRAG = 1.6; // speed lost per second per unit of sideways slip
export const KERB = 1.5; // m beyond the white line before the grass slows you
export const WALL = 35; // m from the centerline: a soft barrier
export const GRASS_DRAG = 4; // m/s^2 extra rolling drag off track

export interface Car {
  x: number;
  y: number;
  heading: number; // where the nose points, rad
  dir: number; // where the car travels, rad (differs when sliding)
  v: number; // m/s, never negative
}

export interface Input {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (right) .. 1 (left)
}

/** Angle difference wrapped to (-pi, pi]. */
export function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export function lateralGrip(p: GamePhysics, v: number, offTrack: boolean): number {
  return (p.grip_base + p.grip_aero * v * v) * (offTrack ? p.off_track_grip : 1);
}

export function isOffTrack(lateral: number, halfWidth: number): boolean {
  return Math.abs(lateral) > halfWidth + KERB;
}

/** One fixed step. `offTrack` comes from projecting the car onto the track. */
export function step(car: Car, input: Input, p: GamePhysics, offTrack: boolean, dt = DT): Car {
  const { v } = car;
  const grip = lateralGrip(p, v, offTrack);
  const power = p.drag * p.top_speed ** 3;
  const drive = input.throttle * Math.min(p.accel_max, power / Math.max(v, 5)) * (offTrack ? 0.7 : 1);
  const drag = p.drag * v * v + (offTrack ? GRASS_DRAG : 0);
  const brake = input.brake * (p.brake_base + p.brake_aero * v * v) * (offTrack ? 0.6 : 1);
  let nv = Math.max(0, v + (drive - drag - brake) * dt);

  // Steering: a bicycle model, limited by grip. Asking for more turn than grip allows
  // rotates the nose a little further (up to 25%), and the car slides wide.
  const angle = (input.steer * STEER_MAX) / (1 + v / STEER_FALLOFF);
  const wanted = (v * Math.tan(angle)) / WHEELBASE;
  const allowed = grip / Math.max(v, 1);
  let yaw = Math.max(-1.25 * allowed, Math.min(1.25 * allowed, wanted));
  if (v < 2) yaw += input.steer * 0.8; // pivot slowly when nearly stopped, to get unstuck
  const heading = car.heading + yaw * dt;

  // The travel direction turns with the nose (plus a catch-up for any slide), but only as
  // fast as grip allows: within grip there is no slide at all; beyond it the car drifts wide.
  const lag = wrapAngle(heading - car.dir);
  const turn = Math.max(-allowed * dt, Math.min(allowed * dt, (yaw + lag * SLIP_RATE) * dt));
  let dir = car.dir + turn;
  const slip = wrapAngle(heading - dir);
  nv = Math.max(0, nv - Math.abs(Math.sin(slip)) * nv * SLIP_DRAG * dt);
  if (nv < 1) dir = heading;

  return {
    x: car.x + nv * Math.cos(dir) * dt,
    y: car.y + nv * Math.sin(dir) * dt,
    heading: wrapAngle(heading),
    dir: wrapAngle(dir),
    v: nv,
  };
}

/** Keyboard steering eases in and out instead of snapping to full lock. */
export function smoothSteer(current: number, target: number, dt = DT): number {
  const returning = target === 0 || (current !== 0 && Math.sign(target) !== Math.sign(current));
  const rate = returning ? 8 : 5;
  const delta = target - current;
  const stepSize = rate * dt;
  return Math.abs(delta) <= stepSize ? target : current + Math.sign(delta) * stepSize;
}
