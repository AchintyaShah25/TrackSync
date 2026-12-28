"use client";

import { useTheme } from "next-themes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { GameTrack } from "@/lib/api/types";
import { formatLapTime } from "@/lib/format";
import { gateDelta, ghostAt } from "@/lib/game/ghost";
import { newLap, updateLap, type LapResult, type LapState } from "@/lib/game/lap";
import { DT, isOffTrack, smoothSteer, step, type Car, type Input } from "@/lib/game/physics";
import { buildTrack, gateDistances, pointAtDistance, project } from "@/lib/game/track";
import { brakeBoards, cameraAngle, kerbStripes, PAD_FULL_PX, padSteer, type Board, type Stripe } from "@/lib/game/view";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { Button } from "../ui/Button";

// The racing game (decisions 0054, 0058): Canvas 2D for the world, the DOM for the HUD so
// it stays readable and accessible. Physics runs at a fixed 120 Hz on an accumulator;
// drawing follows requestAnimationFrame. The view turns with the car (car points up) unless
// the visitor asks for reduced motion, which keeps the original north-up view.

const FLYING_START_M = 150; // start this far before the line, at speed, like a qualifying lap
const FLYING_START_V = 40; // m/s
const CAR_L = 5.4; // m
const CAR_W = 2.0;
const HUD_MS = 100;
const VIEW_SLOW_M = 160; // metres across the shorter side of the view when slow
const VIEW_FAST_M = 340; // ... and at top speed (fixed at the middle with reduced motion)
const LEAD_S = 0.6; // north-up view: the camera looks this far ahead, in seconds of travel
const ANCHOR = 0.68; // car-up view: the car sits this far down, so the road ahead fills it
const KERB_W = 1.4; // m
const BOARD_OFFSET = 7; // m beyond the track edge, clear of the kerbs
const CAR_MIN_PX = 12; // cars never draw smaller than this on screen

type Phase = "ready" | "running" | "paused";

export interface HudState {
  speed: number; // m/s
  lapMs: number | null;
  last: LapResult | null;
  best: number | null;
  delta: number | null; // ms vs the pole lap at the last gate
  invalid: boolean;
  offTrack: boolean;
}

interface Colors {
  grass: string;
  asphalt: string;
  line: string;
  text: string;
  muted: string;
  accent: string;
  ghost: string;
}

function readColors(ghostHex: string | null): Colors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    grass: v("--color-surface-muted"),
    asphalt: v("--color-border-strong"),
    line: v("--color-surface"),
    text: v("--color-text"),
    muted: v("--color-text-muted"),
    accent: v("--color-accent"),
    ghost: ghostHex ?? v("--chart-fallback-series"),
  };
}

