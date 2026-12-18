# 0043: The web app takes its seasons from the API, not a constant

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** 4

## Context
The web app had the newest season hard-coded as 2026 (`LAST_SEASON` in `lib/race.ts`, and
`CURRENT_SEASON` in the header). The ETL needs no change for a new year: the weekly run
loads the new schedule in early January and races as they finish. But the site would
have shown "page not found" for 2027 races until someone edited the constant and
redeployed. The landing page's "latest race" card had the same flaw and said "Brazil
2026" for a month after the season ended.

## Options considered
1. **Bump the constant every January:** simple, but easy to forget, and needs a deploy.
2. **Derive it from today's date:** no API call, but the new season would appear on
   1 January before its schedule exists.
3. **Read `/seasons` from the API (cached, revalidated daily), with a fallback:** follows
   the data exactly, and the call is cached alongside the other build-time fetches.

## Decision
Option 3.
- **`lib/seasons.ts`:**
  - `loadSeasons()` returns the seasons that have a schedule, newest first. If the API
    can't be read (a build while it sleeps, or the e2e fixtures), it falls back to
    2023–2026.
  - `loadCurrentEvents()` returns the newest season's events, plus the events of the
    newest season that has results. The two differ only between seasons.
- **Where it's used:**
  - The header's "Seasons" link, the season pages and their list, and the landing page's
    "Browse" button and countdown use the newest season.
  - "Recent races", the latest-race card (now derived, not hard-coded) and the `/me`
    driver picker use the newest season with results.
  - `loadEvent` accepts any year up to next year, and the API decides whether the race
    exists.
- **Pre-building:** the latest race's strategy and results pages are built at deploy. A
  newer race or season is built on its first visit and cached for a day.

## Consequences
- **January 2027 needs no code change or deploy:** the site shows the 2027 calendar and
  countdown, with 2026 results, then 2027 races as they are loaded.
- **Every page's header depends on one cached `/seasons` call.** If the API is down
  during a build, the fallback list is used, so the build never fails on it.
- **`FALLBACK_LAST_SEASON` is not the source of truth:** it only matters when the API is
  unreachable at build time. Bump it occasionally.
