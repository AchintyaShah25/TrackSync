import { describe, expect, it } from "vitest";

import monaco from "@/fixtures/api/game_circuits_monaco.json";
import monza from "@/fixtures/api/game_circuits_monza.json";
import type { GameTrack } from "@/lib/api/types";
import { gateDelta, ghostAt } from "@/lib/game/ghost";
import { newLap, updateLap, type LapResult } from "@/lib/game/lap";
import { DT, fullLockYaw, isOffTrack, lateralGrip, smoothSteer, step, wrapAngle, type Car } from "@/lib/game/physics";
import { buildTrack, gateDistances, pointAtDistance, project } from "@/lib/game/track";
import { brakeBoards, cameraAngle, kerbStripes, padSteer } from "@/lib/game/view";

const MONZA = monza as unknown as GameTrack;
const MONACO = monaco as unknown as GameTrack;
const P = MONZA.physics;
const SQUARE = buildTrack({ x: [0, 1000, 1000, 0], y: [0, 0, 500, 500], width_m: 15 });

describe("track geometry (decision 0054)", () => {
  // Why: progress and lateral offset drive lap timing and track limits.
  it("projects onto the centerline with progress, side and the wrap at the line", () => {
    expect(SQUARE.length).toBe(3000);
    const p = project(SQUARE, 300, 10);
    expect(p.s).toBeCloseTo(300, 6);
    expect(p.lateral).toBeCloseTo(10, 6); // +y is left of a car heading +x
    expect(project(SQUARE, 300, -4).lateral).toBeCloseTo(-4, 6);
    expect(project(SQUARE, 10, 499).s).toBeCloseTo(2490, 6); // top straight, heading back
    expect(project(SQUARE, 1, 10).s).toBeCloseTo(2990, 6); // just before the line
    expect(pointAtDistance(SQUARE, 1250)).toMatchObject({ x: 1000, y: 250 });
    expect(gateDistances(SQUARE, [0.5])).toEqual([1500]);
  });
});

describe("handling (decision 0054)", () => {
  const still: Car = { x: 0, y: 0, heading: 0, dir: 0, v: 0 };
  const run = (car: Car, seconds: number, input: { throttle: number; brake: number; steer: number }, off = false) => {
    let c = car;
    for (let i = 0; i < seconds / DT; i++) c = step(c, input, P, off);
    return c;
  };

  // Why: speeds must feel like an F1 car and match the server's ideal-lap model.
  it("accelerates to top speed and brakes hard", () => {
    const fast = run(still, 40, { throttle: 1, brake: 0, steer: 0 });
    expect(fast.v).toBeGreaterThan(P.top_speed * 0.95); // drag meets power near the top
    expect(fast.v).toBeLessThanOrEqual(P.top_speed + 0.5);
    expect(run(still, 3, { throttle: 1, brake: 0, steer: 0 }).v * 3.6).toBeGreaterThan(90); // 0-100 in ~3 s
    const stopped = run({ ...fast, v: 80 }, 3, { throttle: 0, brake: 1, steer: 0 });
    expect(stopped.v).toBeLessThan(6); // v2 has less drag helping the brakes (decision 0058)
  });

  // Why: the user chose grip limits: asking for more than grip slides and scrubs speed.
  // Since v2 (decision 0058) full lock sits 8% past the limit, so the slide is faint.
  it("slides and loses speed when a corner asks for more grip than there is", () => {
    const gentle = run({ ...still, v: 25 }, 1, { throttle: 0.3, brake: 0, steer: 0.5 });
    expect(Math.abs(wrapAngle(gentle.heading - gentle.dir))).toBeLessThan(0.01);
    const hot = run({ ...still, v: 70 }, 1, { throttle: 0, brake: 0, steer: 1 });
    expect(Math.abs(wrapAngle(hot.heading - hot.dir))).toBeGreaterThan(0.02); // sliding
    const coast = run({ ...still, v: 70 }, 1, { throttle: 0, brake: 0, steer: 0 });
    expect(hot.v).toBeLessThan(coast.v);
  });

  // Why: the grass must cost time, or cutting corners would win.
  it("slows the car on the grass", () => {
    const track = run({ ...still, v: 60 }, 2, { throttle: 1, brake: 0, steer: 0 });
    const grass = run({ ...still, v: 60 }, 2, { throttle: 1, brake: 0, steer: 0 }, true);
    expect(grass.v).toBeLessThan(track.v - 5);
    expect(isOffTrack(9.5, 7.5)).toBe(true);
    expect(isOffTrack(8.5, 7.5)).toBe(false); // on the kerb
  });

  // Why: identical inputs must give identical laps (fair times, reproducible bugs).
  it("is deterministic and eases the steering", () => {
    const a = run(still, 5, { throttle: 1, brake: 0, steer: 0.3 });
    const b = run(still, 5, { throttle: 1, brake: 0, steer: 0.3 });
    expect(a).toEqual(b);
    expect(smoothSteer(0, 1)).toBeCloseTo(5 * DT, 9);
    expect(smoothSteer(0.02, 0)).toBe(0);
  });
});