export function GameCanvas({
  track: data,
  units = "metric",
  onLap,
}: {
  track: GameTrack;
  units?: "metric" | "imperial";
  onLap?: (lap: LapResult) => void;
}) {
  const track = useMemo(() => buildTrack(data), [data]);
  const gates = useMemo(() => gateDistances(track, data.gates), [track, data.gates]);
  const kerbs = useMemo(() => kerbStripes(track, track.halfWidth + 0.6), [track]);
  const boards = useMemo(
    () => brakeBoards(track, data.brake_points ?? [], track.halfWidth + BOARD_OFFSET),
    [track, data.brake_points],
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const { resolvedTheme } = useTheme();
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const touch = useMediaQuery("(pointer: coarse)");
  const [phase, setPhase] = useState<Phase>("ready");
  const [hud, setHud] = useState<HudState>({
    speed: 0,
    lapMs: null,
    last: null,
    best: null,
    delta: null,
    invalid: false,
    offTrack: false,
  });
  const [announcement, setAnnouncement] = useState("");

  // Mutable game state lives in refs: the loop must not re-render React 120 times a second.
  const sim = useRef({
    car: null as Car | null,
    lap: newLap() as LapState,
    hint: -1,
    time: 0,
    steer: 0,
    cam: 0, // car-up view angle, eased toward the travel direction
    keys: { left: false, right: false, up: false, down: false },
    touch: { steer: 0, brake: false }, // the drag pad's analogue steering, and Brake
    best: null as number | null,
    last: null as LapResult | null,
    offTrack: false,
  });
  const colors = useRef<Colors | null>(null);
  const onLapRef = useRef(onLap);
  useEffect(() => {
    onLapRef.current = onLap;
  }, [onLap]);

  const reset = useCallback(() => {
    const start = pointAtDistance(track, track.length - FLYING_START_M);
    const s = sim.current;
    s.car = { x: start.x, y: start.y, heading: start.heading, dir: start.heading, v: FLYING_START_V };
    s.lap = newLap();
    s.hint = -1;
    s.steer = 0;
    s.cam = start.heading;
  }, [track]);

  useEffect(() => {
    reset();
  }, [reset]);

  useEffect(() => {
    colors.current = readColors(data.ghost.driver.color_hex);
  }, [resolvedTheme, data.ghost.driver.color_hex]);

  // Keyboard: only while the game area is focused, so arrow keys still scroll the page
  // otherwise.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const map: Record<string, keyof typeof sim.current.keys> = {
      ArrowLeft: "left",
      a: "left",
      A: "left",
      ArrowRight: "right",
      d: "right",
      D: "right",
      ArrowUp: "up",
      w: "up",
      W: "up",
      ArrowDown: "down",
      s: "down",
      S: "down",
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === "p" || e.key === "P" || e.key === "Escape") {
        e.preventDefault();
        setPhase((p) => (p === "running" ? "paused" : p === "paused" ? "running" : p));
        return;
      }
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        reset();
        return;
      }
      const k = map[e.key];
      if (k) {
        e.preventDefault();
        sim.current.keys[k] = true;
        setPhase((p) => (p === "ready" ? "running" : p));
      }
    };
    const up = (e: KeyboardEvent) => {
      const k = map[e.key];
      if (k) sim.current.keys[k] = false;
    };
    el.addEventListener("keydown", down);
    el.addEventListener("keyup", up);
    return () => {
      el.removeEventListener("keydown", down);
      el.removeEventListener("keyup", up);
    };
  }, [reset]);

  // Pause when the tab hides or the game loses focus.
  useEffect(() => {
    const pause = () => setPhase((p) => (p === "running" ? "paused" : p));
    const onVis = () => document.hidden && pause();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", pause);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", pause);
    };
  }, []);

  // The loop: physics on a fixed step, drawing every frame, HUD ten times a second.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let frame = 0;
    let last = performance.now();
    let acc = 0;
    let lastHud = 0;
    const s = sim.current;

    const physicsStep = () => {
      if (!s.car) return;
      const k = s.keys;
      const t = s.touch;
      const steerTarget = (k.left ? 1 : 0) - (k.right ? 1 : 0);
      // Keys ease in (more slowly at speed); the touch pad is already analogue.
      s.steer = steerTarget === 0 && t.steer !== 0 ? t.steer : smoothSteer(s.steer, steerTarget, s.car.v);
      const braking = k.down || t.brake;
      const input: Input = {
        throttle: k.up || (touch && !braking) ? 1 : 0,
        brake: braking ? 1 : 0,
        steer: s.steer,
      };
      const before = project(track, s.car.x, s.car.y, s.hint);
      s.car = step(s.car, input, data.physics, isOffTrack(before.lateral, track.halfWidth));
      s.time += DT;
      s.cam = cameraAngle(s.cam, s.car.dir, DT);
      const pr = project(track, s.car.x, s.car.y, before.index);
      s.hint = pr.index;
      // Soft barrier: past the wall distance the car is eased back and slowed.
      if (Math.abs(pr.lateral) > 35) {
        const centre = pointAtDistance(track, pr.s);
        const k2 = 35 / Math.abs(pr.lateral);
        s.car = {
          ...s.car,
          x: centre.x + (s.car.x - centre.x) * k2,
          y: centre.y + (s.car.y - centre.y) * k2,
          v: s.car.v * 0.97,
        };
      }
      s.offTrack = isOffTrack(pr.lateral, track.halfWidth);
      const r = updateLap(s.lap, pr.s, s.time, DT, s.offTrack, gates, track.length);
      s.lap = r.state;
      if (r.lap) {
        s.last = r.lap;
        if (r.lap.valid && (s.best === null || r.lap.ms < s.best)) s.best = r.lap.ms;
        const vsPole = (r.lap.ms - data.ghost.lap_time_ms) / 1000;
        setAnnouncement(
          `Lap ${formatLapTime(r.lap.ms)}${r.lap.valid ? "" : ", invalid (track limits)"}, ${Math.abs(vsPole).toFixed(2)} s ${
            vsPole >= 0 ? "off" : "under"
          } the pole lap.`,
        );
        onLapRef.current?.(r.lap);
      }
    };

    const draw = () => {
      const c = colors.current;
      if (!c || !s.car) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      // Zoom from the canvas size, so phones see as much track as desktops.
      const share = reduced ? 0.5 : Math.min(s.car.v / data.physics.top_speed, 1);
      const zoom = Math.min(w, h) / (VIEW_SLOW_M + (VIEW_FAST_M - VIEW_SLOW_M) * share); // px per metre
      const carUp = !reduced;
      const lead = carUp ? 0 : s.car.v * LEAD_S;
      const camX = s.car.x + Math.cos(s.car.dir) * lead;
      const camY = s.car.y + Math.sin(s.car.dir) * lead;
      const carScale = Math.max(1, CAR_MIN_PX / (CAR_L * zoom));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = c.grass;
      ctx.fillRect(0, 0, w, h);
      // World -> screen (screen y grows downward). Car-up: the car sits low in the view and
      // the world turns so its travel direction points up. Reduced motion: north up.
      ctx.save();
      ctx.translate(w / 2, carUp ? h * ANCHOR : h / 2);
      ctx.scale(zoom, -zoom);
      if (carUp) ctx.rotate(Math.PI / 2 - s.cam);
      ctx.translate(-camX, -camY);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.beginPath();
      track.x.forEach((x, i) => (i ? ctx.lineTo(x, track.y[i]) : ctx.moveTo(x, track.y[i])));
      ctx.closePath();
      ctx.strokeStyle = c.line;
      ctx.lineWidth = data.width_m + 1.2;
      ctx.stroke();
      ctx.strokeStyle = c.asphalt;
      ctx.lineWidth = data.width_m - 0.6;
      ctx.stroke();
      const near = Math.hypot(w, h) / zoom; // metres: anything farther is off screen
      drawStripes(ctx, kerbs, camX, camY, near, c);
      drawBoards(ctx, boards, camX, camY, near, c);
      // Start/finish line across the track.
      const st = pointAtDistance(track, 0);
      ctx.save();
      ctx.translate(st.x, st.y);
      ctx.rotate(st.heading);
      ctx.fillStyle = c.text;
      ctx.fillRect(-0.6, -data.width_m / 2, 1.2, data.width_m);
      ctx.restore();
      // Ghost, then the player's car on top.
      const lapMs = s.lap.lapStart !== null ? (s.time - s.lap.lapStart) * 1000 : null;
      if (lapMs !== null) {
        const g = ghostAt(data.ghost, lapMs);
        const g2 = ghostAt(data.ghost, lapMs + 50);
        drawCar(ctx, g.x, g.y, Math.atan2(g2.y - g.y, g2.x - g.x), c.ghost, 0.5, carScale);
      }
      drawCar(ctx, s.car.x, s.car.y, s.car.heading, c.accent, 1, carScale);
      ctx.restore();
      drawMiniMap(ctx, w, track.x, track.y, s.car, lapMs !== null ? ghostAt(data.ghost, lapMs) : null, c);
    };

    const loop = (now: number) => {
      const elapsed = Math.min((now - last) / 1000, 0.1); // never simulate a long gap at once
      last = now;
      if (phase === "running") {
        acc += elapsed;
        while (acc >= DT) {
          physicsStep();
          acc -= DT;
        }
      }
      draw();
      if (now - lastHud > HUD_MS) {
        lastHud = now;
        setHud({
          speed: s.car?.v ?? 0,
          lapMs: s.lap.lapStart !== null ? Math.round((s.time - s.lap.lapStart) * 1000) : null,
          last: s.last,
          best: s.best,
          delta: gateDelta(s.lap.gateTimes, data.ghost_gate_ms),
          invalid: s.lap.invalid,
          offTrack: s.offTrack,
        });
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [phase, track, gates, data, reduced, touch, kerbs, boards]);

  const speed = units === "imperial" ? hud.speed * 2.23694 : hud.speed * 3.6;
  const start = () => {
    setPhase("running");
    wrapRef.current?.focus();
  };
  const brake = (on: boolean) => {
    sim.current.touch.brake = on;
    if (on) setPhase((p) => (p === "ready" ? "running" : p));
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={wrapRef}
        tabIndex={0}
        role="application"
        aria-label={`Racing game on ${data.name}. Arrow keys or WASD to drive, P to pause, R to restart the lap.`}
        className="relative overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <canvas
          ref={canvasRef}
          className="block h-[60vh] max-h-[560px] min-h-[320px] w-full touch-none"
          aria-hidden
        />
        {phase !== "running" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-bg/70 p-4 text-center">
            <p className="font-medium">{phase === "paused" ? "Paused" : `${data.name}`}</p>
            <p className="max-w-sm text-sm text-muted">
              {touch
                ? "The car accelerates by itself. Drag the pad left or right to steer, and hold Brake to slow down."
                : "Arrow keys or WASD to drive. P pauses, R restarts the lap."}{" "}
              Beat {data.ghost.driver.full_name}&apos;s {data.ghost.season} pole lap.
            </p>
            <Button variant="primary" onClick={start}>
              {phase === "paused" ? "Resume" : "Start"}
            </Button>
          </div>
        )}
        {touch && phase === "running" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3">
            <div className="pointer-events-auto">
              <SteerPad onSteer={(v) => (sim.current.touch.steer = v)} />
            </div>
            <div className="pointer-events-auto">
              <TouchButton label="Brake" onChange={brake}>
                Brake
              </TouchButton>
            </div>
          </div>
        )}
      </div>
      <Hud hud={hud} speed={speed} units={units} poleMs={data.ghost.lap_time_ms} />
      <div className="flex flex-wrap items-center gap-2">
        {phase === "running" ? (
          <Button size="sm" onClick={() => setPhase("paused")}>
            Pause
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            reset();
            wrapRef.current?.focus();
          }}
        >
          Restart lap
        </Button>
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}

