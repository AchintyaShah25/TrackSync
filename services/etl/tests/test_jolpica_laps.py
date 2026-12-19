"""Seasons before 2023: Jolpica laps and pit stops → laps and stints (decision 0045)."""

import itertools
from datetime import UTC, datetime

import pandas as pd
from tracksync_etl.pipeline import Pipeline
from tracksync_etl.transform import jolpica_laps

# Recorded from Jolpica: 2012 Brazilian GP (round 20) and 2008 Brazilian GP (round 18),
# laps of Alonso, Button, Hamilton, Massa and Vettel (plus Kubica in 2008).
LAPS_2012 = "jolpica_laps_2012_20_subset.json"
PITS_2012 = "jolpica_pits_2012_20_subset.json"
LAPS_2008 = "jolpica_laps_2008_18_subset.json"


def _laps_2012(fixture_json):
    return jolpica_laps.build_laps(
        event_id=201220,
        session="R",
        laps=fixture_json(LAPS_2012),
        pits=fixture_json(PITS_2012),
        has_pit_data=True,
    )


def test_pit_stops_mark_in_and_out_laps_and_number_the_stints(fixture_json):
    """A stop sets pit_in on its lap, pit_out on the next, and starts the next stint.

    Why: the lap-time chart hides pit laps and the strategy chart draws stints from these
    flags; an off-by-one would put every stop a lap early or late.
    """
    rows = _laps_2012(fixture_json)
    pits = fixture_json(PITS_2012)
    button = {r["lap"]: r for r in rows if r["driver_id"] == "button"}
    stops = sorted(p["lap"] for p in pits if p["driver_id"] == "button")
    assert stops, "fixture should contain Button's stops"
    first = stops[0]
    assert button[first]["pit_in"] and not button[first]["pit_out"]
    assert button[first + 1]["pit_out"] and not button[first + 1]["pit_in"]
    assert button[1]["stint"] == 1 and button[first]["stint"] == 1
    assert button[first + 1]["stint"] == 2
    assert button[max(button)]["stint"] == len(stops) + 1


def test_rows_carry_position_and_time_but_no_tyre_data(fixture_json):
    """Positions and lap times come through; compound, tyre life and status stay null.

    Why: the position chart needs every lap's position, and nothing may pretend a 2012
    lap has a tyre compound or a clean-lap flag that Jolpica doesn't provide.
    """
    rows = _laps_2012(fixture_json)
    assert all(r["position"] for r in rows)
    assert sum(1 for r in rows if r["lap_time_ms"]) == len(rows)
    assert {r["compound"] for r in rows} == {None}
    assert {r["tyre_life"] for r in rows} == {None}
    assert {r["track_status"] for r in rows} == {None}
    assert not any(r["is_accurate"] for r in rows)
    lap1 = {r["driver_id"]: r["position"] for r in rows if r["lap"] == 1}
    assert lap1["hamilton"] == 1 and lap1["button"] == 2  # Hamilton led lap 1


def test_stints_cover_every_lap_once_and_end_at_the_last_lap(fixture_json):
    """Derived stints are contiguous, start at lap 1 and end at the driver's last lap.

    Why: the strategy chart draws one bar per stint; gaps or overlaps would show as
    phantom stops or missing laps.
    """
    rows = _laps_2012(fixture_json)
    stints = jolpica_laps.build_stints(
        event_id=201220, session="R", lap_rows=rows, pits=fixture_json(PITS_2012)
    )
    assert {s["compound"] for s in stints} == {None}
    for driver in {r["driver_id"] for r in rows}:
        mine = sorted((s for s in stints if s["driver_id"] == driver), key=lambda s: s["stint"])
        last = max(r["lap"] for r in rows if r["driver_id"] == driver)
        assert mine[0]["start_lap"] == 1 and mine[-1]["end_lap"] == last
        for a, b in itertools.pairwise(mine):
            assert b["start_lap"] == a["end_lap"] + 1
        assert [s["stint"] for s in mine] == list(range(1, len(mine) + 1))


def test_a_stop_on_the_last_lap_does_not_open_an_empty_stint():
    """A driver who retires in the pits keeps one stint ending at their last lap.

    Why: a stop on (or after) the final lap has no laps after it; an extra stint would
    break the end_lap >= start_lap check and the strategy chart.
    """
    laps = [{"driver_id": "x", "lap": n, "position": 5, "lap_time_ms": 90000} for n in (1, 2, 3)]
    pits = [{"driver_id": "x", "stop": 1, "lap": 3}]
    rows = jolpica_laps.build_laps(event_id=1, session="R", laps=laps, pits=pits, has_pit_data=True)
    stints = jolpica_laps.build_stints(event_id=1, session="R", lap_rows=rows, pits=pits)
    assert [(s["start_lap"], s["end_lap"]) for s in stints] == [(1, 3)]


def test_seasons_without_pit_data_get_no_stint_numbers(fixture_json):
    """Before 2011 Jolpica has no pit stops, so stint stays null and no pit flags are set.

    Why: claiming a one-stint race for every 2008 driver would be wrong; the UI hides the
    strategy tab instead.
    """
    rows = jolpica_laps.build_laps(
        event_id=200818, session="R", laps=fixture_json(LAPS_2008), pits=[], has_pit_data=False
    )
    assert rows and {r["stint"] for r in rows} == {None}
    assert not any(r["pit_in"] or r["pit_out"] for r in rows)


