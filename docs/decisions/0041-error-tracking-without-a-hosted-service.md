# 0041: Error tracking without a hosted service: JSON logs, request ids, loud ETL failures

- **Status:** Accepted
- **Date:** 2026-12-18
- **Milestone:** 4

## Context
Milestone 4 asks for structured logging and basic error tracking. Two facts shaped it:
- The API logged plain text through `logging.basicConfig`, with uvicorn's access lines,
  so slow or failing endpoints were hard to find in Render's log view, and an unhandled
  exception reached the browser as a bare 500 with no CORS headers (a network error).
- From 2026-11-16 to 2026-12-17 production's `GEMINI_API_KEY` was invalid. Each embedding
  call logged a warning, every daily ETL run finished green, and nothing was embedded for
  a month (test log 2026-12-18).

## Options considered
1. **Sentry (free tier):** grouped errors, alerts and stack traces for the API and web.
   A new service, account and SDKs in both apps.
2. **No hosted service:** structured logs on stdout (Render and Vercel already keep them),
   request ids that the UI shows, and failures that make GitHub Actions go red (GitHub
   emails the owner).

## Decision
Option 2, the owner's choice.
- **API** (`app/logging_setup.py`, standard library only):
  - One JSON object per log line: `ts`, `level`, `logger`, `msg` and `request_id`, plus
    allow-listed fields only, so chat text can't leak into logs (0032).
  - Every request gets an `X-Request-ID`. A caller's id is kept only if it is short and
    plain; otherwise a new one is generated. The id is exposed to the browser through
    CORS.
  - One access line per request: method, path, route template, status and `duration_ms`.
    Requests over `SLOW_REQUEST_MS` (default 1000) log at WARNING with `"slow": true`.
  - Unhandled exceptions log the traceback and return
    `{"detail": ..., "request_id": ...}` as a 500, inside CORS.
  - Chat logs which provider and model answered and the tools used, never the question.
- **Web:** `ApiError` carries the request id. `ErrorState` and the route error page show a
  "Reference", which is the request id or Next's server error digest.
- **ETL:**
  - Gemini rejecting the key (401, 403, or a 400 naming the key) raises
    `EmbeddingConfigError`.
  - A `--rag` run that made embedding requests but stored nothing, without hitting the
    daily quota, also fails.
  - Both end the run non-zero. A quota-limited day (0034) stays green.

## Consequences
- **Finding problems is manual:** search Render's logs for a reference a user reports,
  `"level":"ERROR"` or `"slow":true`. There are no alerts or error grouping. GitHub's
  failed-run emails cover the ETL.
- **Log retention is short:** Render's free plan keeps logs briefly, so old incidents
  can't be investigated later.
- **Revisit with Sentry** if traffic grows or errors need grouping and alerting. The
  request-id plumbing carries over.
