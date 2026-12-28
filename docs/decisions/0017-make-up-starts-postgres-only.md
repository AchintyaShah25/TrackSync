# 0017: `make up` starts only Postgres until auth lands

- **Status:** Accepted (amends the `make up` part of 0012); superseded in part by [0031](0031-make-up-runs-auth-stack.md)
- **Date:** 2026-11-15
- **Milestone:** 1

## Context
Decision [0012](0012-local-dev-stack.md) had `make up` run `supabase start`, which pulls and
runs the whole Supabase stack: Auth, PostgREST, Kong, Realtime, Storage, Studio, edge
runtime, Logflare, Vector, Mailpit and Supavisor. Milestones 1 and 2 use only Postgres. Auth
is a Milestone 3 task (SPEC §7), and the app never calls PostgREST. The extra containers cost
several GB of images and a few GB of RAM on a laptop, and they add start-up time and failure
points without exercising any of our code.

## Options considered
1. **Keep `supabase start`**: matches hosted Supabase fully, but it is heavy and unused until M3.
2. **`supabase start -x <everything except Postgres>`**: works, but the exclude list is long
   and drifts as the CLI adds services.
3. **`make up` = `db-up` + `migrate` + `docker compose up --build`**: starts only what the app
   uses, and re-applies pending migrations on every start.

## Decision
Option 3. When Supabase Auth is added in Milestone 3, `make up` switches back to
`supabase start`, excluding the services we still do not use, and a new record notes the change.

## Consequences
- `make up` starts Postgres, api and web, and nothing else. Verified: all pages return 200
  through the containers, and hot reload picks up new and edited files.
- Local Studio is not available by default; `pnpm exec supabase start` still works for
  anyone who wants it.
- Stop the local stack with `make down` when it isn't needed.
