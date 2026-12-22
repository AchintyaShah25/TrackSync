"""Racing game time trials (decision 0054): lap checks, personal bests, boards, race weeks."""

import json
import uuid

import httpx
import psycopg
import pytest
from app.auth import AuthVerifier
from app.config import Settings
from app.main import create_app
from app.schemas.time_trials import LapIn
from app.services import time_trials
from app.services.game_physics import PHYSICS_VERSION

from .conftest import SEED
from .test_game import GAME_SEED

pytestmark = pytest.mark.db

A, B, C, E = (str(uuid.uuid4()) for _ in range(4))
TOKENS = {f"Bearer token-{k}": v for k, v in zip("abce", (A, B, C, E), strict=True)}
H = {k: {"Authorization": f"Bearer token-{k}"} for k in "abce"}

# Boxville (from test_game) is a 3000 m rectangle: its ideal lap is flat out, 32.6 s, and
# each of the 21 sections is in proportion. A 36 s lap with even gates is plausible.
PLAYERS = """
insert into players (user_id, nickname, nickname_key, hidden) values
  (%s, 'Alpha Ace', 'alpha ace', false), (%s, 'Bravo Bolt', 'bravo bolt', false),
  (%s, 'Charlie Hidden', 'charlie hidden', true), (%s, 'Echo Eager', 'echo eager', false)
"""


def lap(ms: int, gates: list[int] | None = None, version: int = PHYSICS_VERSION) -> dict:
    step = ms / 20
    return {
        "circuit_id": "boxville",
        "lap_ms": ms,
        "gates": gates or [round(step * (k + 0.5)) for k in range(20)],
        "physics_version": version,
    }


@pytest.fixture(scope="module")
def tt_db(fresh_database) -> str:
    url = fresh_database("tracksync_test_time_trials")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(SEED.read_text())
        conn.execute(GAME_SEED)
        conn.execute("insert into auth.users (id) values (%s), (%s), (%s), (%s)", (A, B, C, E))
        conn.execute(PLAYERS, (A, B, C, E))
    return url


@pytest.fixture(scope="module")
async def tt(tt_db):
    app = create_app(Settings(database_url=tt_db, web_origin="http://localhost:3000"))
    async with app.router.lifespan_context(app):

        def auth_server(url, headers, timeout):
            uid = TOKENS.get(headers["Authorization"])
            return (200, f'{{"id": "{uid}"}}'.encode()) if uid else (401, b"{}")

        app.state.auth = AuthVerifier("https://auth.test", "anon", transport=auth_server)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield app, c


def test_plausibility_checks():
    """Gates must rise inside the lap; neither the lap nor any section may beat the physics.

    Why: the owner chose checkpoints plus plausibility (decision 0054). Floors come from
    the game's own best possible lap, not the real pole, which can be a wet-weather time.
    """
    ideal_lap = 30.0
    ideal_gates = [ideal_lap * (k + 0.5) / 20 for k in range(20)]
    time_trials.check_lap(LapIn(**lap(36000)), ideal_lap, ideal_gates)
    with pytest.raises(time_trials.LapError, match="faster than the car"):
        time_trials.check_lap(LapIn(**lap(27000)), ideal_lap, ideal_gates)  # 90% of ideal
    bunched = lap(36000)["gates"]
    bunched[10] = bunched[9] + 100  # a 0.1 s section where the car needs 1.5 s
    with pytest.raises(time_trials.LapError, match="section"):
        time_trials.check_lap(LapIn(**{**lap(36000), "gates": bunched}), ideal_lap, ideal_gates)
    backwards = lap(36000)["gates"]
    backwards[3], backwards[4] = backwards[4], backwards[3]
    with pytest.raises(time_trials.LapError, match="rise"):
        time_trials.check_lap(LapIn(**{**lap(36000), "gates": backwards}), ideal_lap, ideal_gates)
    assert len(time_trials.sections(36000, lap(36000)["gates"])) == 21


async def test_lap_rules_through_the_api(tt):
    """401 without a token, 409 for an old game version or no nickname, 404 for an unknown
    circuit, 422 for a forged lap; a real lap saves and ranks.

    Why: these checks are the only gate in front of the public boards.
    """
    _, c = tt
    assert (await c.post("/me/laps", json=lap(36000))).status_code == 401
    old = await c.post("/me/laps", json=lap(36000, version=PHYSICS_VERSION + 1), headers=H["a"])
    assert old.status_code == 409 and "Refresh" in old.json()["detail"]
    nowhere = await c.post("/me/laps", json={**lap(36000), "circuit_id": "nowhere"}, headers=H["a"])
    assert nowhere.status_code == 404
    forged = await c.post("/me/laps", json=lap(20000), headers=H["a"])
    assert forged.status_code == 422
    r = await c.post("/me/laps", json=lap(36000), headers=H["a"])
    assert r.status_code == 200 and r.headers["cache-control"] == "private, no-store"
    assert r.json() == {
        "improved": True,
        "best_ms": 36000,
        "rank": 1,
        "race_week": None,
        "week_improved": False,
        "week_best_ms": None,
        "week_rank": None,
    }