describe("handling v2 (decision 0058)", () => {
  const run = (car: Car, seconds: number, input: { throttle: number; brake: number; steer: number }) => {
    let c = car;
    for (let i = 0; i < seconds / DT; i++) c = step(c, input, P, false);
    return c;
  };
  const at = (v: number): Car => ({ x: 0, y: 0, heading: 0, dir: 0, v });

  // Why: a held key is how keyboard players corner; at speed it must turn at the grip limit
  // with a faint slide, not ask for 3x the grip and scrub speed every corner.
  it("holds a fast corner with full steering and only a faint slide", () => {
    const held = run(at(60), 1, { throttle: 1, brake: 0, steer: 1 });
    const coast = run(at(60), 1, { throttle: 0, brake: 0, steer: 0 });
    expect(Math.abs(wrapAngle(held.heading - held.dir))).toBeLessThan(0.05);
    // At the limit there is no grip left to accelerate (friction circle), and the slide
    // itself costs under 1 m/s beyond plain coasting. v1 slid at 0.13 rad here.
    expect(held.v).toBeGreaterThan(coast.v - 1);
    const turned = Math.abs(held.dir); // about grip / v radians in that second
    const limit = lateralGrip(P, 60, false) / 60;
    expect(turned).toBeGreaterThan(0.8 * limit);
    expect(turned).toBeLessThan(1.15 * limit);
  });

  // Why: grip limits stay the point (decision 0054): too fast for a corner still runs wide.
  it("still runs wide when entering a tight corner too fast", () => {
    const yawFast = fullLockYaw(P, 80);
    const radiusAt80 = 80 / yawFast; // the tightest circle full lock can hold at 80 m/s
    expect(radiusAt80).toBeGreaterThan(120); // a 50 m hairpin is impossible at this speed
    expect(80 / fullLockYaw(P, 25)).toBeLessThan(radiusAt80);
  });

  // Why: keyboard taps must be small corrections at speed, not half-lock jabs.
  it("gives partial steering for a short tap, and ramps in more slowly at speed", () => {
    let slow = 0;
    let fast = 0;
    for (let i = 0; i < 0.1 / DT; i++) {
      slow = smoothSteer(slow, 1, 10);
      fast = smoothSteer(fast, 1, 70);
    }
    expect(fast).toBeLessThan(0.35);
    expect(fast).toBeLessThan(slow);
    expect(smoothSteer(0.5, 0, 90)).toBeCloseTo(0.5 - 8 * DT, 9); // returns as fast as ever
  });

  // Why: the twitchiness players felt in v1. A 0.15 s tap at 60 m/s turned the car 0.067
  // rad and then 0.054 more after release (the over-rotated nose kept dragging it round);
  // v2 turns 0.022 and stops (0.005). Measured against the v1 code on 2026-12-28.
  it("makes a quick tap a small correction that stops when the key is released", () => {
    let c = at(60);
    let steer = 0;
    for (let i = 0; i < 0.15 / DT; i++) {
      steer = smoothSteer(steer, 1, c.v);
      c = step(c, { throttle: 1, brake: 0, steer }, P, false);
    }
    const held = c.dir;
    for (let i = 0; i < 1 / DT; i++) {
      steer = smoothSteer(steer, 0, c.v);
      c = step(c, { throttle: 1, brake: 0, steer }, P, false);
    }
    expect(held).toBeLessThan(0.04);
    expect(c.dir - held).toBeLessThan(0.3 * held);
  });

  // Why: the car-up camera must turn the short way round and never spin through 2 pi.
  it("eases the camera toward the travel direction across the wrap", () => {
    const a = cameraAngle(3.1, -3.1, DT);
    expect(a).toBeGreaterThan(3.1 - 1e-9 - 2 * Math.PI); // stays near +pi / -pi
    expect(Math.abs(wrapAngle(a - Math.PI))).toBeLessThan(0.05);
    let c = 0;
    for (let i = 0; i < 1.5 / DT; i++) c = cameraAngle(c, 1, DT);
    expect(c).toBeCloseTo(1, 2); // settled within 1.5 s (7.5 time constants)
  });

  // Why: the touch pad maps drag distance to analogue steering, left positive.
  it("maps pad drags to steering", () => {
    expect(padSteer(0)).toBe(0);
    expect(padSteer(-28)).toBeCloseTo(0.5, 9); // drag left: steer left
    expect(padSteer(200)).toBe(-1);
  });

  // Why: kerbs mark corners (the speed cue) and brake boards sit before the corner, on
  // its outside; misplaced boards would teach the wrong braking.
  it("puts kerbs on corners and brake boards on the outside before the corner", () => {
    const loop = buildTrack({ x: [0, 1000, 1000, 0], y: [0, 0, 500, 500], width_m: 15 });
    expect(kerbStripes(loop, 8)).toEqual([]); // four points: no curvature to mark
    const kerbs = kerbStripes(buildTrack(MONZA), 8);
    expect(kerbs.length).toBeGreaterThan(50);
    const boards = brakeBoards(loop, [{ distance_m: 900, side: "left" }], 13.5);
    expect(boards.map((b) => b.metres)).toEqual([100, 50, 0]);
    expect(boards[2]).toMatchObject({ x: 900, y: 13.5 }); // heading +x: left is +y
    expect(brakeBoards(loop, [{ distance_m: 900, side: "right" }], 13.5)[2].y).toBeCloseTo(-13.5, 9);
    expect(MONZA.brake_points?.length).toBeGreaterThanOrEqual(5);
  });
});

