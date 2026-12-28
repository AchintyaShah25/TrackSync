# TrackSync

**Formula 1 race analytics, a strategy simulator and a cited chat assistant, built end to
end on free tiers.**

[![CI](https://github.com/AchintyaShah25/TrackSync/actions/workflows/ci.yml/badge.svg)](https://github.com/AchintyaShah25/TrackSync/actions/workflows/ci.yml)

**Live site: [tracksync-ruddy.vercel.app](https://tracksync-ruddy.vercel.app)**. No sign-up
needed. Showcase pages load instantly; other pages can take up to a minute the first time,
while the free API wakes up. The architecture and tradeoffs are on the site's
[How it's built](https://tracksync-ruddy.vercel.app/how-its-built) page.

TrackSync covers every race from 2023 to the present in full: results and standings, lap
telemetry comparisons, tyre strategy timelines, speed-colored track maps and an animated race
replay. Seasons 2008 to
2022 have results, standings, lap-by-lap position charts and pit stops (from 2011). Every season also has
race pace box plots and teammate head-to-heads. It has a forecaster that
replays a past race 500 times with the pit strategy you choose, and a chat assistant that
answers rules, history and stats questions with sources. Everything works without an
account; signing in (email magic link) lets you save views, set preferences and predict the
podium for each race on a season leaderboard. For three days after each race, signed-in fans
also vote for the driver of the day and rate the race (from 2027). There is also a browser racing game on the
real circuit shapes, against a ghost of the real pole lap (the view turns with the car, with
brake boards before each corner), with time-trial leaderboards per circuit, race-week boards
and a hall of fame.

TrackSync is an unofficial fan project, not affiliated with Formula 1, the FIA, or any team.

| Telemetry comparison | Tyre strategy timeline |
| --- | --- |
| ![Verstappen and Norris qualifying laps at Monza 2024: speed, throttle, brake and gear traces](docs/images/telemetry.png) | ![Every driver's tyre stints in the wet 2024 São Paulo Grand Prix](docs/images/strategy.png) |
| **Strategy forecaster** | **Chat assistant** |
| ![Fan chart of 500 simulated races comparing two one-stop strategies for Piastri at Monza 2024](docs/images/forecast.png) | ![The assistant answering a 2024 Norris vs Piastri question with a points chart](docs/images/chat.png) |
| **Race replay** | **Racing game** |
| ![Replay of the 2024 Italian Grand Prix at lap 20: every car on the track map beside the running order and gaps](docs/images/replay.png) | ![The racing game at Monaco, ready to start against Andrea Kimi Antonelli's 2026 pole lap, beside the time-trial leaderboard](docs/images/game.png) |
| **Race pace** | **Teammate battles** |
| ![Box plot of each driver's clean-lap times in the 2024 Italian Grand Prix, fastest median first](docs/images/pace.png) | ![How often each driver out-qualified their teammate across 2024](docs/images/teammates.png) |

The screenshots come from the test build (`make screenshots`). The chat answer in the
fourth is a fixed example, filled with real 2024 figures from TrackSync's data.

## How it's built

```mermaid
flowchart LR
    src["OpenF1 · Jolpica-F1<br/>FIA rules · Wikipedia"] --> etl
    etl["ETL on GitHub Actions<br/>daily + weekly cron<br/>fits the race model, embeds documents"] --> db
    db[("Supabase<br/>Postgres + pgvector + Auth")] --> api
    api["FastAPI on Render<br/>read API, race simulator, chat agent"] --> web
    api -.-> llm["LLM providers<br/>Groq models, Gemini fallback"]
    web["Next.js on Vercel<br/>static showcase pages"]
```

| Part | What it is |
| --- | --- |
| `apps/web` | Next.js (App Router, TypeScript), Tailwind, Recharts, TanStack Query |
| `services/api` | FastAPI on Postgres (SQLAlchemy Core, asyncpg): read API, simulator, chat agent |
| `services/etl` | Ingestion from OpenF1 and Jolpica-F1 (via FastF1), model fitting, knowledge base |
| `packages/racemodel` | Tyre-degradation fitting and the Monte Carlo race simulator (NumPy only) |
| `supabase/migrations` | The schema, the single source of truth |

### Key design decisions

There are 58 decision records in [docs/decisions/](docs/decisions/README.md). Four shaped
the project most:

- **Session data from OpenF1, not paid live timing** ([0004](docs/decisions/0004-session-data-from-openf1.md)).
  FastF1's telemetry source now needs an F1TV subscription. OpenF1's free history starts in
  2023, which set the scope for telemetry and tyre data. Seasons 2008-2022 come from
  Jolpica with results, lap times and pit stops only, and each race page shows just the tabs
  its data can fill ([0045](docs/decisions/0045-jolpica-laps-and-pits-for-2008-2022.md),
  [0046](docs/decisions/0046-race-data-availability-and-laps-tab.md)). FastF1 remains for
  Jolpica access and circuit details.
- **Heavy work before the request** ([0001](docs/decisions/0001-decouple-etl-from-api.md),
  [0010](docs/decisions/0010-static-showcase-ssg-isr.md)). FastF1 and model fitting run only
  in the scheduled ETL, and the API reads precomputed rows. Showcase pages are pre-built
  with their data, so a first visitor never waits for Render's free API to wake up.
- **Grounded chat on free models** ([0029](docs/decisions/0029-agent-tools-grounded-stats-and-charts.md),
  [0027](docs/decisions/0027-hybrid-retrieval-and-embeddings.md),
  [0036](docs/decisions/0036-multi-model-llm-chain.md)). Numbers come only from an
  allow-listed stats tool, and charts may only plot tool results. Search fuses pgvector
  with full-text, so it keeps working under Gemini's 1,000-a-day embedding limit. Chat
  walks a chain of free Groq models with a Gemini fallback.
- **Privacy enforced by the database** ([0030](docs/decisions/0030-auth-magic-link-and-rls-in-api.md),
  [0032](docs/decisions/0032-chat-history-in-browser-and-usage-limits.md)). Saved items and
  preferences use Postgres row-level security, applied to the API's own queries too. Chat
  history stays in the browser.

## Results

| Metric | Result | Measured |
| --- | --- | --- |
| Forecaster lap-time error (16 held-out dry races) | **0.82 s** vs 1.22 s for constant pace | `make eval` |
| Chat: right source in the top 5 (rules, history) | **97%** (target 70%) | 2026-12-28, production |
| Chat: stats answers that used the stats tool | **100%** (target 95%) | 2026-12-28, production |
| Chat: answers with the expected facts | **92%** of 66 answered | 2026-12-28, production |
| API p95, warm, median endpoint (network included) | **192 ms**; simulate 346 ms | 2026-12-18, `make perf` |
| Lighthouse (production) | performance 98–100, accessibility 100, best practices 100, SEO 100 | 2026-12-18 |
| Database size | 203 MB of the 500 MB free tier (2008-2026, knowledge base embedded) | 2026-12-28 |
| Automated tests | 274 Python, 86 unit, 166 browser (axe checks included) | 2026-12-28 |
| Production health | checked monthly: API, web, chat, database, embeddings, results, workflows | [docs/health.md](docs/health.md) |

**Strategy forecaster.** A leave-one-race-out backtest (full results in
[evals/racemodel/results.md](evals/racemodel/results.md)): settings were tuned on 22 dry
2025 races; the numbers below are for 16 held-out dry 2026 races (13,867 laps).

| Predictor | Lap-time MAE | Stint mean-pace MAE |
| --- | --- | --- |
| Constant pace (driver's early laps) | 1.22 s | 1.03 s |
| Fuel/track trend only | 0.98 s | 0.82 s |
| **TrackSync model** | **0.82 s** | **0.63 s** |

Its limits are documented in [decision 0021](docs/decisions/0021-race-simulator-design.md):
rivals keep their real race times, cars do not bunch up behind a safety car, and there is
no traffic model.

**Chat assistant.** A 66-question golden set ([evals/chat](evals/chat/results.md)), 14 of
them on seasons 2008-2022, measures retrieval hit@5, whether stats questions used the
stats tool, and answer correctness by key facts (run against production with Groq
`openai/gpt-oss-120b`). The eval caught a quiet data gap: rules retrieval fell to 53%
because the quota ran out partway through the Sporting Regulations, which then sat
unembedded while the ETL reported nothing pending. With it embedded and the ETL now
counting such cut-offs ([decision 0056](docs/decisions/0056-embedding-cutoffs-and-filtered-search.md)),
rules retrieval is 94%. Gemini's free tier embeds 1,000 texts a day, so the knowledge
base (8,869 chunks) backfills over several days
([decision 0034](docs/decisions/0034-gemini-daily-embedding-quota.md)): production through
a daily GitHub Actions run, locally with `make rag-backfill`
([decision 0037](docs/decisions/0037-embedding-backfill-schedule.md)).

**Latency** is measured warm from a home connection, so most of each request is network
round trip ([evals/perf/results.md](evals/perf/results.md)).

## Local setup

You need **Docker**, **uv**, **Node 22+**, and **pnpm**. All other tools are installed
inside the repo, under `.tools/`, `.venv/` and `node_modules/`. They include Python 3.12,
the Supabase CLI, and the package caches. Nothing is installed globally, and
`make clean-tools` removes all of it.

```sh
make bootstrap                                  # Python 3.12, venv, node deps, Supabase CLI; creates .env
make db-up && make migrate                      # local Postgres on 127.0.0.1:54322, schema applied
make etl ARGS="--season 2024 --event 16"        # load one race (Monza 2024), 3-5 minutes
make rag-backfill                               # chat knowledge base: embed up to 1000 chunks/day (needs GEMINI_API_KEY)
make up                                         # Postgres + Auth + api (:8000) + web (:3000) in Docker
```

Then open http://localhost:3000/races/2024/16.

To load everything, run one season at a time: `make etl ARGS="--season 2023"`, then 2024,
2025 and the current year. OpenF1 allows 30 requests a minute, so a season takes 60 to 80
minutes the first time. Responses are cached in `.cache/`, so re-runs are fast and change no
rows. The weekly job runs `--since-days 8`, which also fills in any completed race of the
current season that is still missing data.

Older seasons (2008-2022) come from Jolpica through FastF1, which allows 200 calls an hour,
so a season takes about 1.5 hours: `make etl ARGS="--seasons 2008-2022 --missing-only"`
loads them newest first and can be stopped and resumed. Production runs this on GitHub
Actions with the ETL workflow's `seasons` input (decision 0045); the full 2008-2022
backfill took seven runs, about 25 hours, from 2026-12-18 to 2026-12-20.

To run the app without Docker, use `make db-up`, then
`uv run --package tracksync-api uvicorn app.main:app --reload`, and then `pnpm --filter web dev`.

| Command | What it does |
| --- | --- |
| `make test` | pytest (api, etl, racemodel) + vitest |
| `make e2e` | Playwright tests of the pages, including axe accessibility checks, built from fixtures with no API |
| `make lint` | ruff, eslint, `tsc --noEmit` |
| `make eval` | Forecaster backtest and chat evals |
| `make perf` | Warm API latency, p50 and p95 per endpoint |
| `make screenshots` | Re-capture the README screenshots into `docs/images/` |
| `make db-size` | Database and per-table size |
| `make down` | Stop the containers (the database data is kept) |
| `make help` | List every command |

Decisions are recorded in [docs/decisions/](docs/decisions/README.md) and every test run in
[docs/test-log/](docs/test-log/README.md). The plan is in [docs/SPEC.md](docs/SPEC.md).

### Note: local Postgres is reachable from your network

The Supabase CLI publishes Postgres on all interfaces (`0.0.0.0:54322`). It uses the default
`postgres` password, so other devices on the same Wi-Fi can connect while it runs. The CLI
has no option to change this ([decision 0017](docs/decisions/0017-make-up-starts-postgres-only.md)).
Run `make down` on networks you don't trust, or fix it for your machine by doing one of these:

- **Docker Desktop:** Settings → Docker Engine → add `"ip": "127.0.0.1"`. This makes every
  published port default to localhost and affects all Docker projects.
- **macOS firewall:** turn it on and block incoming connections.

## Data and licences

- **Session data** (laps, stints, telemetry, positions, team colors) comes from
  [OpenF1](https://openf1.org), licensed CC BY-NC-SA 4.0.
- **Results, standings and IDs** come from [Jolpica-F1](https://github.com/jolpica/jolpica-f1),
  accessed through [FastF1](https://github.com/theOehrly/Fast-F1).
- **Circuit corner data** comes from MultiViewer, via FastF1.
- **The chat assistant** quotes FIA regulation documents and Wikipedia (CC BY-SA 4.0,
  attributed in each answer), plus race summaries generated from TrackSync's own data.

The database stores only aggregates and downsampled traces, never raw telemetry.
