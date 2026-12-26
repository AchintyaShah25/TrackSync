"""Fan verdict (decision 0055): the window, candidates, hidden-until-voted totals, RLS."""

import json
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest
from app.auth import AuthVerifier
from app.config import Settings
from app.main import create_app
from app.services import votes as service

from .conftest import SEED

pytestmark = pytest.mark.db

A, B, C, D = (str(uuid.uuid4()) for _ in range(4))
TOKENS = {f"Bearer token-{k}": v for k, v in zip("abcd", (A, B, C, D), strict=True)}
H = {k: {"Authorization": f"Bearer token-{k}"} for k in "abcd"}
NOW = datetime.now(UTC)

# Round 23 raced 3 hours ago (voting open, results not loaded yet); round 24 raced 1 hour ago
# (voting not open yet). Piastri is a known driver who did not race at Monza, the last race
# with results, so he is not on the entry list until round 23's results load.
EXTRA = """
insert into drivers (id, code, full_name, number) values ('piastri', 'PIA', 'Oscar Piastri', 81);
"""
EVENTS = (
    "insert into events (id, season, round, circuit_id, name, slug, format, race_start_utc)"
    " values (202423, 2024, 23, 'monza', 'Test Grand Prix', 'test-grand-prix', 'conventional', %s),"
    " (202424, 2024, 24, 'monza', 'Later Grand Prix', 'later-grand-prix', 'conventional', %s)"
)


@pytest.fixture(scope="module")
def votes_db(fresh_database) -> str:
    url = fresh_database("tracksync_test_votes")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(SEED.read_text())
        conn.execute(EXTRA)
        conn.execute(EVENTS, (NOW - timedelta(hours=3), NOW - timedelta(hours=1)))
        conn.execute("insert into auth.users (id) values (%s), (%s), (%s), (%s)", (A, B, C, D))
    return url


@pytest.fixture(scope="module")
async def app_client(votes_db):
    app = create_app(Settings(database_url=votes_db, web_origin="http://localhost:3000"))
    async with app.router.lifespan_context(app):

        def auth_server(url, headers, timeout):
            uid = TOKENS.get(headers["Authorization"])
            return (200, f'{{"id": "{uid}"}}'.encode()) if uid else (401, b"{}")

        app.state.auth = AuthVerifier("https://auth.test", "anon", transport=auth_server)
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield app, c


# ---------------------------------------------------------------- pure rules


def test_window_edges():
    """Voting opens exactly 2 h after lights out and closes exactly 72 h after.

    Why: the owner chose this window (decision 0055); the API, the trigger and the page's
    countdown all rest on the same two edges.
    """
    start = datetime(2027, 3, 7, 4, 0, tzinfo=UTC)
    minute = timedelta(minutes=1)
    assert service.status(None, start) == "none"
    assert service.status(start, start + timedelta(hours=2) - minute) == "upcoming"
    assert service.status(start, start + timedelta(hours=2)) == "open"
    assert service.status(start, start + timedelta(hours=72) - minute) == "open"
    assert service.status(start, start + timedelta(hours=72)) == "closed"


def test_shares_rank_ties_and_ratings_summarize():
    """Most votes first, equal votes share a rank; ratings give an average and a histogram.

    Why: a tied driver of the day must not be decided by alphabetical order.
    """
    ranked = service.rank_shares({"norris": 2, "leclerc": 2, "piastri": 1})
    assert [(d, n, rk) for d, n, _, rk in ranked] == [
        ("leclerc", 2, 1),
        ("norris", 2, 1),
        ("piastri", 1, 3),
    ]
    assert ranked[0][2] == pytest.approx(0.4)
    s = service.summarize_ratings([5, 4, 4, 1])
    assert (s.average, s.votes, s.histogram) == (3.5, 4, [1, 0, 0, 2, 1])
    assert service.summarize_ratings([]).average is None


# ---------------------------------------------------------------- API


