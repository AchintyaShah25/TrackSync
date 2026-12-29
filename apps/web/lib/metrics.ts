// Headline numbers (SPEC section 6), shown on /how-its-built and repeated in the README.
// Hard-coded snapshots with their dates: the page never calls the API. Update them when a
// number is re-measured, and keep the README table in step.

export const REPO_URL = "https://github.com/AchintyaShah25/TrackSync";
export const decisionUrl = (file: string) => `${REPO_URL}/blob/main/docs/decisions/${file}`;

export const METRICS = {
  tests: {
    asOf: "2026-12-29",
    python: 279, // pytest: api, etl, racemodel
    webUnit: 86, // vitest
    e2e: 166, // Playwright: desktop + mobile, light + dark, including axe checks
  },
  chat: {
    asOf: "2026-12-29", // run against production (8,869 embedded chunks)
    questions: 66,
    retrievalHitAt5: 97, // %, rules + history questions
    statsToolCompliance: 100, // %, stats answers that used query_stats
    correctness: 98, // %, key facts, of the 66 answered
    withinWordCap: 97, // %, answers within the 160-word beginner cap (decision 0059)
  },
  forecaster: {
    heldOutRaces: 16, // dry 2026 races, leave-one-race-out
    laps: 13867,
    modelMaeS: 0.82,
    trendMaeS: 0.98,
    constantMaeS: 1.22,
  },
  latency: {
    asOf: "2026-12-18",
    readP95MedianMs: 192, // warm, from a home connection, network included
    readP95WorstMs: 320,
    simulateP95Ms: 346, // 2 strategies x 500 simulated races
  },
  database: {
    asOf: "2026-12-28",
    usedMb: 203, // production, from the health check: 2008-2026 races and 8,869 embedded chunks
    limitMb: 500, // Supabase free tier
  },
  lighthouse: {
    asOf: "2026-12-18",
    performance: "98-100",
    accessibility: 100,
    bestPractices: 100,
    seo: 100,
  },
  decisions: 59,
} as const;