function TouchButton({
  label,
  children,
  onChange,
}: {
  label: string;
  children: React.ReactNode;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className="h-14 min-w-14 select-none rounded-lg border border-border bg-surface/90 px-4 text-lg font-medium"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onChange(true);
      }}
      onPointerUp={() => onChange(false)}
      onPointerCancel={() => onChange(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </button>
  );
}

/** Touch steering: drag left or right from where the finger lands (decision 0058). */
function SteerPad({ onSteer }: { onSteer: (v: number) => void }) {
  const origin = useRef<number | null>(null);
  const [value, setValue] = useState(0);
  const set = (v: number) => {
    setValue(v);
    onSteer(v);
  };
  const end = () => {
    origin.current = null;
    set(0);
  };
  return (
    <div
      role="slider"
      aria-label="Steering: drag left or right"
      aria-orientation="horizontal"
      aria-valuemin={-100}
      aria-valuemax={100}
      aria-valuenow={Math.round(-value * 100)}
      tabIndex={-1}
      className="relative h-16 w-44 touch-none select-none rounded-full border border-border bg-surface/90"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        origin.current = e.clientX;
      }}
      onPointerMove={(e) => {
        if (origin.current !== null) set(padSteer(e.clientX - origin.current));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span
        aria-hidden
        className="absolute top-1/2 left-1/2 h-11 w-11 rounded-full border border-border-strong bg-surface"
        style={{ transform: `translate(calc(-50% + ${-value * PAD_FULL_PX}px), -50%)` }}
      />
    </div>
  );
}

