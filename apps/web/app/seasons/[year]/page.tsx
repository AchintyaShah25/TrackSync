import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { SeasonRatingsChart } from "@/components/charts/SeasonRatingsChart";
import { StandingsTables } from "@/components/race/StandingsTables";
import { TeammateBattles } from "@/components/race/TeammateBattles";
import { Skeleton } from "@/components/ui/Skeleton";
import { SectionTitle } from "@/components/ui/Card";
import { cn } from "@/components/ui/cn";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { EventSummary, SeasonRatings, StandingsResponse, TeammatesResponse } from "@/lib/api/types";
import { FIRST_SEASON, loadSeasons } from "@/lib/seasons";
import { DETAILED_FIRST_SEASON, PITS_FIRST_SEASON } from "@/lib/raceViews";
import { VOTES_FIRST_SEASON } from "@/lib/votes";

export const revalidate = 86400;

// Seasons come from the API (lib/seasons.ts). Only the detailed seasons (2023+) are
// pre-built; 2008-2022 and any season added after the deploy are built on their first
// visit and cached for a day. That keeps the build's API calls flat as old seasons load.
export async function generateStaticParams() {
  return (await loadSeasons()).filter((y) => y >= DETAILED_FIRST_SEASON).map((y) => ({ year: String(y) }));
}

export async function generateMetadata({ params }: PageProps<"/seasons/[year]">): Promise<Metadata> {
  const { year } = await params;
  return { title: `${year} season` };
}

export default async function SeasonPage({ params }: PageProps<"/seasons/[year]">) {
  const year = Number((await params).year);
  if (!Number.isInteger(year) || year < FIRST_SEASON || year > new Date().getUTCFullYear() + 1) notFound();
  // The API decides whether the season exists (404 → not found). Don't judge by the season
  // list: when /seasons can't be read it falls back to 2023-2026, and a brief refusal then
  // became a 404 for 2008 that Vercel cached for a day (decision 0047). A failed request
  // throws instead, which shows the error page and is not cached.
  const [events, standings, teammates, listed, ratings] = await Promise.all([
    serverGetOrNull<EventSummary[]>(paths.events(year)),
    serverGetOrNull<StandingsResponse>(paths.standings(year)),
    serverGetOrNull<TeammatesResponse>(paths.teammates(year)),
    loadSeasons(),
    // Fan ratings (decision 0055) exist from 2027; an optional section, so a failure hides it.
    year >= VOTES_FIRST_SEASON
      ? serverGetOrNull<SeasonRatings>(paths.seasonRatings(year)).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (!events) notFound();
  const SEASONS = listed.includes(year) ? listed : [...listed, year].sort((a, b) => b - a);
  const fmt = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });

  return (
    <div className="flex flex-col gap-10">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{year} season</h1>
        <nav aria-label="Seasons" className="flex flex-wrap gap-1">
          {SEASONS.map((y) => (
            <Link
              key={y}
              href={`/seasons/${y}`}
              aria-current={y === year ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm",
                y === year ? "bg-surface-muted font-medium" : "text-muted hover:text-fg",
              )}
            >
              {y}
            </Link>
          ))}
        </nav>
      </div>

      {year < DETAILED_FIRST_SEASON && (
        <p className="text-sm text-muted">
          For {year} we have results, standings and lap-by-lap positions
          {year >= PITS_FIRST_SEASON ? ", plus pit stops" : ""}. Telemetry, tyre compounds and track maps start
          in {DETAILED_FIRST_SEASON}.
        </p>
      )}

      <section aria-labelledby="calendar" className="flex flex-col gap-3">
        <SectionTitle id="calendar">Races</SectionTitle>
        <ol className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {events.map((e) => {
            const body = (
              <>
                <span className="text-xs text-subtle">
                  R{e.round} · {e.race_start_utc ? fmt.format(new Date(e.race_start_utc)) : "TBC"}
                  {e.format === "sprint" ? " · Sprint" : ""}
                </span>
                <span className={e.has_data ? "font-medium" : "font-medium text-muted"}>{e.name.replace(" Grand Prix", " GP")}</span>
                <span className="text-xs text-muted">{e.locality ?? e.circuit_name}</span>
              </>
            );
            return (
              <li key={e.id} className="bg-surface">
                {e.has_data ? (
                  <Link href={`/races/${e.season}/${e.round}`} className="flex h-full flex-col gap-0.5 p-4 hover:bg-surface-muted">
                    {body}
                  </Link>
                ) : (
                  // Muted text rather than opacity, so it still meets WCAG AA contrast (0042).
                  <div className="flex h-full flex-col gap-0.5 p-4" aria-label={`${e.name}: no data yet`}>
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="standings" className="flex flex-col gap-3">
        <SectionTitle id="standings">
          Standings{standings ? <span className="ml-2 text-sm font-normal text-subtle">after round {standings.after_round}</span> : null}
        </SectionTitle>
        {standings ? (
          <StandingsTables standings={standings} />
        ) : (
          <p className="text-sm text-muted">Standings are not available for this season yet.</p>
        )}
      </section>

      {teammates && teammates.teams.length > 0 && (
        <section aria-labelledby="teammates" className="flex flex-col gap-3">
          <SectionTitle id="teammates">Teammate battles</SectionTitle>
          {/* The picker reads the query string, which needs a Suspense boundary on a static page. */}
          <Suspense fallback={<Skeleton className="h-[320px]" label="Loading teammate battles" />}>
            <TeammateBattles data={teammates} />
          </Suspense>
        </section>
      )}

      {ratings && ratings.races.some((r) => r.average !== null) && (
        <section aria-labelledby="fan-ratings" className="flex flex-col gap-3">
          <SectionTitle id="fan-ratings">Fan ratings</SectionTitle>
          <SeasonRatingsChart races={ratings.races} season={year} />
        </section>
      )}
    </div>
  );
}
