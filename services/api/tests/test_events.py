import pytest

pytestmark = pytest.mark.db


async def test_get_event_lists_drivers_in_finishing_order_with_team_colors(client):
    """GET /events/{id} returns the event, its drivers (race order) and available sessions.

    Why: chart selectors are built from this list, colored by team.
    """
    r = await client.get("/events/202416")
    assert r.status_code == 200
    e = r.json()
    assert e["name"] == "Italian Grand Prix"
    assert [d["code"] for d in e["drivers"]] == ["LEC", "NOR"]
    assert e["drivers"][0]["color_hex"] == "#E80020"
    assert e["data_sessions"] == ["Q", "R"] and e["trace_sessions"] == ["Q"]
    assert e["total_laps"] == 5


async def test_get_event_not_found(client):
    """Unknown event ids are 404 on every event route.

    Why: shareable URLs can point at events that do not exist.
    """
    for path in ("", "/results", "/laps", "/lapchart", "/stints", "/traces?drivers=VER"):
        assert (await client.get(f"/events/999901{path}")).status_code == 404, path


async def test_results_by_session(client):
    """GET /events/{id}/results returns classified order for the chosen session.

    Why: the race page shows race and qualifying results.
    """
    race = (await client.get("/events/202416/results")).json()
    assert [(r["position"], r["driver"]["id"]) for r in race] == [(1, "leclerc"), (3, "norris")]
    assert race[0]["time_ms"] == 4480727
    assert (race[0]["laps"], race[1]["laps"]) == (53, 52)  # lapped cars are shown by laps
    quali = (await client.get("/events/202416/results?session=Q")).json()
    assert quali[0]["driver"]["code"] == "NOR"
    assert (await client.get("/events/202416/results?session=S")).json() == []
    assert (await client.get("/events/202416/results?session=X")).status_code == 422


async def test_laps_paginate_with_keyset_cursor_and_filter(client):
    """GET /events/{id}/laps pages by (driver, lap) and filters by driver.

    Why: SPEC requires paginated lists to keep responses small on the free API.
    """
    p1 = (await client.get("/events/202416/laps?limit=4")).json()
    assert len(p1["items"]) == 4 and p1["next_cursor"] == "leclerc:4"
    p2 = (await client.get(f"/events/202416/laps?limit=4&cursor={p1['next_cursor']}")).json()
    assert p2["items"][0]["driver_id"] == "leclerc" and p2["items"][0]["lap"] == 5
    rest = (await client.get("/events/202416/laps?limit=100&cursor=leclerc:5")).json()
    assert len(rest["items"]) == 5 and rest["next_cursor"] is None
    only = (await client.get("/events/202416/laps?drivers=norris")).json()
    assert {lap["driver_id"] for lap in only["items"]} == {"norris"}
    assert only["items"][1]["pit_in"] is True and only["items"][2]["pit_out"] is True


async def test_laps_validation(client):
    """Bad limits, sessions and cursors are rejected with 422.

    Why: the cursor is user-supplied via shareable URLs.
    """
    assert (await client.get("/events/202416/laps?limit=0")).status_code == 422
    assert (await client.get("/events/202416/laps?limit=5000")).status_code == 422
    assert (await client.get("/events/202416/laps?session=Q")).status_code == 422
    assert (await client.get("/events/202416/laps?cursor=nonsense")).status_code == 422


async def test_stints_return_strategy_in_finishing_order(client):
    """GET /events/{id}/stints returns stints, total laps and drivers in finishing order.

    Why: the tire strategy timeline renders rows top-to-bottom in finishing order.
    """
    s = (await client.get("/events/202416/stints")).json()
    assert s["total_laps"] == 5
    assert [d["id"] for d in s["drivers"]] == ["leclerc", "norris"]
    assert s["finish_position"] == {"leclerc": 1, "norris": 3}
    assert [(x["compound"], x["start_lap"], x["end_lap"]) for x in s["stints"][:2]] == [
        ("MEDIUM", 1, 2),
        ("HARD", 3, 5),
    ]


async def test_stints_empty_for_session_without_data(client):
    """A sprint request on a conventional weekend returns an empty strategy.

    Why: the UI shows an empty state rather than an error.
    """
    s = (await client.get("/events/202416/stints?session=S")).json()
    assert s["stints"] == [] and s["drivers"] == [] and s["total_laps"] == 0


