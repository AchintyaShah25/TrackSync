# TrackSync: project specification

Unofficial F1 analytics hub and portfolio project (formerly the working name "Pit Wall").

## 1. Goals

Ship a small, polished, deployed application at $0/month built around **three hero
features**, each proving a different skill:

1. **Race analytics** (data engineering + frontend): telemetry comparison, tire strategy
   timeline, track map.
2. **Strategy forecaster** (applied ML): tire degradation model + Monte Carlo race
   simulator, with backtest metrics.
3. **Chat agent** (LLM engineering): hybrid RAG + tool calling, with eval scores.

Presentation is a first-class goal: a reviewer should see something impressive within
30 seconds, with no sign-up and no cold-start wait.

### Non-goals for v1

Live timing, the racing game, time-trial leaderboards, race replay animation, seasons
before 2023, paid infrastructure. These live in the v2 backlog (section 8). Do not start
v2 work until Milestone 4 is complete.

## 2. Architecture

```
OpenF1 + Jolpica ──> ETL worker (GitHub Actions cron, Docker) ──> Supabase
                         │  uses packages/racemodel to fit params   (Postgres, pgvector, Auth)
                         ▼                                              ▲
                  circuit outlines, model params, RAG chunks            │
                                                                        │
Next.js web (Vercel) ──> FastAPI (Render, Docker) ──────────────────────┘
   │ static showcase pages     │  uses packages/racemodel to simulate
   │ built at deploy time      └──> LLM provider (Groq / Gemini, fallback chain)
```

- **ETL** runs on a schedule (Monday 06:00 UTC, after race weekends) plus manual
  dispatch. Idempotent: re-running an event upserts, never duplicates. Its regular
  writes also keep the Supabase free project from pausing.
- **API** is stateless; all state is in Postgres.
- **Showcase pages** (landing page and example analyses) are statically generated at
  build time, so they load instantly even while the free API is asleep. The API only
  needs to wake when a visitor starts exploring.
- **Race model** package is shared by ETL (fit) and API (simulate).

## 3. Data model (initial sketch; refine in each milestone's migration)

Reference data
- `seasons(year)`
- `circuits(id, name, country, outline jsonb, corners jsonb, length_m)`
- `events(id, season, round, circuit_id, name, race_start_utc, sessions jsonb)`
- `drivers(id, code, full_name, number)`, `teams(id, name, color_hex, season)`
- `driver_teams(driver_id, team_id, season)`

Session data
- `results(event_id, session, driver_id, position, grid, points, status, time_ms)`
- `laps(event_id, session, driver_id, lap, lap_time_ms, compound, tyre_life, stint,
  position, pit_in, pit_out, track_status, is_accurate)`
- `stints(event_id, driver_id, stint, compound, start_lap, end_lap)`
- `fastest_lap_traces(event_id, session, driver_id, points jsonb)`: downsampled to
  ~300 points with distance, speed, throttle, brake, gear, x, y.

Race model
- `circuit_model_params(circuit_id, season_window, params jsonb, fitted_at, metrics jsonb)`
  holds deg curves per compound, fuel effect, pit loss, safety car probability, pace noise.

RAG
- `rag_documents(id, source, title, url, license)`
- `rag_chunks(id, document_id, content, embedding vector, metadata jsonb)` with HNSW index.

Users (all with RLS: users read/write only their own rows)
- `user_preferences(user_id, theme, units, favorite_driver_id, favorite_team_id,
  home_widgets jsonb, chat_level)`
- `saved_items(user_id, kind, payload jsonb, created_at)`: saved charts and strategies.
- `chat_sessions`, `chat_messages`

**Storage budget:** keep the whole DB well under 400 MB. Traces and embeddings are the
main cost, so downsample and measure (`make db-size`) after each backfill.

## 4. API surface (v1)

Public: `GET /health`, `/seasons`, `/seasons/{y}/events`, `/events/{id}`,
`/events/{id}/results`, `/events/{id}/laps`, `/events/{id}/lapchart`, `/events/{id}/replay`, `/events/{id}/stints`,
`/events/{id}/traces?drivers=VER,NOR`, `/standings/{y}`, `/seasons/{y}/teammates`, `/circuits/{id}`,
`POST /strategy/simulate`.

Authenticated or guest (demo mode, stricter limits): `POST /chat`.

Authenticated: `GET/PUT /me/preferences`, `/me/saved`, `GET/PUT /me/player`,
`GET /me/predictions`, `PUT /me/predictions/{event_id}`.

Predictions (public): `GET /predictions/open`, `/predictions/leaderboard/{season}`.

Game (public): `GET /game/circuits`, `/game/circuits/{id}`, `/game/circuits/{id}/boards`,
`/game/hall-of-fame`. Authenticated: `POST /me/laps`, `GET /me/laps`.

Fan verdict (public): `GET /events/{id}/verdict`, `/votes/open`, `/seasons/{y}/ratings`.
Authenticated: `GET/PUT /me/votes/{event_id}`.

