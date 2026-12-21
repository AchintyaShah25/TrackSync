import pytest

pytestmark = pytest.mark.db


async def test_list_seasons_counts_events_and_completed(client):
    """GET /seasons lists seasons newest first with event and completed counts.

    Why: the season picker and landing page rely on these counts.
    """
    r = await client.get("/seasons")
    assert r.status_code == 200
    data = r.json()
    assert [s["year"] for s in data] == [2024, 2023, 2012, 2009]
    assert data[0] == {"year": 2024, "events": 2, "completed": 1}
    assert r.headers["cache-control"].startswith("public")


async def test_list_events_includes_has_data_and_sessions(client):
    """GET /seasons/{y}/events returns rounds in order with sessions and has_data.

    Why: the season page links only events that have data; the countdown reads sessions.
    """
    r = await client.get("/seasons/2024/events")
    assert r.status_code == 200
    events = r.json()
    assert [e["round"] for e in events] == [16, 22]
    assert events[0]["has_data"] is True and events[1]["has_data"] is False
    assert events[0]["circuit_name"].startswith("Autodromo")
    assert [s["code"] for s in events[0]["sessions"]] == ["Q", "R"]


async def test_list_events_empty_season_and_unknown_season(client):
    """A season with no events returns []; an unknown season is 404; a silly year is 422.

    Why: distinguishes 'nothing yet' from 'does not exist' for the UI's empty states.
    """
    assert (await client.get("/seasons/2023/events")).json() == []
    assert (await client.get("/seasons/2030/events")).status_code == 404
    assert (await client.get("/seasons/1800/events")).status_code == 422


# A made-up 2021 season on its own database, so the shared seed stays small. Ferrari: one
# pair over 4 rounds, Sainz retires in R2. Williams: Aitken replaces Russell in R4, and both
# Williams retire in R3 (no race winner that round).
TEAMMATES_SEED = """
insert into seasons (year) values (2021);
insert into drivers (id, code, full_name, number) values
  ('sainz', 'SAI', 'Carlos Sainz', 55), ('russell', 'RUS', 'George Russell', 63),
  ('latifi', 'LAT', 'Nicholas Latifi', 6), ('aitken', 'AIT', 'Jack Aitken', 45);
insert into teams (id, season, name, color_hex) values
  ('ferrari', 2021, 'Ferrari', '#DC0000'), ('williams', 2021, 'Williams', '#005AFF');
insert into events (id, season, round, circuit_id, name, slug, format) values
  (202101, 2021, 1, 'monza', 'A', 'a', 'conventional'),
  (202102, 2021, 2, 'monza', 'B', 'b', 'conventional'),
  (202103, 2021, 3, 'monza', 'C', 'c', 'sprint_qualifying'),
  (202104, 2021, 4, 'monza', 'D', 'd', 'conventional');
insert into results (event_id, session, driver_id, team_id, position, points) values
  (202101, 'Q', 'leclerc', 'ferrari', 1, 0), (202101, 'Q', 'sainz', 'ferrari', 3, 0),
  (202101, 'R', 'leclerc', 'ferrari', 2, 18), (202101, 'R', 'sainz', 'ferrari', 1, 25),
  (202102, 'Q', 'leclerc', 'ferrari', 4, 0), (202102, 'Q', 'sainz', 'ferrari', 2, 0),
  (202102, 'R', 'leclerc', 'ferrari', 1, 25), (202102, 'R', 'sainz', 'ferrari', null, 0),
  (202103, 'Q', 'leclerc', 'ferrari', 2, 0), (202103, 'Q', 'sainz', 'ferrari', 5, 0),
  (202103, 'S', 'leclerc', 'ferrari', 1, 3), (202103, 'S', 'sainz', 'ferrari', 4, 0),
  (202103, 'R', 'leclerc', 'ferrari', 3, 15), (202103, 'R', 'sainz', 'ferrari', 4, 12),
  (202104, 'Q', 'leclerc', 'ferrari', 1, 0), (202104, 'Q', 'sainz', 'ferrari', 2, 0),
  (202104, 'R', 'leclerc', 'ferrari', 1, 25), (202104, 'R', 'sainz', 'ferrari', 2, 18),
  (202101, 'Q', 'russell', 'williams', 10, 0), (202101, 'Q', 'latifi', 'williams', 15, 0),
  (202101, 'R', 'russell', 'williams', null, 0), (202101, 'R', 'latifi', 'williams', 12, 0),
  (202102, 'Q', 'russell', 'williams', 9, 0), (202102, 'Q', 'latifi', 'williams', 12, 0),
  (202102, 'R', 'russell', 'williams', 8, 4), (202102, 'R', 'latifi', 'williams', 9, 2),
  (202103, 'Q', 'russell', 'williams', 11, 0), (202103, 'Q', 'latifi', 'williams', 14, 0),
  (202103, 'R', 'russell', 'williams', null, 0), (202103, 'R', 'latifi', 'williams', null, 0),
  (202104, 'Q', 'aitken', 'williams', 18, 0), (202104, 'Q', 'latifi', 'williams', 17, 0),
  (202104, 'R', 'aitken', 'williams', 15, 0), (202104, 'R', 'latifi', 'williams', 14, 0);
insert into standings (season, kind, entity_id, position, points, wins, after_round) values
  (2021, 'constructor', 'williams', 2, 6, 0, 4), (2021, 'constructor', 'ferrari', 1, 141, 3, 4);
"""