async def test_sign_in_and_valid_votes_required(app_client):
    """Votes need a signed-in account, a known race, and a driver or a rating in range.

    Why: anonymous or malformed votes would make the totals meaningless.
    """
    _, c = app_client
    assert (await c.put("/me/votes/202423", json={"rating": 4})).status_code == 401
    assert (await c.get("/me/votes/202423")).status_code == 401
    assert (await c.put("/me/votes/202423", json={}, headers=H["a"])).status_code == 422
    assert (await c.put("/me/votes/202423", json={"rating": 6}, headers=H["a"])).status_code == 422
    assert (await c.put("/me/votes/999999", json={"rating": 3}, headers=H["a"])).status_code == 404
    assert (await c.get("/events/999999/verdict")).status_code == 404


async def test_voting_only_inside_the_window(app_client):
    """A race that is upcoming (2099), not yet 2 h old, or long finished refuses votes.

    Why: the window is the feature (decision 0055); late votes would change a closed result.
    """
    _, c = app_client
    for event in (202422, 202424, 202416):
        r = await c.put(f"/me/votes/{event}", json={"rating": 3}, headers=H["a"])
        assert r.status_code == 409, event
        assert r.json()["detail"] == "Voting for this race is closed."
    assert (await c.get("/events/202422/verdict")).json()["status"] == "upcoming"
    assert (await c.get("/events/202424/verdict")).json()["status"] == "upcoming"
    old = await c.get("/events/202416/verdict")
    assert old.json()["status"] == "closed" and old.json()["split"] is None  # no votes
    assert old.headers["cache-control"] == "public, max-age=86400"


async def test_candidates_follow_the_entry_list_then_the_results(app_client, votes_db):
    """Before results load, the candidates are the last race's drivers; after, the race's own.

    Why: results arrive on Monday, a day into the window, but a vote must still be checked
    against real drivers.
    """
    _, c = app_client
    v = (await c.get("/events/202423/verdict")).json()
    assert v["status"] == "open" and v["split"] is None
    assert sorted(d["id"] for d in v["candidates"]) == ["leclerc", "norris"]
    bad = await c.put("/me/votes/202423", json={"dotd": "piastri"}, headers=H["a"])
    assert bad.status_code == 422
    with psycopg.connect(votes_db, autocommit=True) as conn:  # Monday: the ETL loads round 23
        conn.execute(
            "insert into results (event_id, session, driver_id, team_id, position, points) values"
            " (202423, 'R', 'piastri', 'mclaren', 1, 25),"
            " (202423, 'R', 'leclerc', 'ferrari', 2, 18),"
            " (202423, 'R', 'norris', 'mclaren', 3, 15)"
        )
    v = (await c.get("/events/202423/verdict")).json()
    assert [d["id"] for d in v["candidates"]] == ["leclerc", "norris", "piastri"]  # by team
    ok = await c.put("/me/votes/202423", json={"dotd": "piastri"}, headers=H["a"])
    assert ok.status_code == 200


async def test_totals_hidden_until_you_vote_then_change_your_vote(app_client):
    """The public verdict shows only the voter count while open; your own view shows the
    split once you have voted; a new vote replaces the old one.

    Why: the owner chose "results after you vote" so early votes don't sway later ones.
    """
    _, c = app_client
    before = (await c.get("/me/votes/202423", headers=H["b"])).json()
    assert (before["dotd"], before["rating"], before["split"]) == (None, None, None)
    r = await c.put("/me/votes/202423", json={"dotd": "leclerc", "rating": 5}, headers=H["b"])
    assert r.headers["cache-control"] == "private, no-store"
    mine = r.json()
    assert (mine["status"], mine["dotd"], mine["rating"]) == ("open", "leclerc", 5)
    assert mine["split"]["voters"] == 2  # A voted in the previous test
    pub = await c.get("/events/202423/verdict")
    assert pub.headers["cache-control"] == "public, max-age=60"
    assert pub.json()["voters"] == 2 and pub.json()["split"] is None
    # B changes their mind: the rating only, which clears the driver of the day.
    changed = (await c.put("/me/votes/202423", json={"rating": 3}, headers=H["b"])).json()
    assert (changed["dotd"], changed["rating"]) == (None, 3)
    assert [s["driver"]["id"] for s in changed["split"]["dotd"]] == ["piastri"]
    opened = (await c.get("/votes/open")).json()["open"]
    assert (opened["event_id"], opened["name"]) == (202423, "Test Grand Prix")


