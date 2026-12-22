import type { Metadata } from "next";
import Link from "next/link";

import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { GameCircuit } from "@/lib/api/types";
import { trackFrame } from "@/lib/charts/trackFrame";
import { formatLapTime } from "@/lib/format";

export const metadata: Metadata = {
  title: "Play",
  description: "Drive real Formula 1 circuits in your browser and race the real pole lap.",
};
export const revalidate = 86400;

export default async function PlayPage() {
  const circuits = (await serverGetOrNull<GameCircuit[]>(paths.gameCircuits())) ?? [];
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Drive a circuit</h1>
        <p className="max-w-2xl text-muted">
          A top-down time trial on the real track shapes, scaled to their true length. A ghost car drives the real pole
          lap beside you. Keyboard or touch; nothing to install. Signed-in players set times on each circuit&apos;s
          leaderboard, and the week before a race that circuit gets its own board.{" "}
          <Link href="/play/hall-of-fame" className="text-accent underline underline-offset-2">
            Hall of fame
          </Link>
        </p>
      </div>
      {circuits.length === 0 ? (
        <p className="text-sm text-muted">The circuits aren&apos;t available right now. Try again in a minute.</p>
      ) : (
        <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {circuits.map((c) => (
            <li key={c.id} className="bg-surface">
              <Link href={`/play/${c.id}`} className="flex h-full items-center gap-4 p-4 hover:bg-surface-muted">
                <MiniOutline points={c.outline} />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-medium">{c.name}</span>
                    {c.race_week?.open && (
                      <span className="shrink-0 rounded-md border border-border-strong px-1.5 text-xs font-medium">
                        Race week
                      </span>
                    )}
                  </span>
                  <span className="text-xs text-muted">
                    {[c.locality, c.country].filter(Boolean).join(", ")} · {(c.length_m / 1000).toFixed(2)} km
                  </span>
                  <span className="text-xs text-subtle">
                    Pole {formatLapTime(c.pole.lap_time_ms)} · {c.pole.driver.code} {c.pole.season}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MiniOutline({ points }: { points: [number, number][] }) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const f = trackFrame(xs, ys, 0.06);
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${x},${f.fy(y)}`).join("") + "Z";
  return (
    <svg viewBox={f.viewBox} className="h-14 w-14 shrink-0" aria-hidden>
      <path d={d} fill="none" stroke="var(--color-text-muted)" strokeWidth={f.w * 0.04} strokeLinejoin="round" />
    </svg>
  );
}
