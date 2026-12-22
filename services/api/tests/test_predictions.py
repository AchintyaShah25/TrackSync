"""Race prediction leaderboard (decision 0053): rules, moderation, locking, RLS, scoring."""

import json
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest
from app.auth import AuthVerifier
from app.config import Settings
from app.main import create_app
from app.schemas.predictions import PredictionIn, RaceOutcome
from app.services import predictions as service
from app.services.nicknames import NicknameError, check, driver_name_key
from sqlalchemy import text

from .conftest import SEED

pytestmark = pytest.mark.db

A, B, C, D = (str(uuid.uuid4()) for _ in range(4))
TOKENS = {f"Bearer token-{k}": v for k, v in zip("abcd", (A, B, C, D), strict=True)}
H = {k: {"Authorization": f"Bearer token-{k}"} for k in "abcd"}
SOON = datetime.now(UTC) + timedelta(hours=1)

# Three more 2024 Monza finishers (the seed has Leclerc P1 and Norris P3), so the entry list
# has five drivers; and a 2024 round 23 that starts in an hour, open for predictions.
EXTRA = """
insert into drivers (id, code, full_name, number) values
  ('piastri', 'PIA', 'Oscar Piastri', 81), ('sainz', 'SAI', 'Carlos Sainz', 55),
  ('hamilton', 'HAM', 'Lewis Hamilton', 44);
insert into teams (id, season, name, color_hex) values ('mercedes', 2024, 'Mercedes', '#27F4D2');
insert into results (event_id, session, driver_id, team_id, position, points) values
  (202416, 'R', 'piastri', 'mclaren', 2, 18), (202416, 'R', 'sainz', 'ferrari', 4, 12),
  (202416, 'R', 'hamilton', 'mercedes', 5, 10);
"""
OPEN_EVENT = (
    "insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc)"
    " values (202423, 2024, 23, 'monza', 'Test Grand Prix', 'test-grand-prix', 'conventional', %s)"
)


@pytest.fixture(scope="module")
def pred_db(fresh_database) -> str:
    url = fresh_database("tracksync_test_predictions")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(SEED.read_text())
        conn.execute(EXTRA)
        conn.execute(OPEN_EVENT, (SOON,))
        conn.execute("insert into auth.users (id) values (%s), (%s), (%s), (%s)", (A, B, C, D))
    return url


@pytest.fixture(scope="module")
async def app_client(pred_db):
    app = create_app(Settings(database_url=pred_db, web_origin="http://localhost:3000"))
    async with app.router.lifespan_context(app):

        def auth_server(url, headers, timeout):
            uid = TOKENS.get(headers["Authorization"])
            return (200, f'{{"id": "{uid}"}}'.encode()) if uid else (401, b"{}")

        app.state.auth = AuthVerifier("https://auth.test", "anon", transport=auth_server)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield app, c


PICK = {"p1": "leclerc", "p2": "piastri", "p3": "norris", "fastest_lap": "piastri"}


# ---------------------------------------------------------------- pure rules


def test_score_rule():
    """5 per exact spot, 2 per podium driver in the wrong spot, 3 for the fastest lap.

    Why: the owner chose this 5/2/3 scheme (decision 0053); every leaderboard total rests on it.
    """
    out = RaceOutcome(podium=["leclerc", "piastri", "sainz"], fastest_lap="piastri")
    s = service.score(PredictionIn(**PICK), out)
    assert (s.points, s.exact, s.on_podium, s.fastest_lap) == (13, 2, 0, True)
    swapped = PredictionIn(p1="piastri", p2="leclerc", p3="sainz", fastest_lap="hamilton")
    assert service.score(swapped, out).points == 2 + 2 + 5
    # A driver who did not start is just a miss; a race with two classified cars still scores.
    short = RaceOutcome(podium=["leclerc", "piastri"], fastest_lap=None)
    assert service.score(PredictionIn(**PICK), short).points == 10


def test_ties_share_a_rank_after_exact_spots():
    """Most points first, then most exact spots; still tied means the same rank (1, 2, 2, 4).

    Why: a fair, explainable order on the public leaderboard.
    """
    ranked = service.rank_rows(
        {"a": (20, 2, 1), "b": (20, 2, 3), "c": (9, 1, 1), "d": (9, 1, 1), "e": (3, 1, 0)}
    )
    assert [(r[0], r[1]) for r in ranked] == [(1, "b"), (2, "a"), (3, "c"), (3, "d"), (5, "e")]


