"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ReplayMap } from "@/components/charts/ReplayMap";
import type { EventDetail, LapChartResponse, ReplayResponse } from "@/lib/api/types";
import { defaultLapDrivers } from "@/lib/charts/laps";
import { useLapChart, useReplay } from "@/lib/queries/race";
import {
  buildTimeline,
  carStates,
  describeMoment,
  lapAtTime,
  leaderboard,
  periodAt,
  timeAtLap,
  type BoardRow,
} from "@/lib/replay";
import { parseChoice, parseDriverCodes } from "@/lib/urlState";
import { useUrlState } from "@/lib/useUrlState";

import { Button } from "../ui/Button";
import { Segmented } from "../ui/Segmented";
import { Skeleton } from "../ui/Skeleton";
import { EmptyState, ErrorState } from "../ui/States";
import { DriverPicker } from "./DriverPicker";

const SPEEDS = ["10", "30", "60"] as const;
const MAX_DRIVERS = 3;
const BOARD_MS = 250; // the table refreshes 4 times a second; the map every frame
const PERIOD_LABEL = { SC: "Safety car", VSC: "Virtual safety car" } as const;

export function ReplayView({
  event,
  initial,
}: {
  event: EventDetail;
  initial: { lapchart: LapChartResponse | null; replay: ReplayResponse | null };
}) {
  const lapchart = useLapChart(event.id, "R", initial.lapchart ?? undefined);
  const replay = useReplay(event.id, initial.replay ?? undefined);

  if (lapchart.isPending || replay.isPending) return <Skeleton className="h-[520px]" label="Loading replay" />;
  if (lapchart.isError || replay.isError) {
    return (
      <ErrorState
        error={lapchart.error ?? replay.error}
        onRetry={() => {
          void lapchart.refetch();
          void replay.refetch();
        }}
      />
    );
  }
  if (!lapchart.data.series.length) {
    return <EmptyState title="No lap data">Lap times for this race aren&apos;t available yet.</EmptyState>;
  }
  return <Player event={event} lapchart={lapchart.data} replay={replay.data} />;
}

const REDUCED = "(prefers-reduced-motion: reduce)";

function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(REDUCED);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
}

