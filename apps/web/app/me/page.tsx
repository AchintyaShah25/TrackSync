import type { Metadata } from "next";

import { MeView } from "@/components/me/MeView";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { StandingsResponse } from "@/lib/api/types";
import { loadSeasons } from "@/lib/seasons";

export const metadata: Metadata = { title: "Your account" };
export const revalidate = 86400;

export default async function MePage() {
  // Driver list for the favorite-driver picker: the newest season with standings (static,
  // cached). Between seasons the new year has none yet, so it falls back a year.
  let drivers: StandingsResponse["drivers"][number]["driver"][] = [];
  for (const season of (await loadSeasons()).slice(0, 2)) {
    const standings = await serverGetOrNull<StandingsResponse>(paths.standings(season));
    drivers = standings?.drivers.map((d) => d.driver) ?? [];
    if (drivers.length) break;
  }
  return <MeView drivers={drivers} />;
}
