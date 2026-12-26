"use client";

import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";

import type { DotdShare, RatingSummary } from "@/lib/api/types";
import { formatAverage, formatShare, RATING_MAX, STAR_LABELS } from "@/lib/votes";

const ROW_HEIGHT = 28;
const TOP = 5;

type TickProps = { x?: number | string; y?: number | string; payload?: { value?: unknown } };
type LabelProps = { x?: number | string; y?: number | string; width?: number | string; height?: number | string; value?: unknown };

function EndLabel({ x = 0, y = 0, width = 0, height = 0, value }: LabelProps) {
  return (
    <text x={Number(x) + Number(width) + 6} y={Number(y) + Number(height) / 2} dy="0.32em" fontSize={11} fill="var(--chart-text)">
      {String(value ?? "")}
    </text>
  );
}

/** Driver of the day: the top five by share, in team colours (a data series). */
export function DotdChart({ dotd }: { dotd: DotdShare[] }) {
  const top = dotd.slice(0, TOP).map((s) => ({
    code: s.driver.code,
    share: Math.round(s.share * 1000) / 10,
    label: formatShare(s.share),
    color: s.driver.color_hex ?? "var(--chart-fallback-series)",
  }));
  const summary = `Driver of the day votes: ${dotd
    .slice(0, TOP)
    .map((s) => `${s.driver.full_name} ${formatShare(s.share)}`)
    .join(", ")}.`;
  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <div style={{ height: top.length * ROW_HEIGHT + 8 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={top} layout="vertical" barCategoryGap={6} margin={{ top: 0, right: 44, bottom: 0, left: 0 }}>
            <XAxis type="number" domain={[0, 100]} hide />
            <YAxis
              type="category"
              dataKey="code"
              width={40}
              tick={({ x = 0, y = 0, payload }: TickProps) => (
                <text x={Number(x) - 6} y={Number(y)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--chart-text)">
                  {String(payload?.value ?? "")}
                </text>
              )}
              tickLine={false}
              axisLine={false}
              interval={0}
            />
            <Bar dataKey="share" isAnimationActive={false} radius={2}>
              {top.map((d) => (
                <Cell key={d.code} fill={d.color} />
              ))}
              <LabelList dataKey="label" content={EndLabel} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/** The race rating: the average and how many fans gave each star count. */
export function RatingChart({ rating }: { rating: RatingSummary }) {
  const data = rating.histogram
    .map((n, i) => ({ stars: `${i + 1}★`, n, label: STAR_LABELS[i] }))
    .reverse(); // five stars on top
  const avg = rating.average === null ? null : formatAverage(rating.average);
  const summary =
    avg === null
      ? "No ratings yet."
      : `Race rating ${avg} out of ${RATING_MAX} from ${rating.votes} fan${rating.votes === 1 ? "" : "s"}: ${rating.histogram
          .map((n, i) => `${n} gave ${i + 1}`)
          .join(", ")}.`;
  return (
    <figure aria-label={summary} className="flex flex-col gap-2">
      <p className="flex items-baseline gap-1.5">
        <span className="text-3xl font-semibold tabular-nums">{avg ?? "–"}</span>
        <span className="text-sm text-muted">
          / {RATING_MAX} from {rating.votes} rating{rating.votes === 1 ? "" : "s"}
        </span>
      </p>
      {rating.votes > 0 && (
        <div style={{ height: RATING_MAX * 20 + 4 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" barCategoryGap={4} margin={{ top: 0, right: 28, bottom: 0, left: 0 }}>
              <XAxis type="number" domain={[0, Math.max(...rating.histogram, 1)]} hide />
              <YAxis
                type="category"
                dataKey="stars"
                width={32}
                tick={{ fontSize: 11, fill: "var(--chart-text)" }}
                tickLine={false}
                axisLine={false}
                interval={0}
              />
              <Bar dataKey="n" fill="var(--chart-secondary-series)" isAnimationActive={false} radius={2}>
                <LabelList dataKey="n" content={EndLabel} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </figure>
  );
}
