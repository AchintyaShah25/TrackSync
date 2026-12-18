-- Milestone 4 slow-query review (test log 2026-12-18).
-- Standings look up each driver's latest team with a per-driver subquery on results, and
-- the chat stats queries (driver season, head to head, wins) filter results by driver.
-- results had only its primary key (event_id, session, driver_id), so each lookup scanned
-- the whole table: 31 scans per season page. Small today, about 5x larger once 2008-2022
-- are loaded (decision 0039).
create index if not exists results_driver_event_idx on public.results (driver_id, event_id);
