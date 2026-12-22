import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { GameView } from "@/components/game/GameView";
import { paths } from "@/lib/api/client";
import { serverGetOrNull } from "@/lib/api/server";
import type { GameTrack, TimeTrialBoards } from "@/lib/api/types";

export const revalidate = 86400;

// Built on first visit and cached for a day (tracks change only when a new pole lap loads).
export function generateStaticParams() {
  return [];
}

type Props = PageProps<"/play/[circuit]">;

async function load(params: Props["params"]): Promise<GameTrack> {
  const { circuit } = await params;
  if (!/^[a-z0-9_]{2,40}$/.test(circuit)) notFound();
  const track = await serverGetOrNull<GameTrack>(paths.gameTrack(circuit));
  if (!track) notFound();
  return track;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const track = await load(params);
  return { title: `Drive ${track.name}`, description: `Race the real pole lap around ${track.name}.` };
}

export default async function GamePage({ params }: Props) {
  const track = await load(params);
  const boards = await serverGetOrNull<TimeTrialBoards>(paths.gameBoards(track.id));
  return <GameView track={track} boards={boards} />;
}
