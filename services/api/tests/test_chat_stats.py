"""Every allow-listed query_stats query against the seeded test database, plus auth caching."""

import pytest
from app.auth import AuthVerifier
from app.services.chat.stats import QUERIES, StatsContext, StatsError, run_query
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

pytestmark = pytest.mark.db

CASES = {
    "race_result": ({"season": 2024, "race": "monza"},
                    lambda r: r["classification"][0]["driver"] == "Charles Leclerc"),
    "qualifying_result": ({"season": 2024, "race": "16"}, lambda r: r["qualifying"]),
    "driver_season": ({"season": 2024, "driver": "LEC"}, lambda r: r["totals"]["wins"] == 1),
    "standings": ({"season": 2024, "kind": "driver"}, lambda r: r["standings"]),
    "head_to_head": ({"season": 2024, "driver_a": "Leclerc", "driver_b": "NOR"},
                     lambda r: r["races_finished_ahead"]["LEC"] == 1),
    "race_strategy": ({"season": 2024, "race": "Italy"},
                      lambda r: r["strategies"][0]["stops"] >= 1),
    "safety_cars": ({"season": 2024, "race": "Monza"}, lambda r: isinstance(r["periods"], list)),
    "wins": ({"driver": "leclerc"}, lambda r: r["total_wins"] == 1),
    "lap_times": ({"season": 2024, "race": "Monza", "drivers": ["LEC"]}, lambda r: r["drivers"]),
    "next_race": ({}, lambda r: "next" in r or "last" in r),
}  # fmt: skip


@pytest.fixture
async def ctx(api_db_url):
    engine = create_async_engine(api_db_url.replace("postgresql://", "postgresql+asyncpg://", 1))
    async with engine.connect() as conn:
        yield StatsContext(conn)
    await engine.dispose()


def test_every_query_has_a_case():
    """The table above covers the whole allow-list.

    Why: a new query added without a test would ship unverified SQL.
    """
    assert set(CASES) == set(QUERIES)


@pytest.mark.parametrize("name", sorted(CASES))
async def test_query_runs_on_seeded_data(ctx, name):
    """Each allow-listed query resolves names and returns the expected shape.

    Why: these queries are the only source of numbers in chat answers (SPEC M3).
    """
    params, check = CASES[name]
    result = await run_query(ctx, name, params)
    assert check(result), result


async def test_query_params_are_validated(ctx):
    """Unknown parameters are ignored, numbers are checked, unknown queries rejected.

    Why: parameters come from the model; nothing it sends may reach SQL unvalidated.
    """
    ok = await run_query(ctx, "standings", {"season": "2024", "evil": "'; drop table x;--"})
    assert ok["season"] == 2024
    with pytest.raises(StatsError, match="must be a number"):
        await run_query(ctx, "standings", {"season": "twenty"})
    with pytest.raises(StatsError, match="unknown query"):
        await run_query(ctx, "raw_sql", {"sql": "select 1"})
    with pytest.raises(StatsError, match="no data for season 1999"):
        await run_query(ctx, "standings", {"season": 1999})


async def test_old_seasons_say_not_recorded_instead_of_none(ctx):
    """For Jolpica seasons the stats tool refuses SC claims and labels missing compounds.

    Why: before 2023 we have no track status or compounds, and no pit stops before 2011
    (decision 0045). Answering "no safety cars" or "Unknown tyres" would be false facts, and
    a stop count pieced together from an article was wrong in the 2026-12-20 eval. Told only
    "not recorded", Gemini searched articles for safety-car laps until its tool budget ran
    out (decision 0050).
    """
    with pytest.raises(StatsError, match=r"not recorded.*do not search articles"):
        await run_query(ctx, "safety_cars", {"season": 2012, "race": "Brazil"})
    strat = await run_query(ctx, "race_strategy", {"season": 2012, "race": "Brazil"})
    assert strat["strategies"][0]["stints"] == ["Laps 1-2", "Laps 3-4"]
    assert strat["strategies"][0]["stops"] == 1 and "not recorded" in strat["note"]
    with pytest.raises(StatsError, match=r"pit stops are not recorded.*do not count stops"):
        await run_query(ctx, "race_strategy", {"season": 2009, "race": "Abu Dhabi"})
    laps = await run_query(ctx, "lap_times", {"season": 2009, "race": "17", "drivers": ["BUT"]})
    assert "not recorded before 2011" in laps["note"]
    laps12 = await run_query(ctx, "lap_times", {"season": 2012, "race": "20", "drivers": ["BUT"]})
    assert "exclude pit laps" in laps12["note"] and "safety car" in laps12["note"]


