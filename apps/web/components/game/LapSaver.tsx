"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/lib/api/client";
import type { LapIn, LapSaved } from "@/lib/api/types";
import { formatLapTime } from "@/lib/format";
import { clearPending, keepPending, readPending } from "@/lib/game/pending";
import { useSaveLap } from "@/lib/queries/game";
import { usePlayer } from "@/lib/queries/predictions";

import { NicknameForm } from "../predict/NicknameForm";
import { Button } from "../ui/Button";

/**
 * Saving laps (decision 0054): signed-in players with a nickname save each valid lap as it
 * finishes; anyone else keeps their best lap in this tab to save after signing in.
 */
export function useLapSaving(circuitId: string) {
  const { ready, user } = useAuth();
  const player = usePlayer();
  const save = useSaveLap(circuitId);
  const [result, setResult] = useState<LapSaved | null>(null);
  const [version, setVersion] = useState(0); // bumps when the kept lap changes
  const canSave = !!user && !!player.data?.nickname;
  const pending = useMemo(
    () => (ready && typeof window !== "undefined" ? readPending(circuitId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ready, circuitId, user?.id, version],
  );

  const send = (lap: LapIn) =>
    save.mutate(lap, {
      onSuccess: (r) => {
        setResult(r);
        clearPending(circuitId);
        setVersion((v) => v + 1);
      },
    });

  /** Called by the game for each valid lap. */
  const submit = (lap: LapIn) => {
    if (canSave) send(lap);
    else {
      keepPending(lap);
      setVersion((v) => v + 1);
    }
  };

  return { submit, savePending: () => pending && send(pending), pending, result, save };
}

export function LapSaver({ circuitId, saving }: { circuitId: string; saving: ReturnType<typeof useLapSaving> }) {
  const { configured, ready, user } = useAuth();
  const player = usePlayer();
  const { pending, result, save } = saving;
  if (!configured || !ready) return null;
  const error = save.error instanceof ApiError ? save.error.message : save.error ? "Could not save the lap; try again." : null;
  const login = `/login?next=/play/${circuitId}`;

  if (!user) {
    return pending ? (
      <p className="text-sm text-muted">
        Your best this session: <span className="font-medium text-fg tabular-nums">{formatLapTime(pending.lap_ms)}</span>.{" "}
        <Link href={login} className="font-medium text-accent hover:underline">
          Sign in to save it
        </Link>{" "}
        to the leaderboard.
      </p>
    ) : (
      <p className="text-sm text-muted">
        <Link href={login} className="font-medium text-accent hover:underline">
          Sign in
        </Link>{" "}
        to put your valid laps on the leaderboard.
      </p>
    );
  }
  if (player.isPending) return null;
  if (!player.data?.nickname) {
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted">Choose a nickname to save your laps to the leaderboard.</p>
        <NicknameForm current={null} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 text-sm" aria-live="polite">
      {pending && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-muted">Your {formatLapTime(pending.lap_ms)} from before you signed in isn&apos;t saved yet.</span>
          <Button size="sm" variant="primary" disabled={save.isPending} onClick={saving.savePending}>
            Save it
          </Button>
        </div>
      )}
      {save.isPending && <p className="text-muted">Saving your lap…</p>}
      {error && <p className="text-danger">{error}</p>}
      {result && !save.isPending && (
        <p className="text-muted">
          {result.improved ? "New personal best: " : "Saved. Your best is "}
          <span className="font-medium text-fg tabular-nums">{formatLapTime(result.best_ms)}</span>
          {result.improved ? `, rank ${result.rank} of all time.` : ` (rank ${result.rank}).`}
          {result.race_week && result.week_best_ms != null
            ? ` Race week: ${formatLapTime(result.week_best_ms)}, rank ${result.week_rank}.`
            : ""}
        </p>
      )}
    </div>
  );
}