def test_nickname_moderation():
    """Vulgar, hateful, reserved and driver names are refused; innocent look-alikes pass.

    Why: nicknames are public (the owner asked that none be vulgar or inappropriate), but
    a naive substring check would also block names like "Cassandra" or "Therapist".
    """
    names, codes = {driver_name_key("Lewis Hamilton"), driver_name_key("Nico Hülkenberg")}, {"ham"}
    blocked = (
        "Fuuuck",
        "f u c k",
        "sh1t head",
        "xXboobsXx",
        "KKK",
        "Big Ass",
        "N1gg3r",
        "Rapist",
        "Admin",
        "Formula 1",
        "Lewis Hamilton",
        "Nico Hulkenberg",
        "HAM",
    )
    for bad in blocked:
        with pytest.raises(NicknameError, match="different nickname"):
            check(bad, names, codes)
    allowed = (
        "Cassandra",
        "Scunthorpe",
        "Dickens",
        "Therapist",
        "Grapes",
        "Torpedo",
        "Analyst",
        "Raccoon",
        "Spicy",
        "Swanky",
        "Bobsled",
        "Ham Fan",
        "Tifosi_44",
    )
    for ok in allowed:
        assert check(ok, names, codes) == ok
    for malformed in ["ab", "-abc", "a" * 21, "Tom!"]:
        with pytest.raises(NicknameError, match="3-20"):
            check(malformed)
    assert check("  Max   Power ") == "Max Power"


# ---------------------------------------------------------------- API


async def test_sign_in_required_for_player_and_predictions(app_client):
    """Every /me prediction route needs a valid token.

    Why: predictions and nicknames belong to an account.
    """
    _, c = app_client
    assert (await c.get("/me/player")).status_code == 401
    assert (await c.put("/me/player", json={"nickname": "Anyone"})).status_code == 401
    assert (await c.put("/me/predictions/202423", json=PICK)).status_code == 401


async def test_open_race_lists_the_entry_and_the_off_season(app_client):
    """The next race with its entry list (latest raced event's drivers); none means off-season.

    Why: the form opens by itself when the weekly ETL loads a calendar, and explains the
    off-season until then; a first race of a season warns that line-ups may change.
    """
    app, c = app_client
    r = await c.get("/predictions/open")
    assert r.status_code == 200 and r.headers["cache-control"] == "public, max-age=300"
    body = r.json()["open"]
    assert body["event_id"] == 202423 and body["lineup_note"] is None
    assert {d["code"] for d in body["drivers"]} == {"LEC", "NOR", "PIA", "SAI", "HAM"}
    async with app.state.engine.connect() as conn:
        off = await service.open_race(conn, now=datetime(2200, 1, 1, tzinfo=UTC))
        assert off.open is None and off.reason == "off-season"
        await conn.execute(text("insert into seasons (year) values (2098)"))
        await conn.execute(
            text(
                "insert into events (id, season, round, circuit_id, name, slug, format,"
                " race_start_utc) values (209801, 2098, 1, 'monza', 'Future GP', 'future-gp',"
                " 'conventional', '2098-03-01')"
            )
        )
        first = await service.open_race(conn, now=datetime(2098, 1, 1, tzinfo=UTC))
        await conn.rollback()
    assert first.open.event_id == 209801 and "2024 race" in first.open.lineup_note


async def test_nicknames_are_moderated_and_unique(app_client):
    """Blocked or malformed names get 422; a name taken in any case gets 409.

    Why: public names must be clean and unambiguous; the message must not reveal the list.
    """
    _, c = app_client
    bad = await c.put("/me/player", json={"nickname": "sh1thead"}, headers=H["a"])
    assert bad.status_code == 422 and bad.json()["detail"] == "Please choose a different nickname."
    assert (
        await c.put("/me/player", json={"nickname": "Charles Leclerc"}, headers=H["a"])
    ).status_code == 422
    ok = await c.put("/me/player", json={"nickname": "  Tifosi   Ace "}, headers=H["a"])
    assert ok.status_code == 200 and ok.json() == {"nickname": "Tifosi Ace"}
    assert ok.headers["cache-control"] == "private, no-store"
    taken = await c.put("/me/player", json={"nickname": "TIFOSI ACE"}, headers=H["b"])
    assert taken.status_code == 409 and "taken" in taken.json()["detail"]
    assert (await c.get("/me/player", headers=H["b"])).json() == {"nickname": None}


async def test_prediction_rules_and_lock(app_client):
    """A nickname is required; picks must be distinct and in the entry list; started races
    are closed (409), unknown races 404; a saved prediction can be changed before the start.

    Why: these checks live only in the API (users cannot write directly), so each must hold.
    """
    _, c = app_client
    no_name = await c.put("/me/predictions/202423", json=PICK, headers=H["b"])
    assert no_name.status_code == 409 and "nickname" in no_name.json()["detail"]
    dup = {**PICK, "p2": "leclerc"}
    assert (await c.put("/me/predictions/202423", json=dup, headers=H["a"])).status_code == 422
    stranger = {**PICK, "fastest_lap": "button"}  # a real driver, but not in this entry list
    r = await c.put("/me/predictions/202423", json=stranger, headers=H["a"])
    assert r.status_code == 422 and "button" in r.json()["detail"]
    assert (await c.put("/me/predictions/202416", json=PICK, headers=H["a"])).status_code == 409
    assert (await c.put("/me/predictions/999901", json=PICK, headers=H["a"])).status_code == 404
    first = await c.put("/me/predictions/202423", json={**PICK, "p3": "sainz"}, headers=H["a"])
    assert first.status_code == 200 and first.json()["locked"] is False
    again = await c.put("/me/predictions/202423", json=PICK, headers=H["a"])
    assert again.status_code == 200 and again.json()["p3"] == "norris"


