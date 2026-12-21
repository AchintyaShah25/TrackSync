"use client";

import { useMemo } from "react";

import type { DriverRef, ReplayLine } from "@/lib/api/types";
import { seriesStyles } from "@/lib/charts/series";
import { trackFrame } from "@/lib/charts/trackFrame";
import type { CarState } from "@/lib/replay";

// Hand-rolled SVG like the track map (decision 0011); cars are placed by lib/replay (0052).
const PAD = 0.07;

export function ReplayMap({
  line,
  cars,
  drivers,
  highlighted,
  label,
}: {
  line: ReplayLine;
  cars: CarState[];
  drivers: DriverRef[]; // finishing order; decides which teammate gets the ring
  highlighted: string[]; // driver codes
  label: string;
}) {
  const box = useMemo(() => trackFrame(line.x, line.y, PAD), [line]);
  const fy = box.fy;
  const path = useMemo(
    () => line.x.map((px, i) => `${i ? "L" : "M"}${px.toFixed(4)},${fy(line.y[i]).toFixed(4)}`).join("") + "Z",
    [line, fy],
  );
  const styles = useMemo(() => seriesStyles(drivers), [drivers]);
  const unit = box.w * 0.012;

  // Start/finish: a short tick across the track at the reference lap's first point.
  const [x0, y0, x1, y1] = [line.x[0], fy(line.y[0]), line.x[1] ?? line.x[0], fy(line.y[1] ?? line.y[0])];
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = (-(y1 - y0) / len) * unit * 2.2;
  const ny = ((x1 - x0) / len) * unit * 2.2;

  // Labels for highlighted cars: the first of four spots around the dot that does not overlap
  // a label already placed (cars running nose to tail would otherwise print "PIAEC NOR").
  const fontSize = unit * 2.4;
  const labels = useMemo(() => {
    const placed: { code: string; x: number; y: number; anchor: "start" | "end" }[] = [];
    const boxes: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const w = fontSize * 2.1;
    const h = fontSize * 1.05;
    for (const c of cars) {
      if (c.x == null || c.y == null || !highlighted.includes(c.driver.code)) continue;
      const cx = c.x;
      const cy = fy(c.y);
      const r = unit * 1.5 * 1.3;
      const spots = [
        { x: cx + r, y: cy - r, anchor: "start" as const },
        { x: cx + r, y: cy + r + h * 0.8, anchor: "start" as const },
        { x: cx - r, y: cy - r, anchor: "end" as const },
        { x: cx - r, y: cy + r + h * 0.8, anchor: "end" as const },
      ];
      const fits = (s: (typeof spots)[number]) => {
        const x0 = s.anchor === "start" ? s.x : s.x - w;
        const b = { x0, x1: x0 + w, y0: s.y - h, y1: s.y };
        return boxes.every((o) => b.x1 < o.x0 || b.x0 > o.x1 || b.y1 < o.y0 || b.y0 > o.y1) ? b : null;
      };
      let chosen = spots[0];
      let box = fits(chosen);
      for (const s of spots.slice(1)) {
        if (box) break;
        const b = fits(s);
        if (b) {
          chosen = s;
          box = b;
        }
      }
      // All four taken: stack above the last label instead of printing on top of it.
      if (!box) {
        const top = Math.min(...boxes.map((o) => o.y0));
        chosen = { x: cx + r, y: top - h * 0.15, anchor: "start" };
        box = { x0: chosen.x, x1: chosen.x + w, y0: chosen.y - h, y1: chosen.y };
      }
      boxes.push(box);
      placed.push({ code: c.driver.code, ...chosen });
    }
    return placed;
  }, [cars, highlighted, fy, unit, fontSize]);

  // Highlighted cars last, so they sit on top.
  const order = [...cars].sort(
    (a, b) => Number(highlighted.includes(a.driver.code)) - Number(highlighted.includes(b.driver.code)),
  );

  return (
    <svg role="img" aria-label={label} viewBox={box.viewBox} className="mx-auto h-auto max-h-[60vh] w-full">
      <path d={path} fill="none" stroke="var(--color-border-strong)" strokeWidth={unit * 2.4} strokeLinejoin="round" />
      <line x1={x0 - nx} y1={y0 - ny} x2={x0 + nx} y2={y0 + ny} stroke="var(--color-text)" strokeWidth={unit * 0.6} />
      {order.map((c) => {
        if (c.x == null || c.y == null) return null;
        const s = styles.get(c.driver.id);
        const color = s?.color ?? "var(--chart-fallback-series)";
        const big = highlighted.includes(c.driver.code); // labelled below, after every dot
        const r = unit * (big ? 1.5 : 1.05);
        return (
          <g key={c.driver.id} data-car={c.driver.code}>
            <circle
              cx={c.x}
              cy={fy(c.y)}
              r={r}
              // The second driver of a team is a ring (the dashed-teammate rule, new-chart skill §3).
              fill={s?.dashed ? "var(--color-surface)" : color}
              stroke={color}
              strokeWidth={s?.dashed ? r * 0.55 : unit * 0.25}
              opacity={c.status === "pit" ? 0.5 : 1}
            />
          </g>
        );
      })}
      {labels.map((l) => (
        <text
          key={l.code}
          x={l.x}
          y={l.y}
          textAnchor={l.anchor}
          fontSize={fontSize}
          fontWeight={600}
          fill="var(--color-text)"
          stroke="var(--color-bg)"
          strokeWidth={unit * 0.5}
          paintOrder="stroke"
        >
          {l.code}
        </text>
      ))}
    </svg>
  );
}
