"use client";

import { useState } from "react";

import type { BoardRow, TimeTrialBoards as Boards } from "@/lib/api/types";
import { formatLapTime } from "@/lib/format";
import { useBoards } from "@/lib/queries/game";
import { usePlayer } from "@/lib/queries/predictions";

import { Segmented } from "../ui/Segmented";
import { Skeleton } from "../ui/Skeleton";
import { EmptyState, ErrorState } from "../ui/States";

const closes = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** All-time and race-week time-trial boards for one circuit (decision 0054). */
export function TimeTrialBoards({ circuitId, initial }: { circuitId: string; initial: Boards | null }) {
  const boards = useBoards(circuitId, initial);
  const player = usePlayer();
  const [view, setView] = useState<"all" | "week">("all");
  if (boards.isPending) return <Skeleton className="h-64" label="Loading leaderboards" />;
  if (boards.isError) return <ErrorState error={boards.error} onRetry={() => boards.refetch()} />;
  const { race_week: week, race_week_board: weekBoard, all_time: allTime } = boards.data;
  const showing = view === "week" && week && weekBoard ? weekBoard.rows : allTime.rows;
  const me = player.data?.nickname?.toLowerCase() ?? null;

  return (
    <section aria-labelledby="boards-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="boards-heading" className="text-base font-medium">
          Leaderboard
        </h2>
        {week && (
          <Segmented
            label="Leaderboard"
            value={view}
            options={[
              { value: "all", label: "All time" },
              { value: "week", label: week.open ? "Race week" : "Last race week" },
            ]}
            onChange={setView}
          />
        )}
      </div>
      {view === "week" && week && (
        <p className="text-xs text-subtle">
          {week.season} {week.name}:{" "}
          {week.open ? `open until ${closes.format(new Date(week.closes_utc))}` : "closed; this board is frozen"}.
        </p>
      )}
      {showing.length === 0 ? (
        <EmptyState title="No times yet">Set a valid lap while signed in to put the first name on this board.</EmptyState>
      ) : (
        <BoardTable rows={showing} me={me} />
      )}
    </section>
  );
}

function BoardTable({ rows, me }: { rows: BoardRow[]; me: string | null }) {
  const leader = rows[0]?.lap_ms ?? 0;
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Fastest laps</caption>
      <thead>
        <tr className="border-b border-border text-left text-xs text-subtle">
          <th scope="col" className="py-1.5 pr-3 font-normal">
            Rank
          </th>
          <th scope="col" className="py-1.5 pr-3 font-normal">
            Player
          </th>
          <th scope="col" className="py-1.5 pr-3 text-right font-normal">
            Lap
          </th>
          <th scope="col" className="py-1.5 text-right font-normal">
            Gap
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const mine = me !== null && r.nickname.toLowerCase() === me;
          return (
            <tr
              key={r.nickname}
              className={mine ? "border-b border-border bg-accent-soft last:border-0" : "border-b border-border last:border-0"}
              aria-current={mine ? "true" : undefined}
            >
              <td className="py-1.5 pr-3 tabular-nums text-muted">{r.rank}</td>
              <td className="py-1.5 pr-3 font-medium">
                {r.nickname}
                {mine && <span className="ml-2 text-xs font-normal text-subtle">you</span>}
              </td>
              <td className="py-1.5 pr-3 text-right tabular-nums">{formatLapTime(r.lap_ms)}</td>
              <td className="py-1.5 text-right tabular-nums text-muted">
                {r.lap_ms === leader ? "–" : `+${((r.lap_ms - leader) / 1000).toFixed(3)}`}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
