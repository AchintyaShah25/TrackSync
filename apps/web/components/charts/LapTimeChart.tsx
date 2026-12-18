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

import type { DriverRef, LapChartResponse } from "@/lib/api/types";
import { lapTimeRows, type LapTimeRow } from "@/lib/charts/laps";
import { seriesStyles } from "@/lib/charts/series";
import { formatLapTime } from "@/lib/format";

import { TooltipBox } from "./ChartTooltip";

/** Lap times of the chosen drivers; pit and slow laps are dropped unless `all`. */
export function LapTimeChart({ data, drivers, all }: { data: LapChartResponse; drivers: DriverRef[]; all: boolean }) {
  const ids = useMemo(() => drivers.map((d) => d.id), [drivers]);
  const rows = useMemo(() => lapTimeRows(data, ids, all), [data, ids, all]);
  const styles = useMemo(() => seriesStyles(drivers), [drivers]);
  const summary = useMemo(() => describe(rows, drivers, all), [rows, drivers, all]);

  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <figcaption className="sr-only">{summary}</figcaption>
      <div className="h-[300px] sm:h-[340px]">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 24, bottom: 18, left: 4 }}>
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
              domain={["dataMin - 0.5", "dataMax + 0.5"]}
              width={56}
              tick={{ fontSize: 11 }}
              tickFormatter={(v: number) => formatLapTime(v * 1000).replace(/\.\d+$/, "")}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip
              cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
              content={(props) => <LapTooltip {...props} drivers={drivers} />}
              isAnimationActive={false}
            />
            {drivers.map((d) => {
              const s = styles.get(d.id)!;
              return (
                <Line
                  key={d.id}
                  dataKey={d.id}
                  name={d.code}
                  type="linear"
                  stroke={s.color}
                  strokeWidth={1.75}
                  strokeDasharray={s.dashed ? "5 3" : undefined}
                  dot={{ r: 1.5, strokeWidth: 0, fill: s.color }}
                  activeDot={{ r: 3 }}
                  connectNulls
                  isAnimationActive={false}
                />
              );
            })}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

function LapTooltip({
  active,
  label,
  payload,
  drivers,
}: TooltipContentProps<ValueType, NameType> & { drivers: DriverRef[] }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as Record<string, number>;
  return (
    <TooltipBox>
      <p className="mb-1 text-subtle">Lap {label}</p>
      {drivers
        .filter((d) => row[d.id] != null)
        .map((d) => (
          <p key={d.id} className="flex justify-between gap-4">
            <span className="font-medium">{d.code}</span>
            <span>{formatLapTime(Math.round(row[d.id] * 1000))}</span>
          </p>
        ))}
    </TooltipBox>
  );
}

function describe(rows: LapTimeRow[], drivers: DriverRef[], all: boolean): string {
  if (!drivers.length) return "No drivers selected.";
  const parts = drivers.map((d) => {
    const times = rows.map((r) => r[d.id]).filter((t): t is number => t != null);
    if (!times.length) return `${d.full_name}: no laps`;
    const best = Math.min(...times);
    return `${d.full_name}: ${times.length} laps, fastest ${formatLapTime(Math.round(best * 1000))}`;
  });
  return `Lap times${all ? "" : " without pit and slow laps"}. ${parts.join(". ")}.`;
}
