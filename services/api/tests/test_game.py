"""Racing game data (decision 0054): playable circuits, track geometry, the pole-lap ghost."""

import math

import psycopg
import pytest
from app.services.game import gate_fractions, ghost_times, oriented, perimeter

from .conftest import SEED

pytestmark = pytest.mark.db

# A 100 x 50 rectangle (outline units), stored clockwise, so against the pole lap, which
# starts at (0.5, 0) heading towards +x. Official length 3000 m: 10 m per unit.
SQUARE = {"x": [0.0, 0.0, 100.0, 100.0], "y": [0.0, 50.0, 50.0, 0.0]}
GAME_SEED = """
insert into circuits (id, name, locality, country, length_m, outline, corners) values
  ('boxville', 'Boxville Ring', 'Box', 'Nowhere', 3000,
   '{"x":[0,0,100,100],"y":[0,50,50,0]}', '[{"number":1,"letter":"","x":100,"y":0,"angle":0}]');
insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc) values
  (202430, 2024, 30, 'boxville', 'Box Grand Prix', 'box-grand-prix', 'conventional',
   '2024-12-01T12:00:00Z');
insert into results (event_id, session, driver_id, team_id, position, points) values
  (202430, 'Q', 'norris', 'mclaren', 1, 0), (202430, 'Q', 'leclerc', 'ferrari', 2, 0);
insert into fastest_lap_traces (event_id, session, driver_id, lap, lap_time_ms, points) values
  (202430, 'Q', 'norris', 9, 60000,
   '{"d":[0,1000,2000,3000],"speed":[180,180,180,180],"throttle":[1,1,1,1],"brake":[0,0,0,0],
     "gear":[8,8,8,8],"x":[1,99,100,0],"y":[0,0,50,50]}'),
  (202430, 'Q', 'leclerc', 7, 60100,
   '{"d":[0,3000],"speed":[180,180],"throttle":[1,1],"brake":[0,0],"gear":[8,8],
     "x":[1,99],"y":[0,0]}');
"""


@pytest.fixture(scope="module")
async def game_client(fresh_database):
    import httpx
    from app.config import Settings
    from app.main import create_app

    url = fresh_database("tracksync_test_game")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(SEED.read_text())
        conn.execute(GAME_SEED)
    app = create_app(Settings(database_url=url, web_origin="http://localhost:3000"))
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c


async def test_only_circuits_with_an_outline_and_a_pole_lap_are_playable(game_client):
    """Monza (seed: outline, qualifying traces) and Boxville play; Las Vegas (no outline) and
    Interlagos (no qualifying trace) don't. The pole is the fastest qualifying lap.

    Why: the picker must not offer a circuit the game can't draw or race a ghost on.
    """
    r = await game_client.get("/game/circuits")
    assert r.status_code == 200 and r.headers["cache-control"].startswith("public")
    by_id = {c["id"]: c for c in r.json()}
    assert set(by_id) == {"boxville", "monza"}
    box = by_id["boxville"]
    assert box["pole"]["driver"]["code"] == "NOR" and box["pole"]["lap_time_ms"] == 60000
    assert len(box["outline"]) == 4 and box["length_m"] == 3000


async def test_track_is_in_metres_starts_at_the_line_and_runs_in_driving_order(game_client):
    """The rectangle scales to 3000 m, starts at the corner nearest the pole lap's first
    point and is reversed to match the lap's direction; gates and ghost times line up.

    Why: the game measures laps along this centerline (decision 0054); a reversed or
    unscaled track would make every lap and gate time wrong.
    """
    r = await game_client.get("/game/circuits/boxville")
    assert r.status_code == 200
    t = r.json()
    assert t["width_m"] == 15 and t["length_m"] == 3000
    assert (t["x"], t["y"]) == ([0, 1000, 1000, 0], [0, 0, 500, 500])  # (0,0) then +x
    assert math.isclose(perimeter(t["x"], t["y"]), 3000)
    assert len(t["gates"]) == 20 and t["gates"][0] == 0.025 and t["gates"][-1] == 0.975
    # Constant speed: the ghost's elapsed time is proportional to distance.
    assert t["ghost_gate_ms"][0] == 1500 and t["ghost_gate_ms"][-1] == 58500
    g = t["ghost"]
    assert g["t"][0] == 0 and g["t"][-1] == 1 and g["x"][0] == 10  # 1 unit = 10 m
    assert t["corners"] == [{"number": 1, "letter": "", "x": 1000, "y": 0}]
    assert t["physics"]["version"] >= 1 and t["physics"]["top_speed"] > 80
    # Four points carry no curvature the car is limited by, so the ideal lap is flat out:
    # 3000 m at top speed. Real outlines have 400 points (test below covers corners).
    assert t["ideal_lap_ms"] == round(3000 / t["physics"]["top_speed"] * 1000)
    assert t["brake_points"] == []  # four corner points: nothing slows the ideal lap
    assert (await game_client.get("/game/circuits/las_vegas")).status_code == 404
    assert (await game_client.get("/game/circuits/BAD!")).status_code == 422