@pytest.fixture(scope="module")
async def h2h_client(fresh_database):
    import httpx
    import psycopg
    from app.config import Settings
    from app.main import create_app

    from .conftest import SEED

    url = fresh_database("tracksync_test_teammates")
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(SEED.read_text())
        conn.execute(TEAMMATES_SEED)
    app = create_app(Settings(database_url=url, web_origin="http://localhost:3000"))
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c


def _pair(body, team, a, b):
    t = next(t for t in body["teams"] if t["team_id"] == team)
    return next(p for p in t["pairs"] if (p["a"]["code"], p["b"]["code"]) == (a, b))


async def test_teammates_count_qualifying_races_and_points_per_pair(h2h_client):
    """Each pair is compared only in rounds both drove; a retirement loses to a finish.

    Why: the season page's teammate battles must match what happened (decision 0051).
    Leclerc out-qualified Sainz 3-1 and finished ahead 3-1 (Sainz retired in R2); points
    include the sprint. Both Williams retiring in R3 counts for nobody.
    """
    r = await h2h_client.get("/seasons/2021/teammates")
    assert r.status_code == 200 and r.headers["cache-control"].startswith("public")
    body = r.json()
    assert [t["team_id"] for t in body["teams"]] == ["ferrari", "williams"]  # standings order
    fer = _pair(body, "ferrari", "LEC", "SAI")
    assert fer["shared_rounds"] == 4
    assert fer["qualifying"] == {"a": 3, "b": 1} and fer["races"] == {"a": 3, "b": 1}
    assert fer["points"] == {"a": 86.0, "b": 55.0}
    assert fer["a"]["team_name"] == "Ferrari" and fer["a"]["color_hex"] == "#DC0000"
    wil = _pair(body, "williams", "RUS", "LAT")
    assert wil["shared_rounds"] == 3
    assert wil["qualifying"] == {"a": 3, "b": 0} and wil["races"] == {"a": 1, "b": 1}


async def test_a_mid_season_replacement_forms_its_own_small_pair(h2h_client):
    """Aitken's one round with Latifi is a separate pair, listed after the main one.

    Why: a team with three drivers must not mix rounds the drivers never shared.
    """
    body = (await h2h_client.get("/seasons/2021/teammates")).json()
    williams = next(t for t in body["teams"] if t["team_id"] == "williams")
    assert [(p["a"]["code"], p["b"]["code"]) for p in williams["pairs"]] == [
        ("RUS", "LAT"),
        ("LAT", "AIT"),
    ]
    small = williams["pairs"][1]
    assert small["shared_rounds"] == 1
    assert small["qualifying"] == {"a": 1, "b": 0} and small["races"] == {"a": 1, "b": 0}


async def test_teammates_unknown_season_and_season_without_results(h2h_client):
    """An unknown season is 404, a silly year 422, a season with no results has no teams.

    Why: the season page hides the section on 404 and shows nothing for an empty season.
    """
    assert (await h2h_client.get("/seasons/2030/teammates")).status_code == 404
    assert (await h2h_client.get("/seasons/1800/teammates")).status_code == 422
    assert (await h2h_client.get("/seasons/2023/teammates")).json() == {
        "season": 2023,
        "teams": [],
    }


def test_ahead_rule():
    """A classified driver beats a retirement; lower position wins; two retirements tie.

    Why: one rule for the season page and the chat head-to-head, so they never disagree.
    """
    from app.services.common import ahead

    assert ahead(1, 2) == 1 and ahead(3, 2) == -1
    assert ahead(15, None) == 1 and ahead(None, 4) == -1
    assert ahead(None, None) == 0
