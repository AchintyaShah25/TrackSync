-- Fan verdict (decision 0055): a driver of the day vote and a 1-5 race rating per signed-in
-- user per race, open from 2 hours to 72 hours after lights out. Only totals are shown, so
-- no nickname is needed.
--
-- Writes go only through the API (service role), which checks the window and the driver.
-- Signed-in users can read their own rows; they cannot insert or update directly through
-- Supabase's REST API, so none of those checks can be skipped.

create table public.race_votes (
  user_id     uuid not null references auth.users (id) on delete cascade,
  event_id    integer not null references public.events (id) on delete cascade,
  dotd        text references public.drivers (id),
  rating      smallint check (rating between 1 and 5),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (user_id, event_id),
  check (dotd is not null or rating is not null)
);
create index race_votes_event_idx on public.race_votes (event_id);

-- Defence in depth: no vote can be written outside the race's window, whoever writes it.
create function public.race_votes_in_window() returns trigger
language plpgsql set search_path = '' as $$
declare
  starts timestamptz;
begin
  select race_start_utc into starts from public.events where id = new.event_id;
  if starts is null
     or now() < starts + interval '2 hours'
     or now() >= starts + interval '72 hours' then
    raise exception 'voting is closed for event %', new.event_id
      using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger race_votes_in_window
  before insert or update on public.race_votes
  for each row execute function public.race_votes_in_window();

-- ---------------------------------------------------------------- row-level security

alter table public.race_votes enable row level security;

create policy "own votes" on public.race_votes
  for select to authenticated using ((select auth.uid()) = user_id);

revoke all on public.race_votes from anon, authenticated;
grant select on public.race_votes to authenticated;
