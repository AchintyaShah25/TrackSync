"use client";

import { useMemo } from "react";

import { HeadToHeadChart } from "@/components/charts/HeadToHeadChart";
import type { TeammatesResponse } from "@/lib/api/types";
import {
  describeH2H,
  formatValue,
  H2H_METRICS,
  h2hRows,
  MIN_SHARED_ROUNDS,
  type H2HMetric,
} from "@/lib/charts/headToHead";
import { parseChoice } from "@/lib/urlState";
import { useUrlState } from "@/lib/useUrlState";

import { Segmented } from "../ui/Segmented";
import { EmptyState } from "../ui/States";

const LABELS: Record<H2HMetric, string> = { qualifying: "Qualifying", races: "Races", points: "Points" };

/** Season teammate battles: who out-qualified, out-raced and out-scored whom (decision 0051). */
export function TeammateBattles({ data }: { data: TeammatesResponse }) {
  const { params, update } = useUrlState();
  const metric = parseChoice(params.get("h2h") ?? undefined, H2H_METRICS, "qualifying");
  const { rows, small } = useMemo(() => h2hRows(data, metric), [data, metric]);
  const summary = describeH2H(rows, metric, data.season);
  const all = [...rows, ...small];

  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label="Compare teammates by"
        value={metric}
        options={H2H_METRICS.map((m) => ({ value: m, label: LABELS[m] }))}
        onChange={(v) => update({ h2h: v === "qualifying" ? undefined : v })}
      />
      {rows.length === 0 ? (
        <EmptyState title="No teammate battles yet">
          No teammates have raced together in {MIN_SHARED_ROUNDS} or more rounds this season.
        </EmptyState>
      ) : (
        <figure aria-label={summary} className="flex flex-col gap-2">
          <figcaption className="sr-only">{summary}</figcaption>
          <HeadToHeadChart rows={rows} metric={metric} />
        </figure>
      )}
      <p className="text-xs text-subtle">
        {metric === "qualifying"
          ? "Qualifying sessions each driver finished ahead of their teammate."
          : metric === "races"
            ? "Races each driver finished ahead; a classified finish beats a retirement."
            : "Race and sprint points scored while they were teammates."}{" "}
        Only rounds both drove for the team count. The dashed line is an even split.
      </p>
      {small.length > 0 && (
        <p className="text-xs text-subtle">
          Fewer than {MIN_SHARED_ROUNDS} rounds together:{" "}
          {small
            .map(
              (r) =>
                `${r.a.code} ${formatValue(r.va, metric)}–${formatValue(r.vb, metric)} ${r.b.code} (${r.teamName}, ${
                  r.sharedRounds
                } round${r.sharedRounds === 1 ? "" : "s"})`,
            )
            .join("; ")}
          .
        </p>
      )}
      {/* sr-only on the wrapper: a table won't shrink to 1 px, so on the table itself it made
          season pages scroll sideways on phones (found 2026-12-21). */}
      <div className="sr-only">
        <table>
          <caption>Teammate head-to-head, {data.season}</caption>
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Drivers</th>
              <th scope="col">Rounds together</th>
              <th scope="col">Qualifying</th>
              <th scope="col">Races</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {all.map((r) => (
              <tr key={r.key}>
                <td>{r.teamName}</td>
                <td>
                  {r.a.full_name} v {r.b.full_name}
                </td>
                <td>{r.sharedRounds}</td>
                <td>
                  {r.pair.qualifying.a}–{r.pair.qualifying.b}
                </td>
                <td>
                  {r.pair.races.a}–{r.pair.races.b}
                </td>
                <td>
                  {formatValue(r.pair.points.a, "points")}–{formatValue(r.pair.points.b, "points")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
