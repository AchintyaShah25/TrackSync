"use client";

import Link from "next/link";
import type { GameTrack, TimeTrialBoards as Boards } from "@/lib/api/types";
import type { LapResult } from "@/lib/game/lap";
import { formatLapTime } from "@/lib/format";
import { usePreferences } from "@/lib/queries/me";

import { GameCanvas } from "./GameCanvas";
import { LapSaver, useLapSaving } from "./LapSaver";
import { TimeTrialBoards } from "./TimeTrialBoards";

/** The game page body: the game, how to play, and what you're racing against. */
export function GameView({ track, boards }: { track: GameTrack; boards: Boards | null }) {
  const { prefs } = usePreferences();
  const saving = useLapSaving(track.id);
  // Only valid laps with every gate are offered for saving.
  const onLap = (r: LapResult) => {
    if (r.valid && r.gates.length === track.gates.length) {
      saving.submit({ circuit_id: track.id, lap_ms: r.ms, gates: r.gates, physics_version: track.physics.version });
    }
  };
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link href="/play" className="text-sm text-muted hover:text-fg">
          ← All circuits
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{track.name}</h1>
        <p className="text-sm text-muted">
          {(track.length_m / 1000).toFixed(3)} km · ghost: {track.ghost.driver.full_name}&apos;s {track.ghost.season}{" "}
          {track.ghost.event_name.replace(" Grand Prix", " GP")} pole, {formatLapTime(track.ghost.lap_time_ms)}
        </p>
      </div>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-3">
          <GameCanvas track={track} units={prefs.units} onLap={onLap} />
          <LapSaver circuitId={track.id} saving={saving} />
        </div>
        <TimeTrialBoards circuitId={track.id} initial={boards} />
      </div>
      <section aria-labelledby="how-to-play" className="flex flex-col gap-2 text-sm text-muted">
        <h2 id="how-to-play" className="text-base font-medium text-fg">
          How to play
        </h2>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          <li>
            Keyboard: arrow keys or WASD to accelerate, brake and steer. P or Esc pauses, R restarts the lap. Click the
            game first so the keys reach it.
          </li>
          <li>Touch: the car accelerates by itself; hold the arrows to steer and Brake to slow down.</li>
          <li>
            Each lap starts at the line after a flying start. Take a corner too fast and the car slides wide; the grass is
            slow, and more than 5 seconds off track in a lap makes it invalid.
          </li>
          <li>
            The translucent car is the real pole lap, placed by its recorded speed. &quot;vs pole&quot; compares you at the
            last of 20 timing points.
          </li>
        </ul>
      </section>
    </div>
  );
}
