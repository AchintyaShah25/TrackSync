"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

import type { LapChartResponse } from "@/lib/api/types";
import { describePace, paceRows, type PaceRow } from "@/lib/charts/laps";
import { formatLapTime } from "@/lib/format";

import { TooltipBox } from "./ChartTooltip";

const ROW_HEIGHT = 22;

type Datum = PaceRow & { label: string; range: [number, number]; highlighted: boolean; color: string };

/**
 * Race pace as a box plot per driver (decision 0051): whiskers p10–p90, box q1–q3, a tick at
 * the median. Clean laps only. Highlighted drivers are drawn solid, the rest muted.
 */
export function PaceChart({ data, highlighted }: { data: LapChartResponse; highlighted: string[] }) {
  const { rows, excluded } = useMemo(() => paceRows(data), [data]);
  const chartData: Datum[] = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        label: r.driver.code,
        range: [r.p10, r.p90],
        highlighted: highlighted.includes(r.driver.code),
        color: r.driver.color_hex ?? "var(--chart-fallback-series)",
      })),
    [rows, highlighted],
  );
  const summary = useMemo(() => describePace(rows), [rows]);
  if (!rows.length) return null;
  const { lo, hi, ticks } = axisTicks(
    Math.min(...rows.map((r) => r.p10)),
    Math.max(...rows.map((r) => r.p90)),
  );

  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <figcaption className="sr-only">{summary}</figcaption>
      <div style={{ height: rows.length * ROW_HEIGHT + 40 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            layout="vertical"
            barCategoryGap={3}
            margin={{ top: 0, right: 16, bottom: 18, left: 0 }}
          >
            <CartesianGrid horizontal={false} />
            <XAxis
              type="number"
              domain={[lo, hi]}
              ticks={ticks}
              tick={{ fontSize: 11 }}
              tickLine={false}
              tickFormatter={(v: number) =>
                formatLapTime(v * 1000).replace(Number.isInteger(v) ? /\.\d+$/ : /(\.\d)\d+$/, Number.isInteger(v) ? "" : "$1")
              }
              label={{ value: "Lap time", position: "insideBottomRight", offset: -14, fontSize: 11 }}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={40}
              tick={{ fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              interval={0}
            />
            <Tooltip
              cursor={{ fill: "var(--color-surface-muted)" }}
              content={(props) => <PaceTooltip {...props} />}
              isAnimationActive={false}
            />
            <Bar dataKey="range" shape={BoxShape} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {excluded.length > 0 && (
        <p className="text-xs text-subtle">
          Not shown (fewer than five clean laps): {excluded.map((d) => d.code).join(", ")}.
        </p>
      )}
    </figure>
  );
}

/** Evenly spaced ticks on whole steps, so the last tick never crowds the one before it. */
function axisTicks(min: number, max: number): { lo: number; hi: number; ticks: number[] } {
  const span = max - min;
  const step = span > 8 ? 2 : span > 3 ? 1 : 0.5;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ticks.push(Math.round(t * 10) / 10);
  return { lo, hi, ticks };
}

type ShapeProps = { x?: number; y?: number; width?: number; height?: number; payload?: Datum };

/** Whisker, box and median for one driver, scaled from the bar's p10–p90 pixel span. */
function BoxShape({ x = 0, y = 0, width = 0, height = 0, payload }: ShapeProps) {
  if (!payload) return null;
  const span = payload.p90 - payload.p10;
  const px = (v: number) => x + (span > 0 ? ((v - payload.p10) / span) * width : 0);
  const mid = y + height / 2;
  const boxH = Math.max(6, height * 0.62);
  const opacity = payload.highlighted ? 1 : 0.55;
  const c = payload.color;
  return (
    <g opacity={opacity}>
      <line x1={x} x2={x + width} y1={mid} y2={mid} stroke={c} strokeWidth={1.25} />
      <line x1={x} x2={x} y1={mid - boxH / 4} y2={mid + boxH / 4} stroke={c} strokeWidth={1.25} />
      <line x1={x + width} x2={x + width} y1={mid - boxH / 4} y2={mid + boxH / 4} stroke={c} strokeWidth={1.25} />
      <rect
        x={px(payload.q1)}
        y={mid - boxH / 2}
        width={Math.max(1, px(payload.q3) - px(payload.q1))}
        height={boxH}
        fill={c}
        fillOpacity={0.35}
        stroke={c}
        strokeWidth={1.25}
        rx={2}
      />
      <line
        x1={px(payload.median)}
        x2={px(payload.median)}
        y1={mid - boxH / 2}
        y2={mid + boxH / 2}
        stroke="var(--color-text)"
        strokeWidth={2}
      />
    </g>
  );
}

function PaceTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as Datum;
  const t = (s: number) => formatLapTime(Math.round(s * 1000));
  return (
    <TooltipBox>
      <p className="mb-1 font-medium">{d.driver.full_name}</p>
      <p className="flex justify-between gap-4">
        <span className="text-subtle">Median</span>
        <span>{t(d.median)}</span>
      </p>
      <p className="flex justify-between gap-4">
        <span className="text-subtle">Middle half</span>
        <span>
          {t(d.q1)} – {t(d.q3)}
        </span>
      </p>
      <p className="flex justify-between gap-4">
        <span className="text-subtle">10th–90th pct</span>
        <span>
          {t(d.p10)} – {t(d.p90)}
        </span>
      </p>
      <p className="mt-1 text-subtle">{d.laps} clean laps</p>
    </TooltipBox>
  );
}