async def test_only_personal_bests_are_kept_and_hidden_players_drop_off(tt):
    """A slower lap leaves the best alone; a faster one replaces it; ties share a rank;
    a hidden player is never shown.

    Why: one row per player keeps the table small and the board honest.
    """
    _, c = tt
    slower = (await c.post("/me/laps", json=lap(37000), headers=H["a"])).json()
    assert slower["improved"] is False and slower["best_ms"] == 36000
    assert (await c.post("/me/laps", json=lap(36000), headers=H["b"])).json()["rank"] == 1  # tie
    assert (await c.post("/me/laps", json=lap(35000), headers=H["c"])).json()["rank"] == 1  # hidden
    faster = (await c.post("/me/laps", json=lap(35500), headers=H["a"])).json()
    assert faster["improved"] is True and faster["best_ms"] == 35500
    board = (await c.get("/game/circuits/boxville/boards")).json()
    assert [(r["rank"], r["nickname"], r["lap_ms"]) for r in board["all_time"]["rows"]] == [
        (1, "Alpha Ace", 35500),
        (2, "Bravo Bolt", 36000),
    ]
    assert board["race_week"] is None and board["race_week_board"] is None
    mine = (await c.get("/me/laps", headers=H["a"])).json()
    assert [(m["circuit_id"], m["board"], m["lap_ms"]) for m in mine] == [
        ("boxville", "all", 35500)
    ]


async def test_race_week_board_opens_freezes_and_enters_the_hall_of_fame(tt, tt_db):
    """A race at the circuit within 7 days opens a week board; after the race (+3 h) it
    freezes, and its fastest lap enters the hall of fame.

    Why: the owner kept the spec's race-week event alongside the all-time boards.
    """
    _, c = tt
    with psycopg.connect(tt_db, autocommit=True) as conn:
        conn.execute(
            "insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc)"
            " values (202431, 2024, 31, 'boxville', 'Box Night Race', 'box-night-race',"
            " 'conventional', now() + interval '2 days')"
        )
    circuits = {x["id"]: x for x in (await c.get("/game/circuits")).json()}
    assert circuits["boxville"]["race_week"]["event_id"] == 202431
    assert circuits["boxville"]["race_week"]["open"] is True
    saved = (await c.post("/me/laps", json=lap(36500), headers=H["b"])).json()
    assert saved["week_improved"] is True and saved["week_rank"] == 1
    assert saved["improved"] is False  # 36.5 s is slower than Bravo's all-time 36.0 s
    open_board = (await c.get("/game/circuits/boxville/boards")).json()
    assert open_board["race_week"]["open"] is True
    assert [r["nickname"] for r in open_board["race_week_board"]["rows"]] == ["Bravo Bolt"]
    with psycopg.connect(tt_db, autocommit=True) as conn:  # the race has been and gone
        conn.execute(
            "update events set race_start_utc = now() - interval '4 hours' where id = 202431"
        )
    # Charlie (hidden, so never on a board) has laps to spare; Alpha used this minute's six.
    late = (await c.post("/me/laps", json=lap(35800), headers=H["c"])).json()
    assert late["race_week"] is None and late["week_rank"] is None  # frozen: not counted
    frozen = (await c.get("/game/circuits/boxville/boards")).json()
    assert frozen["race_week"]["open"] is False
    assert [r["nickname"] for r in frozen["race_week_board"]["rows"]] == ["Bravo Bolt"]
    fame = (await c.get("/game/hall-of-fame")).json()["entries"]
    assert [(f["event_id"], f["nickname"], f["lap_ms"], f["circuit_name"]) for f in fame] == [
        (202431, "Bravo Bolt", 36500, "Boxville Ring")
    ]


async def test_laps_are_rate_limited(tt):
    """More than 6 laps a minute from one account gets 429.

    Why: a real lap takes over a minute; anything faster is a script.
    """
    _, c = tt
    codes = [
        (await c.post("/me/laps", json=lap(40000 + i), headers=H["e"])).status_code
        for i in range(7)
    ]
    assert codes == [200] * 6 + [429]


def test_users_cannot_write_their_own_times(tt_db):
    """Signed-in users can read their own rows but not insert or update them directly.

    Why: Supabase exposes tables to any signed-in token; the checks must not be skippable.
    """
    with psycopg.connect(tt_db) as conn:
        conn.execute("set local role authenticated")
        conn.execute("select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": A}),))
        assert conn.execute("select count(*) from time_trial_bests").fetchone()[0] == 1
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(
                "insert into time_trial_bests"
                " (user_id, circuit_id, board, lap_ms, gates, physics_version)"
                " values (%s, 'boxville', 'all', 10000, '{}', 1)",
                (A,),
            )
        conn.rollback()
