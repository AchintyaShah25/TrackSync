"use client";

import { useMemo } from "react";

import { SaveButton } from "@/components/auth/SaveButton";
import { LapTimeChart } from "@/components/charts/LapTimeChart";
import { PaceChart } from "@/components/charts/PaceChart";
import { PositionChart } from "@/components/charts/PositionChart";
import type { EventDetail, LapChartResponse } from "@/lib/api/types";
import { defaultLapDrivers, MIN_PACE_LAPS, OUTLIER_FACTOR, paceRows } from "@/lib/charts/laps";
import { PITS_FIRST_SEASON } from "@/lib/raceViews";
import { useLapChart } from "@/lib/queries/race";
import { parseChoice, parseDriverCodes } from "@/lib/urlState";
import { useUrlState } from "@/lib/useUrlState";

import { Segmented } from "../ui/Segmented";
import { Skeleton } from "../ui/Skeleton";
import { EmptyState, ErrorState } from "../ui/States";
import { DriverPicker } from "./DriverPicker";

const MAX_DRIVERS = 3;
const LAP_FILTERS = ["clean", "all"] as const;

export function LapsView({
  event,
  defaults,
  initial,
}: {
  event: EventDetail;
  defaults: { codes: string[] };
  initial: LapChartResponse | null;
}) {
  const { params, update } = useUrlState();
  const query = useLapChart(event.id, "R", initial ?? undefined);
  const filter = parseChoice(params.get("laps") ?? undefined, LAP_FILTERS, "clean");
  const urlCodes = parseDriverCodes(params.get("drivers") ?? undefined, MAX_DRIVERS);
  const data = query.data;
  const fallback = defaults.codes.length ? defaults.codes : data ? defaultLapDrivers(data) : [];
  const codes = urlCodes.length ? urlCodes : fallback;
  const chosen = data ? codes.map((c) => data.drivers.find((d) => d.code === c)).filter((d) => d != null) : [];
  const noPits = event.season < PITS_FIRST_SEASON;
  const hasPace = useMemo(() => (data ? paceRows(data).rows.length > 0 : false), [data]);

  return (
    <div className="flex flex-col gap-6">
      <DriverPicker
        drivers={data?.drivers ?? event.drivers}
        selected={codes}
        max={MAX_DRIVERS}
        onChange={(c) => update({ drivers: c })}
        label="Highlight drivers"
      />
      <div aria-busy={query.isFetching} className="flex flex-col gap-8">
        {query.isPending ? (
          <Skeleton className="h-[460px]" label="Loading lap chart" />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => query.refetch()} />
        ) : query.data.series.length === 0 ? (
          <EmptyState title="No lap data">Lap times for this race aren&apos;t available yet.</EmptyState>
        ) : (
          <>
            <section aria-labelledby="positions-heading" className="flex flex-col gap-2">
              <h2 id="positions-heading" className="text-sm font-medium">
                Positions
              </h2>
              <PositionChart data={query.data} selected={codes} />
              <p className="text-xs text-subtle">
                Lap 0 is the starting grid.{" "}
                {noPits
                  ? `Pit stops aren't recorded before ${PITS_FIRST_SEASON}.`
                  : "Circles mark pit stops of the highlighted drivers."}
              </p>
            </section>
            <section aria-labelledby="laptimes-heading" className="flex flex-col gap-3">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <h2 id="laptimes-heading" className="text-sm font-medium">
                  Lap times
                </h2>
                <Segmented
                  label="Laps shown"
                  value={filter}
                  options={[
                    { value: "clean", label: "Clean laps" },
                    { value: "all", label: "All laps" },
                  ]}
                  onChange={(v) => update({ laps: v === "clean" ? undefined : v })}
                />
              </div>
              {chosen.length === 0 ? (
                <EmptyState title="Pick a driver">Choose up to three drivers to compare their lap times.</EmptyState>
              ) : (
                <LapTimeChart data={query.data} drivers={chosen} all={filter === "all"} />
              )}
              <p className="text-xs text-subtle">
                {filter === "clean"
                  ? `Clean laps leave out ${noPits ? "" : "in- and out-laps and "}laps over ${Math.round(
                      (OUTLIER_FACTOR - 1) * 100,
                    )}% slower than the driver's median (lap 1, safety cars, incidents).`
                  : "Every timed lap, including pit stops and safety car periods."}
              </p>
            </section>
            <section aria-labelledby="pace-heading" className="flex flex-col gap-3">
              <h2 id="pace-heading" className="text-sm font-medium">
                Race pace
              </h2>
              {hasPace ? (
                <PaceChart data={query.data} highlighted={codes} />
              ) : (
                <EmptyState title="Not enough clean laps">
                  No driver has {MIN_PACE_LAPS} or more clean laps in this race.
                </EmptyState>
              )}
              <p className="text-xs text-subtle">
                Fastest median first. The box spans the middle half of each driver&apos;s clean laps, the line runs
                from the 10th to the 90th percentile, and the tick marks the median.
              </p>
            </section>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <SaveButton kind="chart" title={`${event.season} ${event.name}: positions and lap times`} />
      </div>
    </div>
  );
}
