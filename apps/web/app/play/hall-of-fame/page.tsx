import type { Metadata } from "next";
import Link from "next/link";

import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { HallOfFameEntry } from "@/lib/api/types";
import { formatLapTime } from "@/lib/format";

export const metadata: Metadata = {
  title: "Hall of fame",
  description: "The fastest lap of every race-week time trial.",
};
export const revalidate = 600;

export default async function HallOfFamePage() {
  const fame = await serverGetOrNull<{ entries: HallOfFameEntry[] }>(paths.hallOfFame());
  const entries = fame?.entries ?? [];
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link href="/play" className="text-sm text-muted hover:text-fg">
          ← All circuits
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Hall of fame</h1>
        <p className="max-w-2xl text-muted">
          In the week before each race, that circuit gets its own time-trial board. When the race ends the board freezes,
          and the fastest lap is listed here.
        </p>
      </div>
      {entries.length === 0 ? (
        <div className="flex min-h-48 flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border p-6 text-center">
          <p className="font-medium">No race weeks yet</p>
          <p className="max-w-md text-sm text-muted">
            The first race-week board opens seven days before the first race of the next season.
          </p>
        </div>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Race-week winners, newest first</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-subtle">
              <th scope="col" className="py-1.5 pr-3 font-normal">
                Race
              </th>
              <th scope="col" className="py-1.5 pr-3 font-normal">
                Winner
              </th>
              <th scope="col" className="py-1.5 text-right font-normal">
                Lap
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.event_id} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-3">
                  <Link href={`/play/${e.circuit_id}`} className="hover:underline">
                    {e.season} {e.name.replace(" Grand Prix", " GP")}
                  </Link>
                </td>
                <td className="py-1.5 pr-3 font-medium">{e.nickname}</td>
                <td className="py-1.5 text-right tabular-nums">{formatLapTime(e.lap_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