async def test_wins_default_to_every_season_we_have(ctx):
    """Without from_season, wins count from the first stored season (2009 in the seed).

    Why: "how many wins does Button have" must include the backfilled years, not start
    at 2023 as it used to.
    """
    result = await run_query(ctx, "wins", {"driver": "Button"})
    assert result["seasons"] == "2009-2024" and result["total_wins"] == 1
    assert result["wins"] == ["2012 Brazilian Grand Prix"]


async def test_next_race_between_seasons_says_none_is_scheduled(ctx, monkeypatch):
    """With nothing ahead in the schedule, next is null with a note, and last stays.

    Why: in the off-season the model read the last race (already run) as the next one;
    the 2026-12-20 eval caught it naming a December race as "next" on 20 December.
    """
    from datetime import UTC, datetime

    from app.services.chat import stats

    class Later(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2100, 1, 1, tzinfo=UTC)

    monkeypatch.setattr(stats, "datetime", Later)
    r = await run_query(ctx, "next_race", {})
    assert r["next"] is None
    assert "do not present the last race" in r["note"]
    assert r["last"]["race"]


async def test_auth_verifier_caches_and_maps_statuses():
    """Valid tokens are cached (one auth-server call), rejected ones return None, outages 503.

    Why: the API checks tokens with Supabase on each request; caching keeps that cheap and
    an auth outage must not look like "signed out".
    """
    calls = []

    def server(url, headers, timeout):
        calls.append(headers["Authorization"])
        return {"Bearer ok": (200, b'{"id": "u1", "email": "a@b.c"}'),
                "Bearer old": (401, b"{}")}.get(headers["Authorization"], (500, b""))  # fmt: skip

    v = AuthVerifier("https://x.supabase.co", "anon", transport=server)
    assert (await v.verify("ok")).id == "u1"
    assert (await v.verify("ok")).email == "a@b.c" and calls.count("Bearer ok") == 1
    assert await v.verify("old") is None
    with pytest.raises(HTTPException) as err:
        await v.verify("boom")
    assert err.value.status_code == 503


async def test_head_to_head_summary_labels_every_count(ctx):
    """head_to_head carries one sentence naming the qualifying, race and points counts, and a
    qualifying series to chart.

    Why: asked about qualifying, the model once quoted the race count ("15 races to 8");
    a labelled summary and a qualifying chart make the right number the obvious one
    (decision 0059).
    """
    r = await run_query(ctx, "head_to_head", {"season": 2024, "driver_a": "LEC", "driver_b": "NOR"})
    s = r["summary"]
    assert s.startswith("2024, Charles Leclerc vs Lando Norris: qualifying LEC ")
    assert "races finished ahead LEC 1-0 NOR" in s and "race points LEC" in s
    assert any(c.startswith("quali:2024:") for c in r["chartable"])


async def test_race_result_says_how_the_race_ended(ctx):
    """A race whose last laps ran under the safety car says so; a green finish, and a race
    without recorded track status, carry no ending.

    Why: "How did the 2025 Canadian GP end?" was answered without the safety-car finish;
    and an old race must never read as "no safety car" when the data simply isn't there.
    """
    green = await run_query(ctx, "race_result", {"season": 2024, "race": "monza"})
    assert green["ending"] is None
    old = await run_query(ctx, "race_result", {"season": 2012, "race": "brazil"})
    assert old["ending"] is None
    try:
        await ctx.conn.execute(
            text("update laps set track_status = '4' where event_id = 202416 and lap >= 4")
        )
        sc = await run_query(ctx, "race_result", {"season": 2024, "race": "monza"})
        assert sc["ending"].startswith("The race finished under the safety car (from lap 4")
    finally:
        await ctx.conn.rollback()