# ---------------------------------------------------------------- pipeline branch


def _results_frame(drivers: list[tuple[str, str, str]]) -> pd.DataFrame:
    rows = []
    for pos, (driver_id, team_id, team_name) in enumerate(drivers, start=1):
        rows.append(
            {
                "driverId": driver_id, "constructorId": team_id, "constructorName": team_name,
                "givenName": driver_id.title(), "familyName": driver_id.title(),
                "driverCode": driver_id[:3].upper(), "driverNumber": None, "number": pos,
                "position": pos, "positionText": str(pos), "grid": pos, "points": 0.0,
                "status": "Finished", "totalRaceTimeMillis": None, "laps": 71,
            }
        )  # fmt: skip
    return pd.DataFrame(rows)


class OldJolpica:
    def __init__(self, load_json, season):
        self.load_json, self.season = load_json, season
        self.pit_calls = 0

    def race_results(self, season, rnd):
        return _results_frame(
            [
                ("button", "mclaren", "McLaren"),
                ("alonso", "ferrari", "Ferrari"),
                ("massa", "ferrari", "Ferrari"),
                ("vettel", "red_bull", "Red Bull"),
                ("hamilton", "mclaren", "McLaren"),
            ]
        )

    def qualifying_results(self, season, rnd):
        return pd.DataFrame()

    def lap_times(self, season, rnd):
        return self.load_json(LAPS_2012 if season == 2012 else LAPS_2008)

    def pit_stops(self, season, rnd):
        self.pit_calls += 1
        return self.load_json(PITS_2012)


class NoOpenF1:
    requests_made = 0

    def get(self, *a, **k):
        raise AssertionError("OpenF1 must not be called for seasons before 2023")


def _event(season, rnd):
    return {
        "id": season * 100 + rnd, "season": season, "round": rnd, "name": "Brazilian GP",
        "format": "conventional", "circuit_id": "interlagos",
        "race_start_utc": datetime(season, 11, 25, 16, tzinfo=UTC),
    }  # fmt: skip


def test_old_seasons_load_jolpica_laps_and_never_call_openf1(fixture_json):
    """A 2012 race gets laps and stints from Jolpica, no traces, and no OpenF1 calls.

    Why: OpenF1 has nothing before 2023, so asking it only adds "no meeting" noise and
    wasted requests across a 294-race backfill.
    """
    jol = OldJolpica(fixture_json, 2012)
    report = Pipeline(None, NoOpenF1(), jolpica_source=jol).ingest_event(_event(2012, 20))
    assert report.counts["laps"] == len(fixture_json(LAPS_2012))
    assert report.counts["stints"] > 5
    assert report.counts["fastest_lap_traces"] == 0
    assert report.skipped == []


def test_pre_2011_races_skip_the_pit_stop_request(fixture_json):
    """2008 loads laps but asks Jolpica for no pit stops and writes no stints.

    Why: Jolpica has no stops before 2011; the request would waste rate-limited calls.
    """
    jol = OldJolpica(fixture_json, 2008)
    report = Pipeline(None, NoOpenF1(), jolpica_source=jol).ingest_event(_event(2008, 18))
    assert jol.pit_calls == 0
    assert report.counts["laps"] > 0 and report.counts["stints"] == 0


def test_phantom_laps_without_a_position_are_dropped(fixture_json):
    """A Jolpica lap row with no position is skipped; real rows keep position and time.

    Why: Jolpica lists stray laps after a retirement (2018 Monza: Hartley, out on lap 1, on
    lap 6). FastF1's DataFrame parser crashed on them, failing the 2018 Italian and US GPs
    in the backfill, and keeping them would draw laps nobody drove.
    """
    from tracksync_etl.sources.jolpica import parse_lap_times

    rows = parse_lap_times(fixture_json("jolpica_raw_laps_2018_14_subset.json"))
    assert {r["driver_id"] for r in rows} == {"raikkonen", "hamilton"}
    assert rows[0] == {"driver_id": "raikkonen", "lap": 7, "position": 1, "lap_time_ms": 84538}


def test_lap_time_text_parses_minutes_seconds_and_hours():
    """'1:27.009' → 87009 ms; seconds-only and hour forms work; missing or garbled → None.

    Why: lap times now come as raw text, and a bad value should blank one lap, not fail
    a whole race.
    """
    from tracksync_etl.sources.jolpica import lap_time_ms

    assert lap_time_ms("1:27.009") == 87009
    assert lap_time_ms("59.5") == 59500
    assert lap_time_ms("1:02:03.4") == 3723400
    assert lap_time_ms(None) is None and lap_time_ms("") is None and lap_time_ms("x:1") is None


def test_raw_pit_stops_parse_and_skip_incomplete_rows():
    """Raw pit-stop rows become {driver_id, stop, lap}; a row missing its lap is skipped.

    Why: pit stops are parsed from raw JSON too, so a gap in Jolpica's data must not fail
    the race either.
    """
    from tracksync_etl.sources.jolpica import parse_pit_stops

    races = [
        {"PitStops": [{"driverId": "vettel", "stop": "1", "lap": "19", "duration": "22.1"}]},
        {"PitStops": [{"driverId": "vettel", "stop": "2"}]},
    ]
    assert parse_pit_stops(races) == [{"driver_id": "vettel", "stop": 1, "lap": 19}]
