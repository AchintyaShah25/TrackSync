"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ApiError } from "@/lib/api/client";
import type { DriverRef, MyVote, Verdict, VoteSplit } from "@/lib/api/types";
import { timeLeft } from "@/lib/predictions";
import { useMyVote, useSaveVote, useVerdict } from "@/lib/queries/votes";
import { useNow } from "@/lib/useNow";
import {
  cardState,
  fansText,
  RATING_MAX,
  shouldFetchLive,
  STAR_LABELS,
  voteProblem,
  winnerText,
  type VoteDraft,
} from "@/lib/votes";

import { DotdChart, RatingChart } from "../charts/VerdictCharts";
import { Button } from "../ui/Button";
import { Card, SectionTitle } from "../ui/Card";
import { cn } from "../ui/cn";
import { Skeleton } from "../ui/Skeleton";
import { ErrorState } from "../ui/States";

const fmt = new Intl.DateTimeFormat("en", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

/**
 * Driver of the day vote and race rating (decision 0055), open from 2 h to 72 h after lights
 * out. The page is static, so the browser asks the API only around a race's window; a closed
 * result arrives from the server render (`initial`), and older races render nothing.
 */
export function FanVerdict({
  eventId,
  raceStart,
  initial,
}: {
  eventId: number;
  raceStart: string | null;
  initial: Verdict | null;
}) {
  const now = useNow();
  const live = now !== null && initial?.status !== "closed" && shouldFetchLive(raceStart, now);
  const verdict = useVerdict(eventId, live, initial);
  const open = verdict.data?.status === "open";
  const mine = useMyVote(eventId, live && open);

  let body: React.ReactNode;
  if (verdict.isPending) {
    if (!live) return null;
    body = <Skeleton className="h-40" label="Loading the fan verdict" />;
  } else if (verdict.isError) {
    body = <ErrorState error={verdict.error} onRetry={() => verdict.refetch()} />;
  } else {
    const v = verdict.data;
    const state = cardState(v, mine.data);
    if (state === "hidden") return null;
    if (state === "upcoming") body = <UpcomingCard verdict={v} />;
    else if (state === "closed" && v.split) body = <ClosedCard verdict={v} split={v.split} />;
    else body = <OpenCard verdict={v} mine={mine.data} minePending={mine.isPending && mine.fetchStatus !== "idle"} />;
  }

  return (
    <section aria-labelledby="fan-verdict" className="flex flex-col gap-3">
      <SectionTitle id="fan-verdict">Fan verdict</SectionTitle>
      {body}
    </section>
  );
}

function UpcomingCard({ verdict }: { verdict: Verdict }) {
  return (
    <Card className="text-sm text-muted">
      Driver of the day and the race rating open{" "}
      {verdict.opens_at ? <span className="text-fg">{fmt.format(new Date(verdict.opens_at))}</span> : "after the race"}, two
      hours after lights out, and stay open for three days.
    </Card>
  );
}

function OpenCard({ verdict, mine, minePending }: { verdict: Verdict; mine: MyVote | undefined; minePending: boolean }) {
  const { configured, ready, user } = useAuth();
  const pathname = usePathname();
  const now = useNow();
  const [editing, setEditing] = useState(false);
  const closes = verdict.closes_at ? new Date(verdict.closes_at) : null;
  const left = closes && now ? timeLeft(closes.toISOString(), now) : null;
  const voters = mine?.split?.voters ?? verdict.voters;

  let body: React.ReactNode;
  if (!configured || !ready) body = null;
  else if (!user) {
    body = (
      <p className="text-sm text-muted">
        <Link href={`/login?next=${encodeURIComponent(pathname)}`} className="font-medium text-accent hover:underline">
          Sign in to vote
        </Link>{" "}
        with an email link; no password. The result is shown to everyone when voting closes.
      </p>
    );
  } else if (minePending) body = <Skeleton className="h-32" label="Loading your vote" />;
  else if (mine?.split && !editing) {
    body = (
      <div className="flex flex-col gap-5">
        <VerdictResults split={mine.split} final={false} />
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
          <span>
            Your vote: <YourVote mine={mine} candidates={verdict.candidates} />
          </span>
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            Change vote
          </Button>
        </div>
      </div>
    );
  } else {
    body = (
      <SaveVoteForm
        eventId={verdict.event_id}
        candidates={verdict.candidates}
        saved={mine}
        onSaved={() => setEditing(false)}
        onCancel={mine?.split ? () => setEditing(false) : undefined}
      />
    );
  }

  return (
    <Card className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        Pick your driver of the day and rate the race.{" "}
        {closes && (
          <>
            Voting closes {fmt.format(closes)}
            {left ? ` (in ${left})` : ""}.{" "}
          </>
        )}
        <span className="text-fg">{fansText(voters)}</span>.
      </p>
      {body}
    </Card>
  );
}

function YourVote({ mine, candidates }: { mine: MyVote; candidates: DriverRef[] }) {
  const driver = candidates.find((d) => d.id === mine.dotd);
  const parts = [
    mine.dotd ? (driver?.full_name ?? mine.dotd) : null,
    mine.rating ? `${mine.rating}/${RATING_MAX} (${STAR_LABELS[mine.rating - 1]})` : null,
  ].filter(Boolean);
  return <span className="text-fg">{parts.join(" · ")}</span>;
}

function ClosedCard({ verdict, split }: { verdict: Verdict; split: VoteSplit }) {
  return (
    <Card className="flex flex-col gap-5">
      <p className="text-sm text-muted">
        Voting closed{verdict.closes_at ? ` ${fmt.format(new Date(verdict.closes_at))}` : ""}.{" "}
        <span className="text-fg">{split.voters === 1 ? "1 fan voted" : `${split.voters} fans voted`}</span>.
      </p>
      <VerdictResults split={split} final />
    </Card>
  );
}

export function VerdictResults({ split, final }: { split: VoteSplit; final: boolean }) {
  const winner = winnerText(split.dotd);
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-medium">Driver of the day{final ? "" : " so far"}</h3>
        {winner ? (
          <>
            <p className="text-sm text-muted">{winner}</p>
            <DotdChart dotd={split.dotd} />
          </>
        ) : (
          <p className="text-sm text-muted">No driver of the day votes.</p>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <h3 className="text-sm font-medium">Race rating{final ? "" : " so far"}</h3>
        <RatingChart rating={split.rating} />
      </div>
    </div>
  );
}

function SaveVoteForm({
  eventId,
  candidates,
  saved,
  onSaved,
  onCancel,
}: {
  eventId: number;
  candidates: DriverRef[];
  saved: MyVote | undefined;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const save = useSaveVote(eventId);
  const serverError = save.error instanceof ApiError ? save.error.message : save.error ? "Could not save; try again." : null;
  return (
    <VoteForm
      candidates={candidates}
      initial={{ dotd: saved?.dotd ?? null, rating: saved?.rating ?? null }}
      pending={save.isPending}
      serverError={serverError}
      submitLabel={saved?.split ? "Update vote" : "Vote"}
      onCancel={onCancel}
      onChange={() => save.reset()}
      onSubmit={(draft) => save.mutate(draft, { onSuccess: onSaved })}
    />
  );
}

/** The ballot: one driver (radio chips) and one to five stars (radio group). */
export function VoteForm({
  candidates,
  initial,
  pending,
  serverError,
  submitLabel,
  onSubmit,
  onChange,
  onCancel,
}: {
  candidates: DriverRef[];
  initial: VoteDraft;
  pending: boolean;
  serverError: string | null;
  submitLabel: string;
  onSubmit: (draft: VoteDraft) => void;
  onChange?: () => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<VoteDraft>(initial);
  const [tried, setTried] = useState(false);
  const problem = voteProblem(draft);
  const set = (patch: Partial<VoteDraft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    onChange?.();
  };

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        setTried(true);
        if (!problem) onSubmit(draft);
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Driver of the day</legend>
        <div className="flex flex-wrap gap-1.5">
          {candidates.map((d) => {
            const on = draft.dotd === d.id;
            return (
              <label
                key={d.id}
                className={cn(
                  "inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-md border px-3 text-sm sm:h-9",
                  "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent",
                  on ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg",
                )}
              >
                <input
                  type="radio"
                  name="dotd"
                  value={d.id}
                  checked={on}
                  onChange={() => set({ dotd: d.id })}
                  className="sr-only"
                />
                <span aria-hidden className="inline-block h-3 w-1 rounded-sm" style={{ background: d.color_hex ?? "var(--chart-fallback-series)" }} />
                <span>{d.code}</span>
                <span className="sr-only">
                  {d.full_name}
                  {d.team_name ? `, ${d.team_name}` : ""}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Rate the race</legend>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex">
            {STAR_LABELS.map((label, i) => {
              const value = i + 1;
              const lit = draft.rating !== null && value <= draft.rating;
              return (
                <label
                  key={value}
                  title={label}
                  className={cn(
                    "flex h-11 w-11 cursor-pointer items-center justify-center rounded-md text-2xl",
                    "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent",
                    lit ? "text-accent" : "text-subtle hover:text-muted",
                  )}
                >
                  <input
                    type="radio"
                    name="rating"
                    value={value}
                    checked={draft.rating === value}
                    onChange={() => set({ rating: value })}
                    className="sr-only"
                  />
                  <span aria-hidden>{lit ? "★" : "☆"}</span>
                  <span className="sr-only">
                    {value} of {RATING_MAX}: {label}
                  </span>
                </label>
              );
            })}
          </div>
          <span className="text-sm text-muted" aria-hidden>
            {draft.rating ? STAR_LABELS[draft.rating - 1] : "Not rated"}
          </span>
          {draft.rating !== null && (
            <Button type="button" size="sm" variant="ghost" onClick={() => set({ rating: null })}>
              Clear rating
            </Button>
          )}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <p aria-live="polite" className={(tried && problem) || serverError ? "text-sm text-danger" : "text-sm text-muted"}>
          {(tried && problem) || serverError || "You can change your vote until voting closes."}
        </p>
      </div>
    </form>
  );
}