describe("lap timing (decision 0054)", () => {
  const gates = [750, 1500, 2250];
  const drive = (path: number[], offAt: Set<number> = new Set()) => {
    let st = newLap();
    const laps: LapResult[] = [];
    path.forEach((s, i) => {
      const r = updateLap(st, s, i * 0.5, 0.5, offAt.has(i), gates, 3000);
      st = r.state;
      if (r.lap) laps.push(r.lap);
    });
    return { st, laps };
  };

  // Why: a lap only counts after every gate, in order, from one crossing to the next.
  it("times a lap from line to line with every gate", () => {
    const path = [2900, 2950, 50, 800, 1600, 2300, 2950, 100];
    const { laps } = drive(path);
    expect(laps).toHaveLength(1);
    expect(laps[0].valid).toBe(true);
    expect(laps[0].gates).toHaveLength(3);
    // Crossings interpolated inside their steps: 0.75 s (2950 -> 50) to 3.167 s (2950 -> 100).
    expect(laps[0].ms).toBe(2417);
  });

  // Why: skipping a gate (a shortcut) must not produce a lap.
  it("gives no lap when a gate is missed, and invalidates long track-limit abuse", () => {
    expect(drive([2900, 2950, 50, 800, 2300, 2950, 100]).laps).toHaveLength(0);
    const path = [2900, 2950, 50, ...Array.from({ length: 12 }, (_, i) => 100 + i * 5), 800, 1600, 2300, 2950, 100];
    const off = new Set(Array.from({ length: 12 }, (_, i) => 3 + i)); // 6 s on the grass
    const { laps } = drive(path, off);
    expect(laps).toHaveLength(1);
    expect(laps[0].valid).toBe(false);
  });

  // Why: the ghost and the live delta are the player's reference.
  it("places the ghost and works out the delta at the last gate", () => {
    expect(ghostAt(MONZA.ghost, 0)).toEqual({ x: MONZA.ghost.x[0], y: MONZA.ghost.y[0] });
    expect(ghostAt(MONZA.ghost, 1e9)).toEqual({ x: MONZA.ghost.x.at(-1), y: MONZA.ghost.y.at(-1) });
    expect(gateDelta([1700, 4800], [1680, 4830])).toBe(-30);
    expect(gateDelta([], [1680])).toBeNull();
  });
});

/**
 * A simple bot: pure-pursuit steering to a point ahead and a target speed from each
 * corner's grip limit. It drives the real physics around a real outline.
 */
