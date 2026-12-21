import type { Metadata } from "next";
import { Suspense } from "react";

import { ReplayView } from "@/components/race/ReplayView";
import { ViewUnavailable } from "@/components/race/ViewUnavailable";
import { Skeleton } from "@/components/ui/Skeleton";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { LapChartResponse, ReplayResponse } from "@/lib/api/types";
import { loadEvent } from "@/lib/race";
import { hasView } from "@/lib/raceViews";

export const revalidate = 86400;

// No pre-built replays: every race is built on its first visit and cached for a day.
export function generateStaticParams() {
  return [];
}

type Props = PageProps<"/races/[year]/[round]/replay">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await loadEvent(params);
  return { title: `Race replay · ${event.season} ${event.name}` };
}

export default async function ReplayPage({ params }: Props) {
  const event = await loadEvent(params);
  if (!hasView(event, "replay")) return <ViewUnavailable event={event} view="replay" />;
  const [lapchart, replay] = await Promise.all([
    serverGetOrNull<LapChartResponse>(paths.lapchart(event.id, "R")),
    serverGetOrNull<ReplayResponse>(paths.replay(event.id)),
  ]);
  return (
    <Suspense fallback={<Skeleton className="h-[520px]" label="Loading replay" />}>
      <ReplayView event={event} initial={{ lapchart, replay }} />
    </Suspense>
  );
}
