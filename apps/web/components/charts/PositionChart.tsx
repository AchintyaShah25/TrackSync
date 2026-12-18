"use client";

import { useMemo } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

import type { LapChartResponse } from "@/lib/api/types";
import { describePositions, positionRows, type PositionRow } from "@/lib/charts/laps";
import { seriesStyles } from "@/lib/charts/series";

import { TooltipBox } from "./ChartTooltip";

type DotProps = { cx?: number; cy?: number; payload?: PositionRow; index?: number };

/**
 * Every car's running position, lap by lap (lap 0 is the grid). Selected drivers are drawn
 * on top in full colour with their pit stops marked; the rest stay faint for context.
 */
export function PositionChart({ data, selected }: { data: LapChartResponse; selected: string[] }) {
  const rows = useMemo(() => positionRows(data), [data]);
  const styles = useMemo(() => seriesStyles(data.drivers), [data.drivers]);
  const summary = useMemo(() => describePositions(data), [data]);
  const byCode = new Map(data.drivers.map((d) => [d.code, d.id]));
  const chosen = new Set(selected.map((c) => byCode.get(c)).filter(Boolean) as string[]);
  const pits = new Map(data.series.map((s) => [s.driver_id, new Set(s.pit_laps)]));
  const maxPos = Math.max(
    data.series.length,
    ...data.series.flatMap((s) => [s.grid ?? 0, ...s.positions.map((p) => p ?? 0)]),
  );
  const ticks = [1, ...[5, 10, 15, 20, 25].filter((t) => t < maxPos), maxPos];
  // Draw faint lines first so the highlighted ones sit on top.
  const order = [...data.series].sort((a, b) => Number(chosen.has(a.driver_id)) - Number(chosen.has(b.driver_id)));

  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="h-[380px] sm:h-[460px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 14, right: 24, bottom: 18, left: -12 }}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="lap"
              type="number"
              domain={[0, data.total_laps]}
              allowDecimals={false}
              tick={{ fontSize: 11 }}
              tickLine={false}
              label={{ value: "Lap", position: "insideBottomRight", offset: -14, fontSize: 11 }}
            />
            <YAxis
              reversed
              domain={[1, maxPos]}
              ticks={[...new Set(ticks)]}
              allowDecimals={false}
              width={44}
              tick={{ fontSize: 11 }}
              tickFormatter={(v: number) => `P${v}`}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
              content={(props) => <PositionTooltip {...props} data={data} chosen={chosen} />}
              isAnimationActive={false}
            />
            {order.map((s) => {
              const style = styles.get(s.driver_id)!;
              const on = chosen.has(s.driver_id);
              const driverPits = pits.get(s.driver_id)!;
              return (
                <Line
                  key={s.driver_id}
                  dataKey={s.driver_id}
                  name={data.drivers.find((d) => d.id === s.driver_id)?.code}
                  type="linear"
                  stroke={style.color}
                  strokeWidth={on ? 2.25 : 1}
                  strokeOpacity={on || chosen.size === 0 ? 1 : 0.22}
                  strokeDasharray={style.dashed ? "5 3" : undefined}
                  connectNulls={false}
                  isAnimationActive={false}
                  activeDot={on ? { r: 3 } : false}
                  dot={
                    on
                      ? ({ cx, cy, payload, index }: DotProps) =>
                          payload && driverPits.has(payload.lap) && cx != null && cy != null ? (
                            <circle
                              key={`${s.driver_id}-pit-${index}`}
                              cx={cx}
                              cy={cy}
                              r={3.5}
                              fill="var(--color-surface)"
                              stroke={style.color}
                              strokeWidth={2}
                            />
                          ) : (
                            <g key={`${s.driver_id}-${index}`} />
                          )
                      : false
                  }
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function PositionTooltip({
  active,
  label,
  data,
  chosen,
}: TooltipContentProps<ValueType, NameType> & { data: LapChartResponse; chosen: Set<string> }) {
  if (!active || label == null) return null;
  const lap = Number(label);
  const at = data.series
    .map((s) => {
      const pos = lap === 0 ? s.grid : s.positions[s.laps.indexOf(lap)];
      return { s, pos: pos ?? null, pit: s.pit_laps.includes(lap) };
    })
    .filter((x) => x.pos != null && (chosen.size === 0 ? x.pos <= 3 : chosen.has(x.s.driver_id)))
    .sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99));
  const code = (id: string) => data.drivers.find((d) => d.id === id)?.code ?? id;
  return (
    <TooltipBox>
      <p className="mb-1 text-subtle">{lap === 0 ? "Grid" : `Lap ${lap}`}</p>
      {at.map(({ s, pos, pit }) => (
        <p key={s.driver_id} className="flex justify-between gap-4">
          <span className="font-medium">{code(s.driver_id)}</span>
          <span>
            P{pos}
            {pit ? " · pit" : ""}
          </span>
        </p>
      ))}
    </TooltipBox>
  );
}