function botLap(t: GameTrack, keys = false): LapResult | null {
  const track = buildTrack(t);
  const n = track.n;
  const curv = track.x.map((_, i) => {
    const a = (i - 1 + n) % n;
    const c = (i + 1) % n;
    const ax = track.x[a], ay = track.y[a], bx = track.x[i], by = track.y[i], cx = track.x[c], cy = track.y[c];
    const ab = Math.hypot(bx - ax, by - ay), bc = Math.hypot(cx - bx, cy - by), ac = Math.hypot(cx - ax, cy - ay);
    return (2 * Math.abs((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))) / (ab * bc * ac || 1);
  });
  const vmax = curv.map((k) => (k <= P.grip_aero ? P.top_speed : Math.min(P.top_speed, 0.92 * Math.sqrt(P.grip_base / (k - P.grip_aero)))));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 2 * n; i > 0; i--) {
      const j = i % n;
      const jp = (i - 1) % n;
      const ds = track.cum[jp + 1] - track.cum[jp];
      vmax[jp] = Math.min(vmax[jp], Math.sqrt(vmax[j] ** 2 + 2 * 0.8 * (P.brake_base + P.brake_aero * vmax[j] ** 2) * ds));
    }
  }
  const start = pointAtDistance(track, track.length - 150);
  let car: Car = { x: start.x, y: start.y, heading: start.heading, dir: start.heading, v: 40 };
  let lap = newLap();
  let hint = -1;
  let steer = 0;
  const gates = gateDistances(track, t.gates);
  for (let i = 0; i < 300 / DT; i++) {
    const pr = project(track, car.x, car.y, hint);
    hint = pr.index;
    const look = pointAtDistance(track, pr.s + Math.max(12, car.v * 0.5));
    const alpha = wrapAngle(Math.atan2(look.y - car.y, look.x - car.x) - car.heading);
    const ld = Math.hypot(look.x - car.x, look.y - car.y) || 1;
    const off = isOffTrack(pr.lateral, track.halfWidth);
    const yaw = (car.v * 2 * Math.sin(alpha)) / ld; // pure pursuit: the turn rate to the target
    const wanted = Math.max(-1, Math.min(1, yaw / Math.max(fullLockYaw(P, car.v, off), 1e-6)));
    if (keys) {
      // A keyboard player: a key is either held or not, through the game's key smoothing.
      steer = smoothSteer(steer, wanted > 0.25 ? 1 : wanted < -0.25 ? -1 : 0, car.v);
    } else {
      steer = wanted;
    }
    const target = vmax[pr.index];
    car = step(car, { throttle: car.v < target ? 1 : 0, brake: car.v > target + 1.5 ? 1 : 0, steer }, P, off);
    const after = project(track, car.x, car.y, hint);
    const r = updateLap(lap, after.s, (i + 1) * DT, DT, isOffTrack(after.lateral, track.halfWidth), gates, track.length);
    lap = r.state;
    if (r.lap) return r.lap;
  }
  return null;
}

describe("tuning on real circuits (decisions 0054, 0058)", () => {
  // Why: the handling was calibrated so a very good lap is near the real pole; a careful
  // bot must finish a valid lap, slower than the theoretical best but not absurdly so.
  it.each([
    ["Monza", MONZA],
    ["Monaco", MONACO],
  ])("a careful bot laps %s within plausible bounds", (_, t) => {
    const lap = botLap(t);
    expect(lap).not.toBeNull();
    expect(lap!.valid).toBe(true);
    expect(lap!.gates).toHaveLength(20);
    expect(lap!.ms).toBeGreaterThan(t.ideal_lap_ms * 0.97);
    expect(lap!.ms).toBeLessThan(t.ideal_lap_ms * 1.4);
  });

  // Why: most players use a keyboard (decision 0058). With keys only, held or released,
  // a careful driver must still finish valid laps. A bot's perfect reflexes also coped
  // with v1, so this guards viability rather than feel: the v2 constants failed it at the
  // Monaco hairpin until the extra steering lock and the friction circle went in.
  it.each([
    ["Monza", MONZA],
    ["Monaco", MONACO],
  ])("a keyboard-only bot laps %s within plausible bounds", (_, t) => {
    const lap = botLap(t, true);
    expect(lap).not.toBeNull();
    expect(lap!.valid).toBe(true);
    expect(lap!.ms).toBeGreaterThan(t.ideal_lap_ms * 0.97);
    expect(lap!.ms).toBeLessThan(t.ideal_lap_ms * 1.5);
  });
});
