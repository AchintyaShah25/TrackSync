import type { EventDetail } from "@/lib/api/types";
import { unavailableReason, type RaceView } from "@/lib/raceViews";

import { EmptyState } from "../ui/States";

/** Shown when a race view is opened by URL but the race has no data for it (decision 0046). */
export function ViewUnavailable({ event, view }: { event: EventDetail; view: Exclude<RaceView, ""> }) {
  const { title, body } = unavailableReason(event, view);
  return <EmptyState title={title}>{body}</EmptyState>;
}