function Player({ event, lapchart, replay }: { event: EventDetail; lapchart: LapChartResponse; replay: ReplayResponse }) {
  const { params, update } = useUrlState();
  const timeline = useMemo(() => buildTimeline(lapchart), [lapchart]);
  const speed = Number(parseChoice(params.get("speed") ?? undefined, SPEEDS, "30"));
  const urlCodes = parseDriverCodes(params.get("drivers") ?? undefined, MAX_DRIVERS);
  const codes = urlCodes.length ? urlCodes : defaultLapDrivers(lapchart, MAX_DRIVERS);
  const reduced = usePrefersReducedMotion();

  // Race time in seconds. ?lap=23 opens at the start of lap 23.
  const [t, setT] = useState(() => {
    const lap = Number(params.get("lap"));
    return Number.isFinite(lap) && lap > 1 ? timeAtLap(timeline, lap - 1) : 0;
  });
  const [playing, setPlaying] = useState(false);
  const [boardT, setBoardT] = useState(t);
  const [announcement, setAnnouncement] = useState("");
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Animation loop: advance race time by real time x speed; stop at the end.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    let lastBoard = last;
    const tick = (now: number) => {
      const next = Math.min(tRef.current + ((now - last) / 1000) * speed, timeline.duration);
      last = now;
      setT(next);
      if (now - lastBoard >= BOARD_MS) {
        setBoardT(next);
        lastBoard = now;
      }
      if (next >= timeline.duration) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, timeline]);

  // Reduced motion: show lap-end snapshots instead of continuous movement.
  const shownT = reduced && playing ? timeAtLap(timeline, Math.floor(lapAtTime(timeline, t))) : t;
  const cars = useMemo(() => carStates(timeline, replay.reference, shownT), [timeline, replay, shownT]);
  const board = useMemo(
    () => leaderboard(timeline, replay.reference, playing ? boardT : shownT),
    [timeline, replay, boardT, shownT, playing],
  );
  const leaderLap = Math.min(board[0]?.lap ?? 1, timeline.totalLaps) || 1;
  const finished = t >= timeline.winnerFinish && timeline.winnerFinish > 0;
  const period = finished ? null : periodAt(replay.periods, leaderLap);

  // When paused or after scrubbing: announce the top three and make the moment shareable.
  const hadLapParam = useRef(params.has("lap"));
  useEffect(() => {
    if (playing) return;
    const id = setTimeout(() => {
      setAnnouncement(describeMoment(board, leaderLap));
      const lap = Math.floor(lapAtTime(timeline, t)) + 1;
      if (lap > 1 || hadLapParam.current) {
        hadLapParam.current = true;
        update({ lap: lap > 1 ? String(Math.min(lap, timeline.totalLaps)) : undefined });
      }
    }, 400);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, t]);

  const lapValue = lapAtTime(timeline, t);
  const atEnd = t >= timeline.duration;

  return (
    <div className="flex flex-col gap-6">
      <DriverPicker
        drivers={lapchart.drivers}
        selected={codes}
        max={MAX_DRIVERS}
        onChange={(c) => update({ drivers: c })}
        label="Label drivers"
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex flex-col gap-4">
          <ReplayMap
            line={replay.reference}
            cars={cars}
            drivers={lapchart.drivers}
            highlighted={codes}
            label={`Race replay map of the ${event.season} ${event.name}. Cars are placed from their lap times; the order is in the table.`}
          />
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                className="min-w-24"
                onClick={() => {
                  if (atEnd) {
                    setT(0);
                    setBoardT(0);
                  }
                  setPlaying((p) => !p);
                }}
              >
                {playing ? "Pause" : atEnd ? "Replay again" : "Play"}
              </Button>
              <Segmented
                label="Playback speed"
                value={String(speed) as (typeof SPEEDS)[number]}
                options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))}
                onChange={(v) => update({ speed: v === "30" ? undefined : v })}
              />
              <p className="text-sm tabular-nums" data-testid="replay-lap">
                {finished ? "Chequered flag" : `Lap ${leaderLap} / ${timeline.totalLaps}`}
              </p>
              {period && (
                <span className="rounded-md border border-border-strong px-2 py-0.5 text-xs font-medium">
                  {PERIOD_LABEL[period]}
                </span>
              )}
            </div>
            <label className="flex flex-col gap-1 text-xs text-subtle">
              <span>Race position (laps of the winner)</span>
              <input
                type="range"
                min={0}
                max={timeline.totalLaps}
                step={0.1}
                value={Math.min(lapValue, timeline.totalLaps)}
                onChange={(e) => {
                  const next = timeAtLap(timeline, Number(e.target.value));
                  setT(next);
                  setBoardT(next);
                }}
                className="h-10 w-full accent-accent"
                aria-valuetext={finished ? "Chequered flag" : `Lap ${leaderLap} of ${timeline.totalLaps}`}
              />
            </label>
          </div>
          <p className="text-xs text-subtle">
            Cars are placed from each driver&apos;s lap times along {replay.reference.driver.full_name}&apos;s fastest lap
            (lap {replay.reference.lap}), so they slow for corners. A ring marks the second driver of a team. Gaps are
            measured at the line, and the order changes there too, as on a timing screen.
          </p>
          <p className="sr-only" aria-live="polite">
            {announcement}
          </p>
        </div>
        <Board rows={board} />
      </div>
    </div>
  );
}

function Board({ rows }: { rows: BoardRow[] }) {
  return (
    <table className="w-full self-start text-sm">
      <caption className="sr-only">Running order</caption>
      <thead>
        <tr className="border-b border-border text-left text-xs text-subtle">
          <th scope="col" className="py-1.5 pr-2 font-normal">
            Pos
          </th>
          <th scope="col" className="py-1.5 pr-2 font-normal">
            Driver
          </th>
          <th scope="col" className="py-1.5 text-right font-normal">
            Gap
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.driver.id} className="border-b border-border last:border-0">
            <td className="py-1 pr-2 tabular-nums text-muted">{r.status === "out" ? "–" : r.position}</td>
            <td className="py-1 pr-2">
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="inline-block h-3 w-1 rounded-sm"
                  style={{ background: r.driver.color_hex ?? "var(--chart-fallback-series)" }}
                />
                <span className="font-medium">{r.driver.code}</span>
                {r.status === "pit" && <span className="text-xs text-subtle">Pit</span>}
              </span>
            </td>
            <td className="py-1 text-right tabular-nums text-muted">{r.gap}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