## 5. Milestones

Each milestone ends deployed and working, with its decision records and test log
written. Do not start the next milestone until the acceptance criteria pass.

### Milestone 1: Foundation and analytics
- [x] Monorepo scaffold matching CLAUDE.md layout; Makefile; `.env.example`
- [x] `docker-compose.yml`: web, api, Supabase CLI local stack
- [x] Migrations: reference tables, results, laps, stints, traces, circuits
- [x] ETL for seasons 2023 onward: schedule, results, laps, stints, downsampled
      fastest-lap traces; idempotent upserts; CLI args `--season`, `--event`
- [x] Circuit outlines built from the X/Y coordinates in OpenF1 position data: take a
      clean fastest lap, apply the circuit's rotation from FastF1 circuit info (MultiViewer),
      normalize, smooth and simplify to ~300-500 points, store in `circuits.outline`;
      store corner positions for labels
- [x] API: health, seasons, events, results, standings, laps, stints, traces, circuits
- [x] Web pages: season results and standings; telemetry comparison (overlay two
      drivers: speed, throttle, brake, gear); tire strategy timeline; track map
      colored by speed; shareable URLs for every chart state
- [x] Landing page with next-race countdown (viewer's local time) and 3-4 example
      links (e.g. "Compare Verstappen vs Norris at Monza"), statically generated
- [x] Design tokens, dark mode, mobile layouts, "unofficial" footer
- [x] CI: lint + tests on every PR; ETL workflow with schedule + manual dispatch
- [x] Deploy: Supabase project, API on Render, web on Vercel

Acceptance: landing and example pages load instantly with the API asleep; re-running
the ETL on an event changes no row counts; charts load in < 2 s on a warm API; CI green.

### Milestone 2: Strategy forecaster (signature feature)
- [x] `packages/racemodel`: lap time = base pace + deg(compound, tyre age) + fuel
      effect + track evolution + noise; pit loss added on stop laps
- [x] Fitting in ETL per circuit: exclude lap 1, in/out laps, SC/VSC laps (track
      status), and outliers; shrink sparse circuits toward global priors
- [x] Safety car probability per circuit from history; pit loss = median pit delta
- [x] Monte Carlo simulator (vectorized NumPy, ~500 runs default); randomize SC timing,
      pit stop duration, pace noise
- [x] `POST /strategy/simulate`: driver, event, list of stints; returns finish time
      distribution, gap-to-baseline per lap, P(gaining positions)
- [x] UI: build up to 3 strategies and compare them; the **outcome fan chart** (spread
      of simulated results, strategies overlaid) is the project's signature visual and
      gets extra polish; overlay the real strategy for past races
- [x] Static example page, e.g. "Would a one-stop have won Silverstone?"
- [x] Backtest on held-out races; record stint lap-time MAE in `evals/` and README

Acceptance: backtest metrics recorded; simulation responses under 1.5 s cold-cache.

### Milestone 3: Chat agent, auth, light personalization
- [x] LLM client: OpenAI-compatible, provider fallback chain, timeouts, rate limits
- [x] RAG ingestion in ETL: FIA regulations, Wikipedia season/race articles (store
      license + URL), generated race summaries from our data; chunk + embed into pgvector
- [x] Agent tools: `search_knowledge`, `query_stats` (fixed parameterized queries only),
      `simulate_strategy`, `make_chart` (returns a chart spec the frontend renders)
- [x] Chat UI with source citations and inline charts; suggested starter questions
- [x] Evals: golden set of ~50 questions (rules, history, stats); measure retrieval hit
      rate and answer correctness; run in CI; record scores in README (2026-11-15:
      retrieval 84%, stats-tool use 100%, correctness 96%; CI is manual dispatch,
      `eval.yml`, to save free quota)
- [x] Supabase Auth (email magic link; Google OAuth deferred, decision 0030); API token verification
- [x] Preferences with RLS: favorite driver/team, theme, units, chat level, pinned home
      widgets; saved charts and strategies
- [x] Demo mode: every feature usable without sign-up (guest chat with a stricter
      rate limit); sign-in only needed to save things
- [x] Optional, only if ahead of schedule: race prediction leaderboard (predict podium
      + fastest lap before lights out, scored automatically after the ETL ingests results).
      Built in v2 on 2026-12-21 (decision 0053); opens with the 2027 calendar

Acceptance: eval scores recorded; stats answers come from `query_stats`, not retrieval;
a user cannot read another user's rows (RLS test); a guest can try every hero feature.

### Milestone 4: Polish and ship
- [x] README as a case study: one-line pitch, live link, screenshots generated by
      `make screenshots` (instead of a demo GIF, decision 0044), architecture diagram,
      3-4 key design decisions linking to `docs/decisions/`, headline metrics (section 6),
      local setup in a few commands
- [x] "How it's built" page on the site: architecture diagram and key tradeoffs (`/how-its-built`)
- [x] Structured logging, basic error tracking, slow-query review (decision 0041)
- [x] Accessibility pass (keyboard nav, contrast, chart text summaries), Lighthouse pass
- [x] Draft a short write-up post on building the strategy simulator, using the fan chart
      (`docs/drafts/strategy-simulator-post.md`)
- [x] Draft resume bullets from the metrics and decision records (kept out of git:
      `docs/drafts/resume-bullets.md` is in `.gitignore`)

Acceptance: a first-time visitor reaches an impressive chart in one click; README and
"How it's built" page are complete. Then stop and ship.

## 6. Headline metrics (measure and report)

- Chat agent: answer accuracy and retrieval hit rate on the eval set
- Strategy forecaster: stint lap-time MAE on held-out races
- Performance: p95 API latency on warm requests; static page load time
- Engineering: test count and CI status badge

## 7. Security and free-tier budget

Security: JWT verification on `/me/*` and authenticated routes; RLS on every user-owned
table; service role key only in ETL and API secrets; rate limits on chat and simulate
(stricter for guests); CORS restricted to the web origin; `query_stats` uses
allow-listed parameterized queries only.

| Resource | Limit to respect | Strategy |
|---|---|---|
| Supabase DB | 500 MB | Aggregates + downsampled traces; telemetry 2023+ only, laps from 2008; measure after backfills |
| Supabase activity | Pauses after 7 idle days | Weekly ETL writes |
| Render bandwidth | ~5 GB/month | Small JSON, gzip, client caching, static showcase pages |
| Render cold start | Sleeps after ~15 min | Static showcase pages; loading states |
| LLM quota | Per-model RPM/RPD caps | Fallback chain, per-user and guest limits, short prompts |

Free-tier limits change often; re-check provider pricing pages before each milestone.

## 8. v2 backlog (do not start before Milestone 4 is done)

- [x] Race prediction leaderboard (if not done in Milestone 3): `/predict`, decision 0053.
  Built 2026-12-21
- [x] Browser racing game: top-down Canvas 2D on the real X/Y circuit outlines from
  Milestone 1, arcade physics, keyboard + touch controls, ghost of the real pole lap
  (decision 0054): `/play`, 26 circuits. Built 2026-12-22
- [x] Race-week time-trial leaderboard with server-side lap validation (checkpoints,
  plausible segment times, rate limits), freezing when the race ends, hall of fame
  (decision 0054 follow-up): all-time boards per circuit plus race-week boards; floors from
  the game's own best possible lap. Built 2026-12-22
- [x] Game handling v2 (decision 0058): steering relative to grip (held keys hold fast
  corners, taps are small), more lock for hairpins and a friction circle, a car-up camera,
  brake boards from the ideal lap (`brake_points` on the track response) and corner kerbs,
  a touch drag pad, and physics version 2 (more traction, less drag). Built 2026-12-28
- [x] Race replay animation on the track map (decision 0052): a Replay tab for 2023+ races;
  cars placed from lap times along the race's fastest lap, timing tower, safety-car badge.
  Built 2026-12-21
- [x] Backfill seasons 2008-2022 from Jolpica, first v2 item after Milestone 4 (decisions
  0039, 0045, 0046): results, standings, lap times and pit stops (2011+); no telemetry,
  track map or tyre compounds for those seasons. Laps tab with a position chart and a
  lap-time chart for every season; race tabs follow each race's data. Built 2026-12-18;
  production backfill done 2026-12-20 (seven GitHub Actions runs; database 136 MB)
- [x] Extra charts: lap time distribution, teammate head-to-head (decision 0051): a race
  pace box plot on the Laps tab and teammate battles on each season page, for every season
  from 2008. Built 2026-12-21
- [x] Fan verdict (decision 0055), chosen over a free-text community chat: a driver of the
  day vote and a 1-5 race rating per signed-in fan, open from 2 h to 72 h after lights out;
  the split shows after you vote and to everyone at close; a season "Fan ratings" chart.
  Opens with the first 2027 race. Built 2026-12-26
- [x] Monthly health check (decision 0057): a scheduled workflow checks the live API, web
  app and chat, database size, knowledge-base embeddings, results freshness and workflow
  states; commits `docs/health.md` (keeping schedules alive) and opens a `health` issue on
  failure. Built 2026-12-28

## 9. Open decisions

- ~~Final project name~~: **TrackSync** (decided 2026-11-14, decision 0014); domain still open
- ~~Embeddings~~: Gemini embedding API + Postgres full-text, hybrid (decided 2026-11-16, decision 0027)
- ~~Which three or four example analyses to feature on the landing page~~: the current five (Verstappen vs Norris at Monza, strategy in São Paulo, a Monza one-stop forecast, Hamilton's 2008 title lap by lap, Monaco by speed) plus the latest race; kept as they are (decided 2026-12-21)
