import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { VoteForm } from "@/components/race/FanVerdict";
import type { DotdShare, DriverRef, MyVote, Verdict, VoteSplit } from "@/lib/api/types";
import {
  cardState,
  fansText,
  formatAverage,
  formatShare,
  isClosedAfterLaunch,
  shouldFetchLive,
  voteProblem,
  winnerText,
  windowOf,
} from "@/lib/votes";

const d = (id: string, name = id): DriverRef => ({
  id,
  code: id.slice(0, 3).toUpperCase(),
  full_name: name,
  number: null,
  team_id: null,
  team_name: null,
  color_hex: null,
});
const share = (id: string, name: string, votes: number, s: number, rank: number): DotdShare => ({
  driver: d(id, name),
  votes,
  share: s,
  rank,
});
const SPLIT: VoteSplit = {
  voters: 3,
  dotd: [share("piastri", "Oscar Piastri", 2, 2 / 3, 1), share("leclerc", "Charles Leclerc", 1, 1 / 3, 2)],
  rating: { average: 4, votes: 2, histogram: [0, 0, 0, 2, 0] },
};
const verdict = (status: Verdict["status"], split: VoteSplit | null = null): Verdict => ({
  event_id: 202701,
  status,
  opens_at: null,
  closes_at: null,
  voters: split?.voters ?? 0,
  candidates: [],
  split,
});
const START = "2027-03-07T04:00:00Z";
const at = (hours: number) => new Date(Date.parse(START) + hours * 3_600_000);

describe("fan verdict window (decision 0055)", () => {
  // Why: the page's countdown and the API refuse votes at the same two edges.
  it("opens 2 h and closes 72 h after lights out", () => {
    const { opens, closes } = windowOf(START);
    expect(opens.toISOString()).toBe("2027-03-07T06:00:00.000Z");
    expect(closes.toISOString()).toBe("2027-03-10T04:00:00.000Z");
  });

  // Why: race pages are static and must not wake the free API for old races; a page cached
  // during the window must still find the final result for a while after it closes.
  it("asks the API only around a window after launch", () => {
    expect(shouldFetchLive(null, at(0))).toBe(false);
    expect(shouldFetchLive("2024-09-01T13:00:00Z", new Date("2024-09-01T16:00:00Z"))).toBe(false);
    expect(shouldFetchLive(START, at(-24 * 30))).toBe(true); // a future race: "opens at"
    expect(shouldFetchLive(START, at(3))).toBe(true);
    expect(shouldFetchLive(START, at(72 + 47))).toBe(true);
    expect(shouldFetchLive(START, at(72 + 49))).toBe(false);
    expect(isClosedAfterLaunch(START, at(71))).toBe(false);
    expect(isClosedAfterLaunch(START, at(72))).toBe(true);
    expect(isClosedAfterLaunch("2024-09-01T13:00:00Z", new Date())).toBe(false);
  });

  // Why: totals stay hidden until you vote, and a closed race without votes shows nothing.
  it("picks the card from the verdict and your vote", () => {
    const mine = (split: VoteSplit | null): MyVote => ({
      event_id: 202701,
      status: "open",
      closes_at: null,
      dotd: null,
      rating: 4,
      split,
    });
    expect(cardState(null, null)).toBe("hidden");
    expect(cardState(verdict("none"), null)).toBe("hidden");
    expect(cardState(verdict("upcoming"), null)).toBe("upcoming");
    expect(cardState(verdict("open"), null)).toBe("open");
    expect(cardState(verdict("open"), mine(null))).toBe("open");
    expect(cardState(verdict("open"), mine(SPLIT))).toBe("voted");
    expect(cardState(verdict("closed"), null)).toBe("hidden");
    expect(cardState(verdict("closed", SPLIT), null)).toBe("closed");
  });

  // Why: these strings are what fans read on the card.
  it("formats shares, averages, voters and winners", () => {
    expect(formatShare(2 / 3)).toBe("67%");
    expect(formatAverage(4)).toBe("4.0");
    expect(fansText(1)).toBe("1 fan has voted");
    expect(fansText(12)).toBe("12 fans have voted");
    expect(winnerText(SPLIT.dotd)).toBe("Oscar Piastri (67%)");
    const tied = [share("a", "Ann", 1, 0.5, 1), share("b", "Ben", 1, 0.5, 1)];
    expect(winnerText(tied)).toBe("Ann and Ben (50% each)");
    expect(winnerText([])).toBeNull();
    expect(voteProblem({ dotd: null, rating: null })).toMatch(/or both/);
    expect(voteProblem({ dotd: null, rating: 3 })).toBeNull();
  });
});

describe("the ballot", () => {
  afterEach(cleanup);
  const candidates = [d("leclerc", "Charles Leclerc"), d("piastri", "Oscar Piastri")];

  // Why: signed-in voting can't run in the browser tests (no real sign-in), so the form's
  // own rules are checked here: empty ballots are refused, a rating alone is fine, and the
  // choices are labelled radio groups for keyboards and screen readers.
  it("refuses an empty ballot and submits a driver and stars", () => {
    const onSubmit = vi.fn();
    render(
      <VoteForm
        candidates={candidates}
        initial={{ dotd: null, rating: null }}
        pending={false}
        serverError={null}
        submitLabel="Vote"
        onSubmit={onSubmit}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Vote" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/or both/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /Oscar Piastri/ }));
    fireEvent.click(screen.getByRole("radio", { name: "4 of 5: Exciting" }));
    fireEvent.click(screen.getByRole("button", { name: "Vote" }));
    expect(onSubmit).toHaveBeenCalledWith({ dotd: "piastri", rating: 4 });
    expect(screen.getByRole("group", { name: "Driver of the day" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Rate the race" })).toBeInTheDocument();
  });

  // Why: changing your mind should start from your saved vote, and a rating can be cleared.
  it("starts from the saved vote and clears the rating", () => {
    const onSubmit = vi.fn();
    render(
      <VoteForm
        candidates={candidates}
        initial={{ dotd: "leclerc", rating: 2 }}
        pending={false}
        serverError={null}
        submitLabel="Update vote"
        onSubmit={onSubmit}
      />,
    );
    expect(screen.getByRole("radio", { name: /Charles Leclerc/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: "2 of 5: Forgettable" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Clear rating" }));
    fireEvent.click(screen.getByRole("button", { name: "Update vote" }));
    expect(onSubmit).toHaveBeenCalledWith({ dotd: "leclerc", rating: null });
  });
});
