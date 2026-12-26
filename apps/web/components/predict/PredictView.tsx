"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/lib/api/client";
import type { DriverRef, Leaderboard, OpenRace, OpenResponse, OpenVoteResponse, Prediction } from "@/lib/api/types";
import { markMine, MAX_POINTS, pickProblem, POINTS, timeLeft, toPrediction, type PickDraft } from "@/lib/predictions";
import { useLeaderboard, useMyPredictions, useOpenRace, usePlayer, useSavePrediction } from "@/lib/queries/predictions";
import { useOpenVote } from "@/lib/queries/votes";
import { useNow } from "@/lib/useNow";
import { useUrlState } from "@/lib/useUrlState";

import { Button } from "../ui/Button";
import { Card, SectionTitle } from "../ui/Card";
import { Skeleton } from "../ui/Skeleton";
import { EmptyState, ErrorState } from "../ui/States";
import { NicknameForm } from "./NicknameForm";

const fmt = new Intl.DateTimeFormat("en", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export function PredictView({
  initialOpen,
  initialBoard,
  initialOpenVote,
  season: defaultSeason,
  seasons,
}: {
  initialOpen: OpenResponse | null;
  initialBoard: Leaderboard | null;
  initialOpenVote: OpenVoteResponse | null;
  season: number;
  seasons: number[];
}) {
  const { params, update } = useUrlState();
  const asked = Number(params.get("season"));
  const season = seasons.includes(asked) ? asked : defaultSeason;
  const open = useOpenRace(initialOpen);

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Predict the podium</h1>
        <p className="max-w-2xl text-muted">
          Before each race, pick the top three and the driver with the fastest lap. Predictions lock at lights out and
          score as soon as the results are in.
        </p>
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted" aria-label="Scoring">
          <li>
            <span className="font-medium text-fg">{POINTS.exact}</span> per driver in the exact podium spot
          </li>
          <li>
            <span className="font-medium text-fg">{POINTS.podium}</span> per podium driver in the wrong spot
          </li>
          <li>
            <span className="font-medium text-fg">{POINTS.fastest}</span> for the fastest lap
          </li>
          <li>Up to {MAX_POINTS} a race</li>
        </ul>
      </div>

      <OpenVoteNudge initial={initialOpenVote} />

      <section aria-labelledby="next-race" className="flex flex-col gap-3">
        <SectionTitle id="next-race">Next race</SectionTitle>
        {open.isPending ? (
          <Skeleton className="h-48" label="Loading the next race" />
        ) : open.isError ? (
          <ErrorState error={open.error} onRetry={() => open.refetch()} />
        ) : open.data.open ? (
          <OpenRaceCard race={open.data.open} />
        ) : (
          <EmptyState title="No race to predict right now">
            The season is over and next season&apos;s calendar isn&apos;t loaded yet. Predictions open here by themselves
            when it is, usually a few weeks before the first race.
          </EmptyState>
        )}
      </section>

      <MyPredictionsSection season={season} drivers={open.data?.open?.drivers ?? []} />

      <section aria-labelledby="leaderboard" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <SectionTitle id="leaderboard">{season} leaderboard</SectionTitle>
          {seasons.length > 1 && (
            <label className="flex items-center gap-2 text-sm text-muted">
              Season
              <select
                value={season}
                onChange={(e) => update({ season: e.target.value === String(defaultSeason) ? undefined : e.target.value })}
                className="h-9 rounded-md border border-border bg-surface px-2 text-fg"
              >
                {seasons.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <LeaderboardTable season={season} initial={initialBoard} />
      </section>
    </div>
  );
}

/** While a race's fan verdict is open (decision 0055), point to it from here. */
function OpenVoteNudge({ initial }: { initial: OpenVoteResponse | null }) {
  const vote = useOpenVote(initial);
  const race = vote.data?.open;
  if (!race) return null;
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted">
        <span className="font-medium text-fg">Fan verdict is open</span> for the {race.name}: pick your driver of the
        day and rate the race until {fmt.format(new Date(race.closes_at))}.
      </p>
      <Link href={`/races/${race.season}/${race.round}`} className="text-sm font-medium text-accent hover:underline">
        Vote<span className="sr-only"> on the {race.name}</span>
      </Link>
    </Card>
  );
}

function OpenRaceCard({ race }: { race: OpenRace }) {
  const { configured, ready, user } = useAuth();
  const player = usePlayer();
  const now = useNow();
  const left = now ? timeLeft(race.race_start_utc, now) : null;

  let body: React.ReactNode;
  if (!configured || !ready) body = null;
  else if (!user) {
    body = (
      <p className="text-sm text-muted">
        <Link href="/login?next=/predict" className="font-medium text-accent hover:underline">
          Sign in to predict
        </Link>{" "}
        with an email link; no password. The leaderboard below is open to everyone.
      </p>
    );
  } else if (player.isPending) body = <Skeleton className="h-24" label="Loading your profile" />;
  else if (player.isError) body = <ErrorState error={player.error} onRetry={() => player.refetch()} />;
  else if (!player.data.nickname) body = <NicknameForm current={null} />;
  else body = <PickForm race={race} />;

  return (
    <Card className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-xs text-subtle">
          {race.season} · Round {race.round}
        </p>
        <p className="text-lg font-semibold">{race.name}</p>
        <p className="text-sm text-muted">
          {race.circuit_name} · locks {fmt.format(new Date(race.race_start_utc))}
          {left ? ` (in ${left})` : ""}
        </p>
        {race.lineup_note && <p className="text-xs text-subtle">{race.lineup_note}</p>}
      </div>
      {body}
    </Card>
  );
}

const SLOTS: { key: keyof PickDraft; label: string }[] = [
  { key: "p1", label: "P1" },
  { key: "p2", label: "P2" },
  { key: "p3", label: "P3" },
  { key: "fastest_lap", label: "Fastest lap" },
];

function PickForm({ race }: { race: OpenRace }) {
  const mine = useMyPredictions(race.season);
  const saved = mine.data?.predictions.find((p) => p.event_id === race.event_id);
  if (mine.isPending) return <Skeleton className="h-32" label="Loading your prediction" />;
  // Keyed on the saved prediction so the draft starts from it once it arrives.
  return <PickFormInner key={saved?.updated_at ?? "new"} race={race} saved={saved} />;
}

function PickFormInner({ race, saved }: { race: OpenRace; saved: Prediction | undefined }) {
  const [draft, setDraft] = useState<PickDraft>({
    p1: saved?.p1 ?? "",
    p2: saved?.p2 ?? "",
    p3: saved?.p3 ?? "",
    fastest_lap: saved?.fastest_lap ?? "",
  });
  const [tried, setTried] = useState(false);
  const save = useSavePrediction(race.event_id, race.season);
  const problem = pickProblem(draft, race.drivers);
  const byId = useMemo(() => new Map(race.drivers.map((d) => [d.id, d])), [race.drivers]);
  const serverError = save.error instanceof ApiError ? save.error.message : save.error ? "Could not save; try again." : null;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problem) save.mutate(toPrediction(draft));
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {SLOTS.map(({ key, label }) => (
          <DriverSelect
            key={key}
            id={`pick-${key}`}
            label={label}
            value={draft[key]}
            drivers={race.drivers}
            chosen={byId.get(draft[key])}
            onChange={(v) => {
              setDraft((d) => ({ ...d, [key]: v }));
              save.reset();
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : saved ? "Update prediction" : "Save prediction"}
        </Button>
        <p aria-live="polite" className={(tried && problem) || serverError ? "text-sm text-danger" : "text-sm text-muted"}>
          {(tried && problem) ||
            serverError ||
            (save.isSuccess || saved ? "Saved. You can change it until lights out." : "")}
        </p>
      </div>
    </form>
  );
}

function DriverSelect({
  id,
  label,
  value,
  drivers,
  chosen,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  drivers: DriverRef[];
  chosen: DriverRef | undefined;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="inline-block h-6 w-1.5 shrink-0 rounded-sm"
          style={{ background: chosen?.color_hex ?? "var(--color-border)" }}
        />
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-full min-w-0 rounded-md border border-border bg-surface px-2 text-sm"
        >
          <option value="">Choose a driver</option>
          {drivers.map((d) => (
            <option key={d.id} value={d.id}>
              {d.code} · {d.full_name}
              {d.team_name ? ` (${d.team_name})` : ""}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function MyPredictionsSection({ season, drivers }: { season: number; drivers: DriverRef[] }) {
  const { user } = useAuth();
  const mine = useMyPredictions(season);
  if (!user) return null;
  const code = (id: string) => drivers.find((d) => d.id === id)?.code ?? id.slice(0, 3).toUpperCase();
  return (
    <section aria-labelledby="your-predictions" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <SectionTitle id="your-predictions">Your {season} predictions</SectionTitle>
        {mine.data?.nickname && (
          <p className="text-sm text-muted">
            {mine.data.nickname} · {mine.data.points} points
            {mine.data.rank ? ` · ranked ${mine.data.rank}` : ""}
          </p>
        )}
      </div>
      {mine.isPending ? (
        <Skeleton className="h-24" label="Loading your predictions" />
      ) : mine.isError ? (
        <ErrorState error={mine.error} onRetry={() => mine.refetch()} />
      ) : mine.data.predictions.length === 0 ? (
        <p className="text-sm text-muted">No predictions this season yet.</p>
      ) : (
        <table className="w-full text-sm">
          <caption className="sr-only">Your predictions and points</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-subtle">
              <th scope="col" className="py-1.5 pr-3 font-normal">
                Race
              </th>
              <th scope="col" className="py-1.5 pr-3 font-normal">
                Your podium · fastest lap
              </th>
              <th scope="col" className="py-1.5 text-right font-normal">
                Points
              </th>
            </tr>
          </thead>
          <tbody>
            {mine.data.predictions.map((p) => (
              <tr key={p.event_id} className="border-b border-border last:border-0">
                <td className="py-1.5 pr-3">
                  R{p.round} {p.name.replace(" Grand Prix", " GP")}
                </td>
                <td className="py-1.5 pr-3 tabular-nums">
                  {code(p.p1)} {code(p.p2)} {code(p.p3)} · {code(p.fastest_lap)}
                  {p.outcome && (
                    <span className="block text-xs text-subtle">
                      Result: {p.outcome.podium.map(code).join(" ")}
                      {p.outcome.fastest_lap ? ` · ${code(p.outcome.fastest_lap)}` : ""}
                    </span>
                  )}
                </td>
                <td className="py-1.5 text-right tabular-nums">
                  {p.score ? p.score.points : p.locked ? "Pending" : "Open"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function LeaderboardTable({ season, initial }: { season: number; initial: Leaderboard | null }) {
  const board = useLeaderboard(season, initial);
  const player = usePlayer();
  if (board.isPending) return <Skeleton className="h-48" label="Loading the leaderboard" />;
  if (board.isError) return <ErrorState error={board.error} onRetry={() => board.refetch()} />;
  const rows = markMine(board.data.rows, player.data?.nickname ?? null);
  if (!rows.length) {
    return (
      <EmptyState title="No scores yet">
        Scores appear after each race, as soon as the results are loaded.
      </EmptyState>
    );
  }
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{season} prediction leaderboard</caption>
      <thead>
        <tr className="border-b border-border text-left text-xs text-subtle">
          <th scope="col" className="py-1.5 pr-3 font-normal">
            Rank
          </th>
          <th scope="col" className="py-1.5 pr-3 font-normal">
            Player
          </th>
          <th scope="col" className="py-1.5 pr-3 text-right font-normal">
            Races
          </th>
          <th scope="col" className="py-1.5 pr-3 text-right font-normal">
            Exact
          </th>
          <th scope="col" className="py-1.5 text-right font-normal">
            Points
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr
            key={r.nickname}
            className={r.mine ? "border-b border-border bg-accent-soft last:border-0" : "border-b border-border last:border-0"}
            aria-current={r.mine ? "true" : undefined}
          >
            <td className="py-1.5 pr-3 tabular-nums text-muted">{r.rank}</td>
            <td className="py-1.5 pr-3 font-medium">
              {r.nickname}
              {r.mine && <span className="ml-2 text-xs font-normal text-subtle">you</span>}
            </td>
            <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{r.races}</td>
            <td className="py-1.5 pr-3 text-right tabular-nums text-muted">{r.exact}</td>
            <td className="py-1.5 text-right font-medium tabular-nums">{r.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
