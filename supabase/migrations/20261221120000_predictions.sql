-- Race prediction leaderboard (decision 0053): players with public nicknames, and one
-- podium + fastest-lap prediction per player per race. Scores are computed when read.
--
-- Writes go only through the API (service role), which checks the lock, the entry list and
-- nickname moderation. Signed-in users can read their own rows; they cannot insert or
-- update directly through Supabase's REST API, so none of those checks can be skipped.

create table public.players (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  nickname      text not null check (char_length(nickname) between 3 and 20),
  nickname_key  text not null unique,           -- lower-case, for case-insensitive uniqueness
  hidden        boolean not null default false, -- owner backstop: drops the player from boards
  created_at    timestamptz not null default now()
);

create table public.predictions (
  user_id      uuid not null references public.players (user_id) on delete cascade,
  event_id     integer not null references public.events (id) on delete cascade,
  p1           text not null references public.drivers (id),
  p2           text not null references public.drivers (id),
  p3           text not null references public.drivers (id),
  fastest_lap  text not null references public.drivers (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (user_id, event_id),
  check (p1 <> p2 and p1 <> p3 and p2 <> p3)
);
create index predictions_event_idx on public.predictions (event_id);

-- Defence in depth: no prediction can be written once the race has started, or for a race
-- without a start time, whoever writes it.
create function public.predictions_before_lights_out() returns trigger
language plpgsql set search_path = '' as $$
declare
  starts timestamptz;
begin
  select race_start_utc into starts from public.events where id = new.event_id;
  if starts is null or starts <= now() then
    raise exception 'predictions are closed for event %', new.event_id
      using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger predictions_before_lights_out
  before insert or update on public.predictions
  for each row execute function public.predictions_before_lights_out();

-- ---------------------------------------------------------------- row-level security

alter table public.players enable row level security;
alter table public.predictions enable row level security;

create policy "own player row" on public.players
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "own predictions" on public.predictions
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.players, public.predictions from anon, authenticated;
grant select on public.players, public.predictions to authenticated;