async def test_final_totals_and_season_ratings_after_the_window(app_client, votes_db):
    """Once closed, everyone sees the totals: tied winners share the top, the average and
    histogram are right, and the season page lists the race.

    Why: the closed verdict is the feature's lasting record on the race and season pages.
    """
    _, c = app_client
    await c.put("/me/votes/202423", json={"dotd": "leclerc", "rating": 4}, headers=H["c"])
    with psycopg.connect(votes_db, autocommit=True) as conn:  # three days pass
        conn.execute(
            "update events set race_start_utc = now() - interval '73 hours' where id = 202423"
        )
    v = (await c.get("/events/202423/verdict")).json()
    assert v["status"] == "closed" and v["candidates"] == []
    sp = v["split"]
    assert sp["voters"] == 3
    assert [(s["driver"]["id"], s["votes"], s["rank"]) for s in sp["dotd"]] == [
        ("leclerc", 1, 1),
        ("piastri", 1, 1),
    ]
    assert (sp["rating"]["average"], sp["rating"]["histogram"]) == (3.5, [0, 0, 1, 1, 0])
    # A, not D: a refused vote still spends one of D's tokens for the rate-limit test.
    late = await c.put("/me/votes/202423", json={"rating": 1}, headers=H["a"])
    assert late.status_code == 409
    assert (await c.get("/votes/open")).json()["open"] is None
    season = await c.get("/seasons/2024/ratings")
    assert season.headers["cache-control"] == "public, max-age=3600"
    [race] = season.json()["races"]
    assert (race["round"], race["average"], race["ratings"], race["voters"]) == (23, 3.5, 2, 3)
    assert sorted(d["id"] for d in race["dotd"]) == ["leclerc", "piastri"]


def test_database_refuses_out_of_window_and_direct_user_writes(votes_db):
    """The window trigger blocks any write to a closed race; signed-in users can read only
    their own votes and cannot write at all.

    Why: Supabase exposes tables to any signed-in token; without these, the API's window
    and driver checks could be skipped (decision 0055).
    """
    with psycopg.connect(votes_db) as conn:
        with pytest.raises(psycopg.errors.CheckViolation, match="closed"):
            conn.execute(
                "insert into race_votes (user_id, event_id, rating) values (%s, 202416, 5)", (D,)
            )
        conn.rollback()
    with psycopg.connect(votes_db) as conn:

        def as_user(uid):
            conn.execute("set local role authenticated")
            conn.execute(
                "select set_config('request.jwt.claims', %s, true)", (json.dumps({"sub": uid}),)
            )

        as_user(A)
        assert conn.execute("select count(*) from race_votes").fetchone()[0] == 1  # only A's
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute("update race_votes set rating = 1 where user_id = %s", (A,))
        conn.rollback()
        as_user(D)
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(
                "insert into race_votes (user_id, event_id, rating) values (%s, 202424, 5)", (D,)
            )
        conn.rollback()


async def test_votes_are_rate_limited_per_user(app_client, votes_db):
    """More than 10 votes a minute from one account gets 429 with Retry-After.

    Why: votes are cheap upserts, but a script could hammer them.
    """
    _, c = app_client
    with psycopg.connect(votes_db, autocommit=True) as conn:  # round 24 is now open
        conn.execute(
            "update events set race_start_utc = now() - interval '3 hours' where id = 202424"
        )
    responses = [
        await c.put("/me/votes/202424", json={"rating": 4}, headers=H["d"]) for _ in range(11)
    ]
    assert [r.status_code for r in responses] == [200] * 10 + [429]
    assert int(responses[-1].headers["retry-after"]) >= 1
