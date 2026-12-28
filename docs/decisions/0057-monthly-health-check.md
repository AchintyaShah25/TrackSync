# 0057: A monthly health check that commits its report

- **Status:** Accepted
- **Date:** 2026-12-28
- **Milestone:** v2 (operations)

## Context
The project is finished and runs unattended on free tiers. Several things can now break
without anyone noticing:
- **Free-tier services:** a Render deploy failing, a Supabase project pausing, an LLM
  provider changing its free tier, or the database creeping toward the 500 MB cap.
- **Data:** a knowledge-base document left unembedded while the ETL reports success. On
  2026-12-27 this cut rules retrieval to 53%, and only the chat eval caught it
  ([decision 0056](0056-embedding-cutoffs-and-filtered-search.md)).
- **Results:** a race whose results never load.
- **GitHub schedules:** "In a public repository, scheduled workflows are automatically
  disabled when no repository activity has occurred in 60 days." That would stop the
  weekly ETL, the daily embeddings and any monitor. GitHub's docs don't say what counts as
  activity, or whether re-enabling a workflow through the API restarts the timer.

## Options considered
1. **A scheduled workflow that checks everything, commits a report, and opens an issue
   on failure.**
   - Pros: no new service or dependency. The commit is the clearest form of repository
     activity, and the report doubles as a public "last checked" record.
   - Cons: a bot commit every month, and Render may redeploy each time (harmless).
2. **The same checks, but only open an issue on failure.**
   - Pros: no commits.
   - Cons: no keep-alive. The owner has to push something at least every 60 days, or every
     schedule stops silently, this one included.
3. **An external uptime service** (such as UptimeRobot).
   - Pros: minute-level uptime alerts.
   - Cons: a new account and service, and it can only check HTTP. It can't see embeddings,
     results freshness, database size or workflow states, and it doesn't keep the repo
     active.
4. **Re-enable workflows through the REST API on a schedule.**
   - Pros: no commits.
   - Cons: the docs don't say this resets the inactivity timer, and a disabled scheduler
     can't re-enable itself.

## Decision
Use option 1, the owner's choice. `.github/workflows/health.yml` runs on the 1st of each
month at 13:17 UTC, and on demand. It runs `python -m tracksync_etl.health`:

| Check | Fails when |
|---|---|
| API health | `/health` isn't 200 with `database: ok` after 4 tries 30 s apart (cold starts are normal) |
| API data | `/votes/open` isn't 200 |
| Web | the home page or the pre-built `/races/2024/16` page doesn't load |
| Chat | one rules question gets no answer with an FIA citation (a 503 from busy free LLM tiers only warns) |
| Database size | over 475 MB (warns from 400 MB) |
| Knowledge base | chunks have been unembedded for more than 2 days (warns when newer) |
| Results freshness | the latest race that started more than 4 days ago has no race results |
| GitHub workflows | any workflow isn't `active`, or the last scheduled ETL run failed or is older than 8 days |

The report is always written to `docs/health.md` and committed by `github-actions[bot]`,
failures included. If a check failed, the report is commented on the open issue labelled
`health`, or a new one is opened, and the run goes red.

## Consequences
- **Notifications:** a broken site, stale data or a stuck embedding shows up within a
  month as a red run and an issue, both of which GitHub notifies the owner about.
- **Keep-alive:** the monthly commit should keep every schedule alive, well inside 60 days.
  This is a reasoned bet, because GitHub doesn't define activity. The first proof is the
  2027-02-01 run still firing.
- **Public-report safety:** the report and the issue hold statuses, sizes, counts and
  document titles only. Database errors are reported by exception type, because their
  messages can name the host. Connection details stay masked in the log (decision 0019).
- **Cost:** one LLM request and one database connection a month.
- **Not covered:** outages between runs. Revisit with an uptime service (option 3) if the
  site ever needs faster alerts.
