# 0048: Render rebuilds the API on every push to main (no build filter)

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** v2
- **Related:** [0018](0018-production-hosting-setup.md) (Render Blueprint),
  [0047](0047-build-survives-edge-rate-limits.md)

## Context
`render.yaml` had a `buildFilter` listing the paths the API image contains (`services/api`,
`packages/racemodel`, the lockfile, ...), so pushes that only touched the web app or docs
would not rebuild the API.

On 2026-12-18 it skipped two deploys that did contain API changes. Each time a push carried
several commits: earlier ones changed the API, the newest touched only `pnpm-lock.yaml`
(`74ea0aa`) or docs and the web app (`6e2cd7c`). Render appears to judge a push by its
newest commit. Both times the API stayed on the old version until a manual deploy, and the
only way to notice was to check GitHub's deployment records or the API itself.

## Options considered
1. **Keep the filter** and check deployments after every push: easy to forget, and the
   failure is silent.
2. **Widen the filter** (for example add `docs/**`): still misses any push whose newest
   commit falls outside the list.
3. **Remove the filter:** every push that passes CI rebuilds the API.

## Decision
Remove `buildFilter`. Keep `autoDeployTrigger: checksPass`, so Render still waits for CI to
pass on the pushed commit.

## Consequences
- An API change can no longer be skipped by the shape of a push.
- Pushes that only touch the web app or docs also rebuild and restart the API. That costs
  a few build minutes from Render's free allowance per push, and the next request after a
  restart may be a cold start (the free instance sleeps after 15 idle minutes anyway).
- If build minutes ever run short, prefer a dashboard "Deploy Hook" called from CI after an
  API-path change over bringing back the filter.
