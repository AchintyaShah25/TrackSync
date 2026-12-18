-- Minimal, hand-written API test data: one finished event (2024 R16, Monza) with two
-- drivers, one future event, and an empty season.
insert into seasons (year) values (2024), (2023);

insert into circuits (id, name, locality, country, length_m, rotation_deg, outline, corners) values
  ('monza', 'Autodromo Nazionale di Monza', 'Monza', 'Italy', 5755, 95,
   '{"x":[0,1,1,0],"y":[0,0,0.5,0.5]}',
   '[{"number":1,"letter":"","x":0.1,"y":0.0,"angle":10}]'),
  ('las_vegas', 'Las Vegas Strip Street Circuit', 'Las Vegas', 'USA', null, null, null, null);

insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc, sessions) values
  (202416, 2024, 16, 'monza', 'Italian Grand Prix', 'italian-grand-prix', 'conventional',
   '2024-09-01T13:00:00Z',
   '[{"code":"Q","name":"Qualifying","start_utc":"2024-08-31T14:00:00+00:00"},
     {"code":"R","name":"Race","start_utc":"2024-09-01T13:00:00+00:00"}]'),
  (202422, 2024, 22, 'las_vegas', 'Las Vegas Grand Prix', 'las-vegas-grand-prix', 'conventional',
   '2099-11-23T06:00:00Z', '[]');

insert into drivers (id, code, full_name, number) values
  ('leclerc', 'LEC', 'Charles Leclerc', 16),
  ('norris', 'NOR', 'Lando Norris', 4);

insert into teams (id, season, name, color_hex) values
  ('ferrari', 2024, 'Ferrari', '#E80020'),
  ('mclaren', 2024, 'McLaren', '#FF8000');

insert into driver_teams (driver_id, season, team_id) values
  ('leclerc', 2024, 'ferrari'), ('norris', 2024, 'mclaren');

insert into results (event_id, session, driver_id, team_id, position, grid, points, status, time_ms, laps) values
  (202416, 'R', 'leclerc', 'ferrari', 1, 4, 25, 'Finished', 4480727, 53),
  (202416, 'R', 'norris', 'mclaren', 3, 1, 16, 'Lapped', 4486880, 52),
  (202416, 'Q', 'norris', 'mclaren', 1, null, 0, null, 79327, null),
  (202416, 'Q', 'leclerc', 'ferrari', 4, null, 0, null, 79519, null);

insert into laps (event_id, session, driver_id, lap, lap_time_ms, compound, tyre_life, stint,
                  position, pit_in, pit_out, track_status, is_accurate)
select 202416, 'R', d, lap, 85000 + lap * 10, case when lap <= 2 then 'MEDIUM' else 'HARD' end,
       lap, case when lap <= 2 then 1 else 2 end, 1, lap = 2, lap = 3, '1', lap > 1 and lap not in (2, 3)
from unnest(array['leclerc', 'norris']) d, generate_series(1, 5) lap;

insert into stints (event_id, session, driver_id, stint, compound, start_lap, end_lap) values
  (202416, 'R', 'leclerc', 1, 'MEDIUM', 1, 2), (202416, 'R', 'leclerc', 2, 'HARD', 3, 5),
  (202416, 'R', 'norris', 1, 'MEDIUM', 1, 2), (202416, 'R', 'norris', 2, 'HARD', 3, 5);

insert into fastest_lap_traces (event_id, session, driver_id, lap, lap_time_ms, points) values
  (202416, 'Q', 'norris', 18, 79327,
   '{"d":[0,10,20],"speed":[300,310,320],"throttle":[100,100,100],"brake":[0,0,1],"gear":[7,8,8],"x":[0,0.5,1],"y":[0,0.2,0.4]}'),
  (202416, 'Q', 'leclerc', 17, 79519,
   '{"d":[0,10,20],"speed":[298,309,321],"throttle":[100,99,100],"brake":[0,0,1],"gear":[7,8,8],"x":[0,0.5,1],"y":[0,0.2,0.4]}');