function Hud({
  hud,
  speed,
  units,
  poleMs,
}: {
  hud: HudState;
  speed: number;
  units: "metric" | "imperial";
  poleMs: number;
}) {
  const delta = hud.delta === null ? "–" : `${hud.delta >= 0 ? "+" : "−"}${(Math.abs(hud.delta) / 1000).toFixed(2)}`;
  const items: [string, string, string?][] = [
    ["Speed", `${Math.round(speed)} ${units === "imperial" ? "mph" : "km/h"}`],
    ["Lap", hud.lapMs === null ? "Flying start" : formatLapTime(hud.lapMs)],
    ["vs pole", delta],
    ["Last", hud.last ? `${formatLapTime(hud.last.ms)}${hud.last.valid ? "" : " (invalid)"}` : "–"],
    ["Best", hud.best === null ? "–" : formatLapTime(hud.best)],
    ["Pole", formatLapTime(poleMs)],
  ];
  return (
    <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-border bg-border text-sm sm:grid-cols-6" data-testid="game-hud">
      {items.map(([label, value]) => (
        <div key={label} className="flex flex-col bg-surface px-3 py-2">
          <dt className="text-xs text-subtle">{label}</dt>
          <dd className="font-medium tabular-nums" data-testid={`hud-${label.toLowerCase().replace(/\s/g, "-")}`}>
            {value}
          </dd>
        </div>
      ))}
      {(hud.invalid || hud.offTrack) && (
        <p className="col-span-3 bg-surface px-3 py-2 text-xs text-danger sm:col-span-6" role="status">
          {hud.invalid ? "Track limits: this lap won't count." : "Off track"}
        </p>
      )}
    </dl>
  );
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  heading: number,
  color: string,
  alpha: number,
  scale: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(-CAR_L / 2, -CAR_W / 2, CAR_L, CAR_W, 0.6);
  ctx.fill();
  ctx.restore();
}

