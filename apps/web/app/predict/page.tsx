import type { Metadata } from "next";
import { Suspense } from "react";

import { PredictView } from "@/components/predict/PredictView";
import { Skeleton } from "@/components/ui/Skeleton";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { Leaderboard, OpenResponse, OpenVoteResponse } from "@/lib/api/types";
import { PREDICTIONS_FIRST_SEASON } from "@/lib/predictions";
import { loadLastSeason } from "@/lib/seasons";

export const metadata: Metadata = {
  title: "Predict the podium",
  description: "Pick the podium and fastest lap before each race and climb the season leaderboard.",
};
// The open race and leaderboard change at most once per race weekend; the page refreshes
// every 10 minutes and the client refetches on load (decision 0053).
export const revalidate = 600;

export default async function PredictPage() {
  const open = await serverGetOrNull<OpenResponse>(paths.predictionsOpen());
  const season = open?.open?.season ?? (await loadLastSeason());
  const board = await serverGetOrNull<Leaderboard>(paths.leaderboard(season));
  // The fan verdict nudge (decision 0055) is optional: a failure just hides it.
  const openVote = await serverGetOrNull<OpenVoteResponse>(paths.openVote()).catch(() => null);
  const first = Math.min(PREDICTIONS_FIRST_SEASON, season);
  const seasons = Array.from({ length: season - first + 1 }, (_, i) => season - i);
  return (
    <Suspense fallback={<Skeleton className="h-[480px]" label="Loading predictions" />}>
      <PredictView
        initialOpen={open}
        initialBoard={board}
        initialOpenVote={openVote}
        season={season}
        seasons={seasons}
      />
    </Suspense>
  );
}
