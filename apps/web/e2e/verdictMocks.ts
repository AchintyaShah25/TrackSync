import type { Page } from "@playwright/test";

import type { DriverRef, Verdict } from "../lib/api/types";

/**
 * Fan verdict (decision 0055) in the browser tests. The e2e build treats 2024 races as after
 * the launch (NEXT_PUBLIC_VOTES_LAUNCHED in playwright.config.ts), so with the browser clock
 * just after the 2024 Italian GP (lights out 13:00 UTC on Sep 1) the race page shows the card.
 * The API is a dead port, so its answer is mocked here, as for the chat (decision 0033).
 */
const ref = (id: string, code: string, full_name: string, team: string, color: string): DriverRef => ({
  id,
  code,
  full_name,
  number: null,
  team_id: team.toLowerCase(),
  team_name: team,
  color_hex: color,
});
const LEC = ref("leclerc", "LEC", "Charles Leclerc", "Ferrari", "#E80020");
const PIA = ref("piastri", "PIA", "Oscar Piastri", "McLaren", "#FF8000");
const NOR = ref("norris", "NOR", "Lando Norris", "McLaren", "#FF8000");

export const OPEN_AT = new Date("2024-09-01T16:00:00Z"); // 3 h after lights out
export const CLOSED_AT = new Date("2024-09-04T14:00:00Z"); // 73 h after

export const OPEN_VERDICT: Verdict = {
  event_id: 202416,
  status: "open",
  opens_at: "2024-09-01T15:00:00Z",
  closes_at: "2024-09-04T13:00:00Z",
  voters: 7,
  candidates: [LEC, NOR, PIA],
  split: null,
};

export const CLOSED_VERDICT: Verdict = {
  ...OPEN_VERDICT,
  status: "closed",
  voters: 20,
  candidates: [],
  split: {
    voters: 20,
    dotd: [
      { driver: LEC, votes: 11, share: 0.55, rank: 1 },
      { driver: PIA, votes: 6, share: 0.3, rank: 2 },
      { driver: NOR, votes: 3, share: 0.15, rank: 3 },
    ],
    rating: { average: 4.2, votes: 18, histogram: [0, 1, 2, 7, 8] },
  },
};

export async function mockVerdict(page: Page, verdict: Verdict, now: Date) {
  await page.clock.setFixedTime(now);
  await page.route(
    (url) => url.port === "9" && url.pathname === `/events/${verdict.event_id}/verdict`,
    (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(verdict) }),
  );
}