def test_database_refuses_late_writes_and_direct_user_writes(pred_db):
    """The lights-out trigger blocks any write to a started race; signed-in users can read
    only their own rows and cannot insert at all.

    Why: Supabase exposes tables to any signed-in token; without these, the API's lock,
    entry list and nickname moderation could be skipped (decision 0053).
    """
    with psycopg.connect(pred_db) as conn:
        conn.execute(
            "insert into players (user_id, nickname, nickname_key)"
            " values (%s, 'Late One', 'late one')",
            (D,),
        )
        with pytest.raises(psycopg.errors.CheckViolation, match="closed"):
            conn.execute(
                "insert into predictions (user_id, event_id, p1, p2, p3, fastest_lap)"
                " values (%s, 202416, 'leclerc', 'norris', 'piastri', 'norris')",
                (D,),
            )
        conn.rollback()
    with psycopg.connect(pred_db) as conn:

        def as_user(uid):
            conn.execute("set local role authenticated")
            conn.execute(
                "select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": uid}),)
            )

        as_user(B)  # B has no prediction yet; A has one
        assert conn.execute("select count(*) from predictions").fetchone()[0] == 0
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(
                "insert into predictions (user_id, event_id, p1, p2, p3, fastest_lap)"
                " values (%s, 202423, 'leclerc', 'norris', 'piastri', 'norris')",
                (B,),
            )
        conn.rollback()
        as_user(A)
        assert conn.execute("select count(*) from predictions").fetchone()[0] == 1
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("update players set nickname = 'Anything' where user_id = %s", (A,))
        conn.rollback()


async def test_scores_and_leaderboard_after_the_race(app_client, pred_db):
    """Once results are in, predictions score automatically; hidden players drop off.

    Why: "scored automatically after the ETL ingests results" (SPEC) with no extra job;
    the owner's backstop (hidden) must remove a player from the public board.
    """
    _, c = app_client
    assert (
        await c.put("/me/player", json={"nickname": "Bee Racer"}, headers=H["b"])
    ).status_code == 200
    swapped = {"p1": "piastri", "p2": "leclerc", "p3": "sainz", "fastest_lap": "hamilton"}
    assert (await c.put("/me/predictions/202423", json=swapped, headers=H["b"])).status_code == 200
    assert (
        await c.put("/me/player", json={"nickname": "Sea Hidden"}, headers=H["c"])
    ).status_code == 200
    assert (await c.put("/me/predictions/202423", json=PICK, headers=H["c"])).status_code == 200
    with psycopg.connect(pred_db, autocommit=True) as conn:  # the race happens; the ETL loads it
        conn.execute(
            "update events set race_start_utc = now() - interval '3 hours' where id = 202423"
        )
        conn.execute(
            "insert into results (event_id, session, driver_id, team_id, position, points) values"
            " (202423, 'R', 'leclerc', 'ferrari', 1, 25),"
            " (202423, 'R', 'piastri', 'mclaren', 2, 18),"
            " (202423, 'R', 'sainz', 'ferrari', 3, 15)"
        )
        conn.execute(
            "insert into laps (event_id, session, driver_id, lap, lap_time_ms) values"
            " (202423, 'R', 'piastri', 40, 80100), (202423, 'R', 'leclerc', 41, 80200)"
        )
        conn.execute("update players set hidden = true where user_id = %s", (C,))
    board = await c.get("/predictions/leaderboard/2024")
    assert board.headers["cache-control"] == "public, max-age=600"
    assert [(r["rank"], r["nickname"], r["points"], r["exact"]) for r in board.json()["rows"]] == [
        (1, "Tifosi Ace", 13, 2),
        (2, "Bee Racer", 9, 1),
    ]
    mine = (await c.get("/me/predictions?season=2024", headers=H["a"])).json()
    assert (mine["nickname"], mine["points"], mine["rank"]) == ("Tifosi Ace", 13, 1)
    p = mine["predictions"][0]
    assert p["locked"] is True and p["score"]["points"] == 13
    assert p["outcome"] == {"podium": ["leclerc", "piastri", "sainz"], "fastest_lap": "piastri"}
    late = await c.put("/me/predictions/202423", json=swapped, headers=H["a"])
    assert late.status_code == 409


async def test_writes_are_rate_limited_per_user(app_client):
    """More than 10 changes a minute from one account gets 429 with Retry-After.

    Why: nickname checks and upserts are cheap but a script could hammer them.
    """
    _, c = app_client
    codes = [
        (await c.put("/me/player", json={"nickname": "Dee Driver"}, headers=H["d"])).status_code
        for _ in range(11)
    ]
    assert codes == [200] * 10 + [429]
