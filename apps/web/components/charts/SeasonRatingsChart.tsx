"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

import type { SeasonRating } from "@/lib/api/types";
import { formatAverage, RATING_MAX } from "@/lib/votes";

import { TooltipBox } from "./ChartTooltip";

type Datum = SeasonRating & { label: string; value: number };

const dotdNames = (r: SeasonRating) => r.dotd.map((d) => d.full_name).join(" and ") || "none";

/** Average fan rating per race of a season (decision 0055), with a table for screen readers. */
export function SeasonRatingsChart({ races, season }: { races: SeasonRating[]; season: number }) {
  const data: Datum[] = races
    .filter((r) => r.average !== null)
    .map((r) => ({ ...r, label: `R${r.round}`, value: r.average ?? 0 }));
  const best = [...data].sort((a, b) => b.value - a.value)[0];
  const summary = best
    ? `Average fan rating for ${data.length} race${data.length === 1 ? "" : "s"} of ${season}; highest: ${best.name}, ${formatAverage(best.value)} out of ${RATING_MAX}.`
    : `No fan ratings for ${season} yet.`;
  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
            <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--chart-text)" }} tickLine={false} axisLine={{ stroke: "var(--chart-axis)" }} />
            <YAxis
              domain={[0, RATING_MAX]}
              ticks={[0, 1, 2, 3, 4, 5]}
              tick={{ fontSize: 11, fill: "var(--chart-text)" }}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip cursor={{ fill: "var(--color-surface-muted)" }} content={RatingTooltip} isAnimationActive={false} />
            <Bar dataKey="value" fill="var(--chart-secondary-series)" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="text-xs text-subtle">Average of 1–5 star ratings, given in the three days after each race.</figcaption>
      <div className="sr-only">
        <table>
          <caption>Fan ratings and driver of the day, {season}</caption>
          <thead>
            <tr>
              <th scope="col">Race</th>
              <th scope="col">Average rating</th>
              <th scope="col">Ratings</th>
              <th scope="col">Driver of the day</th>
            </tr>
          </thead>
          <tbody>
            {races.map((r) => (
              <tr key={r.event_id}>
                <td>{r.name}</td>
                <td>{r.average === null ? "none" : formatAverage(r.average)}</td>
                <td>{r.ratings}</td>
                <td>{dotdNames(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function RatingTooltip({ active, payload }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as Datum;
  return (
    <TooltipBox>
      <p className="mb-1 font-medium">{d.name}</p>
      <p>
        {formatAverage(d.value)} / {RATING_MAX} from {d.ratings} rating{d.ratings === 1 ? "" : "s"}
      </p>
      <p className="text-subtle">Driver of the day: {dotdNames(d)}</p>
    </TooltipBox>
  );
}