async def test_traces_by_driver_code(client):
    """GET /events/{id}/traces?drivers=NOR,LEC returns columnar traces in request order.

    Why: the telemetry comparison URL uses driver codes, and order sets series colors.
    """
    r = await client.get("/events/202416/traces?drivers=nor,LEC&session=Q")
    assert r.status_code == 200
    t = r.json()
    assert t["circuit_id"] == "monza"
    assert [x["driver"]["code"] for x in t["traces"]] == ["NOR", "LEC"]
    assert t["traces"][0]["points"]["speed"] == [300, 310, 320]


async def test_traces_validation_and_unknown_codes(client):
    """Traces need 1-3 driver codes; unknown codes are ignored, not errors.

    Why: caps response size (bandwidth budget) while keeping old shared URLs working.
    """
    assert (await client.get("/events/202416/traces")).status_code == 422
    assert (await client.get("/events/202416/traces?drivers=")).status_code == 422
    four = "/events/202416/traces?drivers=VER,NOR,LEC,PIA"
    assert (await client.get(four)).status_code == 422
    t = (await client.get("/events/202416/traces?drivers=VER")).json()
    assert t["traces"] == []
    r = (await client.get("/events/202416/traces?drivers=NOR&session=R")).json()
    assert r["traces"] == []


async def test_availability_flags_match_each_era(client):
    """Event detail says which views a race can fill: 2024 full, 2012 laps+stops, 2009 laps.

    Why: the web hides tabs from these flags (decision 0046); a wrong flag shows an empty
    tab or hides real data.
    """
    full = (await client.get("/events/202416")).json()["availability"]
    assert full == {"laps": True, "positions": True, "stints": True, "compounds": True,
                    "pit_stops": True, "traces": True, "forecast": False}  # fmt: skip
    jolpica = (await client.get("/events/201220")).json()["availability"]
    assert jolpica == {"laps": True, "positions": True, "stints": True, "compounds": False,
                       "pit_stops": True, "traces": False, "forecast": False}  # fmt: skip
    old = (await client.get("/events/200917")).json()["availability"]
    assert old["laps"] and old["positions"]
    assert not (old["stints"] or old["pit_stops"] or old["compounds"] or old["traces"])
    future = (await client.get("/events/202422")).json()["availability"]
    assert not any(future.values())


async def test_lapchart_is_columnar_in_finishing_order_with_grid_and_pits(client):
    """GET /events/{id}/lapchart gives per-driver columns, the grid as lap 0, and in-laps.

    Why: this one small payload drives the position and lap-time charts for every season.
    """
    r = await client.get("/events/201220/lapchart")
    assert r.status_code == 200
    body = r.json()
    assert body["total_laps"] == 4
    assert [d["code"] for d in body["drivers"]] == ["BUT", "ALO"]
    but, alo = body["series"]
    assert but["driver_id"] == "button" and but["grid"] == 2
    assert but["laps"] == [1, 2, 3, 4] and but["positions"] == [1, 1, 2, 1]
    assert but["pit_laps"] == [2] and alo["pit_laps"] == []
    assert alo["grid"] == 7 and alo["lap_time_ms"][0] == 91000


async def test_lapchart_retirements_last_and_pit_lane_start_has_no_grid(client):
    """A retired driver sorts after finishers; grid 0 (pit-lane start) becomes null.

    Why: the chart must not draw a pit-lane starter from "P0" at the top of the chart.
    """
    body = (await client.get("/events/200917/lapchart")).json()
    assert [s["driver_id"] for s in body["series"]] == ["button", "alonso"]
    assert body["series"][1]["grid"] is None and body["series"][1]["laps"] == [1, 2]


async def test_lapchart_empty_and_validation(client):
    """A race without laps returns empty series; qualifying is not a lap-chart session.

    Why: the Laps tab shows an empty state rather than crashing for unraced events.
    """
    body = (await client.get("/events/202422/lapchart")).json()
    assert body["series"] == [] and body["total_laps"] == 0
    assert (await client.get("/events/201220/lapchart?session=Q")).status_code == 422
