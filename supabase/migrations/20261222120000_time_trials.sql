-- Racing game time trials (decision 0054): each player's best lap per circuit, on the
-- all-time board ('all') and on a race week's board (the event id as text).
--
-- Like predictions (decision 0053), only the API writes, after checking the lap against
-- the game's physics; signed-in users can read their own rows and cannot write directly.
-- Only personal bests are kept, so the table grows by at most one row per player, circuit
-- and board.

create table public.time_trial_bests (
  user_id          uuid not null references public.players (user_id) on delete cascade,
  circuit_id       text not null references public.circuits (id) on delete cascade,
  board            text not null check (board = 'all' or board ~ '^[0-9]{6}$'),
  lap_ms           integer not null check (lap_ms between 10000 and 600000),
  gates            integer[] not null,          -- ms since the line at each of the 20 gates
  physics_version  smallint not null,           -- boards show only the current handling
  set_at           timestamptz not null default now(),
  primary key (user_id, circuit_id, board)
);
create index time_trial_bests_board_idx
  on public.time_trial_bests (circuit_id, board, physics_version, lap_ms);

alter table public.time_trial_bests enable row level security;
create policy "own laps" on public.time_trial_bests
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.time_trial_bests from anon, authenticated;
grant select on public.time_trial_bests to authenticated;