/** Kerb stripes near the camera, two filled paths (light and dark) for speed. */
function drawStripes(ctx: CanvasRenderingContext2D, stripes: Stripe[], cx: number, cy: number, near: number, c: Colors) {
  for (const dark of [false, true]) {
    ctx.beginPath();
    for (const st of stripes) {
      if (st.dark !== dark || Math.abs(st.x - cx) > near || Math.abs(st.y - cy) > near) continue;
      const ux = Math.cos(st.heading) * 2; // half the 4 m stripe, along the track
      const uy = Math.sin(st.heading) * 2;
      const vx = -Math.sin(st.heading) * (KERB_W / 2); // half the width, across it
      const vy = Math.cos(st.heading) * (KERB_W / 2);
      ctx.moveTo(st.x - ux - vx, st.y - uy - vy);
      ctx.lineTo(st.x + ux - vx, st.y + uy - vy);
      ctx.lineTo(st.x + ux + vx, st.y + uy + vy);
      ctx.lineTo(st.x - ux + vx, st.y - uy + vy);
      ctx.closePath();
    }
    ctx.fillStyle = dark ? c.muted : c.line;
    ctx.fill();
  }
}

/** Brake boards: 100, 50 and 0 m before each braking zone, stronger as the corner nears. */
function drawBoards(ctx: CanvasRenderingContext2D, boards: Board[], cx: number, cy: number, near: number, c: Colors) {
  ctx.save();
  ctx.fillStyle = c.muted;
  for (const b of boards) {
    if (Math.abs(b.x - cx) > near || Math.abs(b.y - cy) > near) continue;
    ctx.globalAlpha = b.metres === 0 ? 0.9 : b.metres === 50 ? 0.65 : 0.4;
    const ux = Math.cos(b.heading) * 0.7; // 1.4 m along the track
    const uy = Math.sin(b.heading) * 0.7;
    const vx = -Math.sin(b.heading) * 3.5; // 7 m across it, readable at speed
    const vy = Math.cos(b.heading) * 3.5;
    ctx.beginPath();
    ctx.moveTo(b.x - ux - vx, b.y - uy - vy);
    ctx.lineTo(b.x + ux - vx, b.y + uy - vy);
    ctx.lineTo(b.x + ux + vx, b.y + uy + vy);
    ctx.lineTo(b.x - ux + vx, b.y - uy + vy);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawMiniMap(
  ctx: CanvasRenderingContext2D,
  w: number,
  xs: number[],
  ys: number[],
  car: Car,
  ghost: { x: number; y: number } | null,
  c: Colors,
) {
  const size = Math.min(120, w * 0.28);
  const pad = 10;
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = (size - 12) / Math.max(maxX - minX, maxY - minY);
  const ox = w - size - pad + 6;
  const oy = pad + 6;
  const px = (x: number) => ox + (x - minX) * k;
  const py = (y: number) => oy + (maxY - y) * k;
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = c.line;
  ctx.fillRect(w - size - pad, pad, size, size);
  ctx.globalAlpha = 1;
  ctx.beginPath();
  xs.forEach((x, i) => (i ? ctx.lineTo(px(x), py(ys[i])) : ctx.moveTo(px(x), py(ys[i]))));
  ctx.closePath();
  ctx.strokeStyle = c.asphalt;
  ctx.lineWidth = 2;
  ctx.stroke();
  if (ghost) {
    ctx.fillStyle = c.ghost;
    ctx.beginPath();
    ctx.arc(px(ghost.x), py(ghost.y), 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = c.accent;
  ctx.beginPath();
  ctx.arc(px(car.x), py(car.y), 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
