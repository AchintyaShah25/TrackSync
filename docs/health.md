# Health check

Last checked 2026-12-28 09:16 UTC. **1 problem**.

Generated monthly by [.github/workflows/health.yml](../.github/workflows/health.yml)
([decision 0057](decisions/0057-monthly-health-check.md)); a failure opens an issue
labelled `health`.

| Check | Status | Detail |
|---|---|---|
| API health | OK | database ok |
| API data | OK | /votes/open answered |
| Web | OK | home page and /races/2024/16 load |
| Chat | OK | cites Article B1.9 Incidents, Infringements & Penalties |
| Database size | OK | 203 MB of 500 MB |
| Knowledge base | OK | all 8,869 chunks embedded |
| Results freshness | OK | latest past race loaded: 2026 Abu Dhabi Grand Prix |
| GitHub workflows | OK | 4 active; last scheduled ETL run succeeded 2026-12-27 |
| Forced failure | FAIL | --force-fail (testing the issue path) |
