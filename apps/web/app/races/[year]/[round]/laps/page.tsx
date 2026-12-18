import type { Metadata } from "next";
import { Suspense } from "react";

import { LapsView } from "@/components/race/LapsView";
import { ViewUnavailable } from "@/components/race/ViewUnavailable";
import { Skeleton } from "@/components/ui/Skeleton";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { LapChartResponse } from "@/lib/api/types";
import { loadEvent } from "@/lib/race";
import { hasView } from "@/lib/raceViews";
import { SHOWCASE, showcasePreset } from "@/lib/showcase";

export const revalidate = 86400;

// Showcase lap charts are pre-built; any other race is built on its first visit and cached.
export function generateStaticParams() {
  return SHOWCASE.filter((e) => e.view === "laps").map((e) => ({
    year: String(e.season),
    round: String(e.round),
  }));
}

type Props = PageProps<"/races/[year]/[round]/laps">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await loadEvent(params);
  return { title: `Positions and lap times · ${event.season} ${event.name}` };
}

export default async function LapsPage({ params }: Props) {
  const event = await loadEvent(params);
  if (!hasView(event, "laps")) return <ViewUnavailable event={event} view="laps" />;
  const preset = showcasePreset(event.season, event.round, "laps");
  const initial = await serverGetOrNull<LapChartResponse>(paths.lapchart(event.id, "R"));
  return (
    <Suspense fallback={<Skeleton className="h-[460px]" label="Loading lap chart" />}>
      <LapsView event={event} defaults={{ codes: preset?.drivers ?? [] }} initial={initial} />
    </Suspense>
  );
}
