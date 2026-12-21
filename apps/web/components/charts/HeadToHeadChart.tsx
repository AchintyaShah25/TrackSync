"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

import { formatValue, type H2HMetric, type H2HRow } from "@/lib/charts/headToHead";

import { TooltipBox } from "./ChartTooltip";

const ROW_HEIGHT = 30;

type Datum = H2HRow & { left: string; right: string };

/**
 * Teammate head-to-head as one split bar per pair (decision 0051). The pair leader's share is
 * solid team colour on the left; the teammate's is a lighter, hatched team colour on the
 * right, so the split never relies on colour alone. The dashed line marks an even split.
 */
export function HeadToHeadChart({ rows, metric }: { rows: H2HRow[]; metric: H2HMetric }) {
  const data: Datum[] = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        left: `${r.a.code} ${formatValue(r.va, metric)}`,
        right: `${formatValue(r.vb, metric)} ${r.b.code}`,
      })),
    [rows, metric],
  );
  const leftByKey = useMemo(() => new Map(data.map((d) => [d.key, d.left])), [data]);

  return (
    <div style={{ height: rows.length * ROW_HEIGHT + 16 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" barCategoryGap={6} margin={{ top: 0, right: 72, bottom: 0, left: 0 }}>
          <XAxis type="number" domain={[0, 100]} hide />
          <YAxis
            type="category"
            dataKey="key"
            width={72}
            // Plain SVG text: Recharts' tick text wraps "NOR 374" onto two lines at this width.
            tick={({ x = 0, y = 0, payload }: TickProps) => (
              <text x={Number(x) - 6} y={Number(y)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--chart-text)">
                {leftByKey.get(String(payload?.value)) ?? ""}
              </text>
            )}
            tickLine={false}
            axisLine={false}
            interval={0}
          />
          <Tooltip
            cursor={{ fill: "var(--color-surface-muted)" }}
            content={(props) => <H2HTooltip {...props} metric={metric} />}
            isAnimationActive={false}
          />
          <Bar dataKey="pa" stackId="h2h" shape={SolidShape} isAnimationActive={false} />
          <Bar dataKey="pb" stackId="h2h" shape={HatchShape} isAnimationActive={false}>
            <LabelList dataKey="right" content={RightLabel} />
          </Bar>
          <ReferenceLine x={50} stroke="var(--chart-axis)" strokeDasharray="3 3" />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type TickProps = { x?: number | string; y?: number | string; payload?: { value?: unknown } };

type LabelProps = {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  height?: number | string;
  value?: unknown;
};

/** The teammate's count after the bar's end, unwrapped (see the tick note above). */
function RightLabel({ x = 0, y = 0, width = 0, height = 0, value }: LabelProps) {
  return (
    <text
      x={Number(x) + Number(width) + 6}
      y={Number(y) + Number(height) / 2}
      dy="0.32em"
      fontSize={11}
      fill="var(--chart-text)"
    >
      {String(value ?? "")}
    </text>
  );
}

type ShapeProps = { x?: number; y?: number; width?: number; height?: number; payload?: Datum };

function SolidShape({ x = 0, y = 0, width = 0, height = 0, payload }: ShapeProps) {
  if (!payload || width <= 0) return null;
  return <rect x={x} y={y} width={width} height={height} fill={payload.color} />;
}

function HatchShape({ x = 0, y = 0, width = 0, height = 0, payload }: ShapeProps) {
  if (!payload || width <= 0) return null;
  const id = `h2h-hatch-${payload.key.replace(/[^a-z0-9_-]/gi, "-")}`;
  return (
    <g>
      <defs>
        <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke={payload.color} strokeWidth="2" />
        </pattern>
      </defs>
      <rect x={x} y={y} width={width} height={height} fill={payload.color} fillOpacity={0.3} />
      <rect x={x} y={y} width={width} height={height} fill={`url(#${id})`} />
    </g>
  );
}

function H2HTooltip({ active, payload, metric }: TooltipContentProps<ValueType, NameType> & { metric: H2HMetric }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as Datum;
  return (
    <TooltipBox>
      <p className="mb-1 font-medium">{d.teamName}</p>
      <p className="flex justify-between gap-4">
        <span>{d.a.full_name}</span>
        <span>{formatValue(d.va, metric)}</span>
      </p>
      <p className="flex justify-between gap-4">
        <span>{d.b.full_name}</span>
        <span>{formatValue(d.vb, metric)}</span>
      </p>
      <p className="mt-1 text-subtle">
        {d.sharedRounds} round{d.sharedRounds === 1 ? "" : "s"} as teammates
      </p>
    </TooltipBox>
  );
}