insert into standings (season, kind, entity_id, position, points, wins, after_round) values
  (2024, 'driver', 'norris', 1, 100, 2, 16), (2024, 'driver', 'leclerc', 2, 90, 1, 16),
  (2024, 'constructor', 'mclaren', 1, 200, 3, 16), (2024, 'constructor', 'ferrari', 2, 180, 2, 16);

-- Seasons before 2023 come from Jolpica (decision 0045): lap times and positions, pit-stop
-- stints with no compound from 2011, nothing else. 2012 R20 has pits; 2009 R17 has none.
insert into seasons (year) values (2012), (2009);
insert into circuits (id, name, locality, country) values
  ('interlagos', 'Autódromo José Carlos Pace', 'São Paulo', 'Brazil'),
  ('yas_marina', 'Yas Marina Circuit', 'Abu Dhabi', 'UAE');
insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc, sessions) values
  (201220, 2012, 20, 'interlagos', 'Brazilian Grand Prix', 'brazilian-grand-prix', 'conventional',
   '2012-11-25T16:00:00Z', '[{"code":"R","name":"Race","start_utc":"2012-11-25T16:00:00+00:00"}]'),
  (200917, 2009, 17, 'yas_marina', 'Abu Dhabi Grand Prix', 'abu-dhabi-grand-prix', 'conventional',
   '2009-11-01T11:00:00Z', '[]');
insert into drivers (id, code, full_name, number) values
  ('button', 'BUT', 'Jenson Button', null),
  ('alonso', 'ALO', 'Fernando Alonso', null);
insert into teams (id, season, name, color_hex) values
  ('mclaren', 2012, 'McLaren', '#8C9196'), ('ferrari', 2012, 'Ferrari', '#F91536'),
  ('brawn', 2009, 'Brawn', '#9ACD32'), ('renault', 2009, 'Renault', '#FFD700');
insert into driver_teams (driver_id, season, team_id) values
  ('button', 2012, 'mclaren'), ('alonso', 2012, 'ferrari'),
  ('button', 2009, 'brawn'), ('alonso', 2009, 'renault');
insert into results (event_id, session, driver_id, team_id, position, grid, points, status, time_ms, laps) values
  (201220, 'R', 'button', 'mclaren', 1, 2, 25, 'Finished', 6120000, 4),
  (201220, 'R', 'alonso', 'ferrari', 2, 7, 18, 'Finished', 6122754, 4),
  (200917, 'R', 'button', 'brawn', 3, 5, 6, 'Finished', 5600000, 3),
  (200917, 'R', 'alonso', 'renault', null, 0, 0, 'Retired', null, 2);
-- Alonso climbs from 7th to 2nd; Button pits on lap 2 and drops to 2nd for a lap.
insert into laps (event_id, session, driver_id, lap, lap_time_ms, stint, position, pit_in, pit_out) values
  (201220, 'R', 'button', 1, 90000, 1, 1, false, false),
  (201220, 'R', 'button', 2, 95000, 1, 1, true, false),
  (201220, 'R', 'button', 3, 99000, 2, 2, false, true),
  (201220, 'R', 'button', 4, 89000, 2, 1, false, false),
  (201220, 'R', 'alonso', 1, 91000, 1, 3, false, false),
  (201220, 'R', 'alonso', 2, 90500, 1, 2, false, false),
  (201220, 'R', 'alonso', 3, 90400, 1, 1, false, false),
  (201220, 'R', 'alonso', 4, 90300, 1, 2, false, false),
  (200917, 'R', 'button', 1, 104000, null, 5, false, false),
  (200917, 'R', 'button', 2, 103000, null, 4, false, false),
  (200917, 'R', 'button', 3, 102500, null, 3, false, false),
  (200917, 'R', 'alonso', 1, 106000, null, 12, false, false),
  (200917, 'R', 'alonso', 2, 140000, null, 14, false, false);
insert into stints (event_id, session, driver_id, stint, compound, start_lap, end_lap) values
  (201220, 'R', 'button', 1, null, 1, 2), (201220, 'R', 'button', 2, null, 3, 4),
  (201220, 'R', 'alonso', 1, null, 1, 4);
