# 0047: Builds retry rate-limited API calls; only 2023+ season pages are pre-built

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** v2
- **Related:** [0010](0010-static-showcase-ssg-isr.md) (static showcase pages),
  [0018](0018-production-hosting-setup.md) (hosting), [0046](0046-race-data-availability-and-laps-tab.md)

## Context
On 2026-12-18 two Vercel production builds of `6e2cd7c` failed. The failing call was in
`generateStaticParams` for `/races/[year]/[round]`, which asks the API for this season's
races. It got HTTP 429 with no `X-Request-ID`, so Render's Cloudflare edge refused it before
the API saw it (`cf-mitigated: challenge`).

**What we observed:**
- The edge also challenged automated requests from a home connection and from a second
  network for a while, then let them through.
- On-demand rendering on Vercel kept working throughout (uncached race pages rendered).
  Only builds failed. They send dozens of requests in a burst from shared build machines.
- One refused request was enough to fail the whole deploy.

The backfill (0045) would make this worse. Every season in `/seasons` became a pre-built
season page, so 15 more seasons meant about 30 more build-time requests.

## Options considered
1. **Retry the deploy until it passes:** no code change, but each failure needs a person.
2. **Build from recorded fixtures on Vercel:** no build-time API calls, but production
   pages would freeze at the recorded data and ISR would keep serving it.
3. **Retry 429s in server fetches, and pre-build fewer pages.**

## Decision
Option 3:
- `serverGet` retries a 429 after 5, 10 and 20 seconds, or after Retry-After if the
  response gives one (capped at 20 s). That stays inside Next's 60-second limit per page.
  After the last wait it still fails, so a lasting block remains visible.
- `/seasons/[year]` pre-builds only 2023 onward. Seasons 2008-2022 render on their first
  visit and are cached for a day, like non-showcase race pages already are.

## Consequences
- A short burst limit at the edge no longer fails a deploy. A block that lasts longer than
  35 seconds per page still does, with the same error as before.
- The first visit to an older season page waits for the API (and may hit a cold start).
  Later visits within a day are instant.
- The build's API calls no longer grow with the number of stored seasons.

## Follow-up (same day)
After the first deploy with this change, `/seasons/2008` returned a cached 404. Rendered
on demand, the page had checked the year against `loadSeasons()`, which falls back to
2023-2026 when `/seasons` can't be read. The page now asks the API for the season's events
and treats only the API's 404 as "not found". A refused request throws, which shows the
(uncached) error page. The season picker adds the current year if the list was a fallback.