def test_geometry_helpers():
    """Orientation keeps the start, reverses when needed; ghost times interpolate.

    Why: these run on every circuit; an off-by-one would shift the start line.
    """
    x, y = SQUARE["x"], SQUARE["y"]
    fwd = oriented(x, y, 1, 1, 1, 49)  # at (0, 0) heading +y: the stored order fits
    assert fwd == ([0.0, 0.0, 100.0, 100.0], [0.0, 50.0, 50.0, 0.0])
    rev = oriented(x, y, 1, 0, 99, 0)  # at (0, 0) heading +x: reversed after the start
    assert rev == ([0.0, 100.0, 100.0, 0.0], [0.0, 0.0, 50.0, 50.0])
    start = oriented(x, y, 99, 49, 99, 1)  # nearest (100, 50), heading -y towards (100, 0)
    assert start == ([100.0, 100.0, 0.0, 0.0], [50.0, 0.0, 0.0, 50.0])
    assert gate_fractions(4) == [0.125, 0.375, 0.625, 0.875]
    # distance shares 0, 0.25, 1: halfway is a third of the way from t=0.5 to t=1
    assert ghost_times([0, 100, 400], [0, 0.5, 1], 1000, [0.25, 0.5]) == [500, 667]


def test_ideal_lap_is_slower_in_tighter_corners():
    """The theoretical best lap grows with corner tightness and never beats flat out.

    Why: the time-trial checks reject laps faster than this; it must be a true lower bound.
    """
    from app.services.game_physics import PHYSICS, ideal_gate_times

    def circle(r, n=200):
        return (
            [r * math.cos(2 * math.pi * i / n) for i in range(n)],
            [r * math.sin(2 * math.pi * i / n) for i in range(n)],
        )

    small, gates = ideal_gate_times(*circle(100), [0.25, 0.5, 0.75])
    big, _ = ideal_gate_times(*circle(1000), [0.5])
    assert small / (2 * math.pi * 100) > big / (2 * math.pi * 1000)  # slower per metre
    from app.services.game import perimeter

    assert big >= perimeter(*circle(1000)) / PHYSICS["top_speed"] - 1e-9  # never beats flat out
    assert gates[0] < gates[1] < gates[2] < small


def test_brake_points_mark_big_corners_on_their_outside():
    """A long straight into a tight left hairpin gets one marker before the hairpin, on the
    right (the outside); a big constant circle and a gentle bend get none.

    Why: the game draws trackside boards from these (decision 0058); a marker after the
    corner, on the inside, or on a flat-out bend would teach players the wrong braking.
    """
    from app.services.game_physics import brake_points

    # Anticlockwise loop: 2 km straight along +x, a 15 m-radius hairpin (a left turn), back
    # along -x, and another hairpin home. Points every ~10 m on the straights.
    xs, ys = [], []
    for i in range(200):
        xs.append(i * 10.0)
        ys.append(0.0)
    for k in range(1, 20):
        a = -math.pi / 2 + math.pi * k / 20
        xs.append(2000 + 15 * math.cos(a))
        ys.append(15 + 15 * math.sin(a))
    for i in range(200):
        xs.append(2000 - i * 10.0)
        ys.append(30.0)
    for k in range(1, 20):
        a = math.pi / 2 + math.pi * k / 20
        xs.append(15 * math.cos(a))  # the far end turns left too
        ys.append(15 + 15 * math.sin(a))
    points = brake_points(xs, ys)
    near = [b for b in points if 1500 < b["distance_m"] < 2000]
    assert len(near) == 1 and near[0]["side"] == "right"
    assert all(b["distance_m"] < 2000 or b["distance_m"] > 2047 for b in points)  # not inside

    def circle(r, n=300):
        return (
            [r * math.cos(2 * math.pi * i / n) for i in range(n)],
            [r * math.sin(2 * math.pi * i / n) for i in range(n)],
        )

    assert brake_points(*circle(100)) == []  # constant speed: nothing to brake for
    assert brake_points(*circle(3000)) == []


def test_physics_version_two_is_faster_but_still_a_lower_bound():
    """Version 2 (decision 0058): more traction and less drag than version 1, so the ideal
    lap on a stop-start track is faster, and it still never beats flat out.

    Why: the boards keep laps per physics version, and the plausibility floors rely on the
    ideal lap being a true lower bound.
    """
    from app.services.game_physics import PHYSICS, PHYSICS_VERSION, ideal_profile

    assert PHYSICS_VERSION == 2 and PHYSICS["version"] == 2
    v1 = {**PHYSICS, "accel_max": 11.0, "top_speed": 92.0, "drag": 0.0014}
    corners = [(0, 0), (500, 0), (500, 500), (0, 500)]
    xs, ys = [], []
    for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1], strict=True):
        for k in range(50):  # 10 m spacing, sharp 90-degree corners
            xs.append(ax + (bx - ax) * k / 50)
            ys.append(ay + (by - ay) * k / 50)
    t2 = ideal_profile(xs, ys)[1][-1]
    t1 = ideal_profile(xs, ys, v1)[1][-1]
    assert t2 < t1
    assert t2 >= 2000 / PHYSICS["top_speed"]
