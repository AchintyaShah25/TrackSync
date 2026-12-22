"""Race prediction leaderboard (decision 0053).

Writes run as the service role with the user id from the verified JWT; signed-in users can
only read their own rows directly (RLS). Scores are computed when read from results and lap
times, so they appear as soon as the ETL loads a race and never go stale.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..auth import User
from ..schemas.common import DriverRef
from ..schemas.predictions import (
    POINTS_EXACT,
    POINTS_FASTEST,
    POINTS_PODIUM,
    Leaderboard,
    LeaderboardRow,
    MyPredictions,
    OpenRace,
    OpenResponse,
    Player,
    Prediction,
    PredictionIn,
    RaceOutcome,
    Score,
)
from . import nicknames
from .common import event_drivers

LEADERBOARD_SIZE = 100


class PredictionError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def score(pick: PredictionIn, outcome: RaceOutcome) -> Score:
    """5 per exact podium spot, 2 per podium driver in the wrong spot, 3 for the fastest lap."""
    picks = [pick.p1, pick.p2, pick.p3]
    exact = sum(
        1 for i, d in enumerate(picks) if i < len(outcome.podium) and outcome.podium[i] == d
    )
    on_podium = sum(1 for d in picks if d in outcome.podium) - exact
    fastest = outcome.fastest_lap is not None and pick.fastest_lap == outcome.fastest_lap
    points = exact * POINTS_EXACT + on_podium * POINTS_PODIUM + (POINTS_FASTEST if fastest else 0)
    return Score(points=points, exact=exact, on_podium=on_podium, fastest_lap=fastest)


def rank_rows(totals: dict[str, tuple[int, int, int]]) -> list[tuple[int, str, int, int, int]]:
    """(rank, key, points, races, exact): most points, then most exact spots; ties share."""
    ordered = sorted(totals.items(), key=lambda kv: (-kv[1][0], -kv[1][2], kv[0].lower()))
    out = []
    prev, rank = None, 0
    for i, (k, (pts, races, exact)) in enumerate(ordered, start=1):
        if (pts, exact) != prev:
            rank, prev = i, (pts, exact)
        out.append((rank, k, pts, races, exact))
    return out


# ---------------------------------------------------------------- open race and entry list


async def _entry_list(
    conn: AsyncConnection, season: int, before: datetime
) -> tuple[list[DriverRef], str | None]:
    """Drivers of the latest raced event before `before`: this season's if any, else the
    previous season's last race (with a note that the line-up may change)."""
    row = (
        await conn.execute(
            text(
                """
                select e.id, e.season from events e
                where e.race_start_utc < :before
                  and exists (select 1 from results r where r.event_id = e.id and r.session = 'R')
                order by e.race_start_utc desc limit 1
                """
            ),
            {"before": before},
        )
    ).first()
    if row is None:
        return [], None
    drivers = sorted(
        (await event_drivers(conn, row.id)).values(), key=lambda d: (d.team_name or "", d.code)
    )
    note = None
    if row.season != season:
        note = f"Drivers from the last {row.season} race; {season} line-ups may differ."
    return drivers, note


async def open_race(conn: AsyncConnection, now: datetime | None = None) -> OpenResponse:
    now = now or datetime.now(UTC)
    ev = (
        await conn.execute(
            text(
                """
                select e.id, e.season, e.round, e.name, e.race_start_utc, c.name as circuit_name
                from events e join circuits c on c.id = e.circuit_id
                where e.race_start_utc > :now order by e.race_start_utc limit 1
                """
            ),
            {"now": now},
        )
    ).first()
    if ev is None:
        return OpenResponse(open=None, reason="off-season")
    drivers, note = await _entry_list(conn, ev.season, ev.race_start_utc)
    return OpenResponse(
        open=OpenRace(
            event_id=ev.id, season=ev.season, round=ev.round, name=ev.name,
            circuit_name=ev.circuit_name, race_start_utc=ev.race_start_utc,
            drivers=drivers, lineup_note=note,
        ),
        reason=None,
    )  # fmt: skip


# ---------------------------------------------------------------- scores


async def _outcomes(conn: AsyncConnection, event_ids: list[int]) -> dict[int, RaceOutcome]:
    """Podium and fastest lap for each event that has race results."""
    if not event_ids:
        return {}
    podiums: dict[int, list[str]] = defaultdict(list)
    rows = await conn.execute(
        text(
            """
            select event_id, driver_id from results
            where session = 'R' and position between 1 and 3 and event_id = any(:ids)
            order by event_id, position
            """
        ),
        {"ids": event_ids},
    )
    for r in rows:
        podiums[r.event_id].append(r.driver_id)
    fastest = {
        r.event_id: r.driver_id
        for r in await conn.execute(
            text(
                """
                select distinct on (event_id) event_id, driver_id from laps
                where session = 'R' and lap_time_ms is not null and not coalesce(deleted, false)
                  and event_id = any(:ids)
                order by event_id, lap_time_ms, lap
                """
            ),
            {"ids": event_ids},
        )
    }
    return {e: RaceOutcome(podium=p, fastest_lap=fastest.get(e)) for e, p in podiums.items()}


async def _season_predictions(conn: AsyncConnection, season: int, user_id: str | None = None):
    rows = (
        await conn.execute(
            text(
                f"""
                select p.user_id, pl.nickname, pl.hidden, p.event_id, p.p1, p.p2, p.p3,
                       p.fastest_lap, p.updated_at, e.season, e.round, e.name, e.race_start_utc
                from predictions p
                join players pl on pl.user_id = p.user_id
                join events e on e.id = p.event_id
                where e.season = :s {"and p.user_id = cast(:u as uuid)" if user_id else ""}
                order by e.round
                """
            ),
            {"s": season, "u": user_id},
        )
    ).all()
    return rows, await _outcomes(conn, sorted({r.event_id for r in rows}))


def _totals(rows, outcomes) -> dict[str, tuple[int, int, int]]:
    """Per visible player: (points, scored races, exact spots)."""
    acc: dict[str, list[int]] = {}
    for r in rows:
        if r.hidden or r.event_id not in outcomes:
            continue
        s = score(
            PredictionIn(p1=r.p1, p2=r.p2, p3=r.p3, fastest_lap=r.fastest_lap), outcomes[r.event_id]
        )
        t = acc.setdefault(str(r.user_id), [0, 0, 0])
        t[0] += s.points
        t[1] += 1
        t[2] += s.exact
    return {k: (v[0], v[1], v[2]) for k, v in acc.items()}


async def leaderboard(conn: AsyncConnection, season: int) -> Leaderboard:
    rows, outcomes = await _season_predictions(conn, season)
    names = {str(r.user_id): r.nickname for r in rows}
    ranked = rank_rows({names[k]: v for k, v in _totals(rows, outcomes).items()})
    return Leaderboard(
        season=season,
        rows=[
            LeaderboardRow(rank=rk, nickname=name, points=p, races=n, exact=x)
            for rk, name, p, n, x in ranked[:LEADERBOARD_SIZE]
        ],
    )


async def my_predictions(engine: AsyncEngine, user: User, season: int) -> MyPredictions:
    now = datetime.now(UTC)
    async with engine.connect() as conn:
        player = await _player(conn, user.id)
        all_rows, outcomes = await _season_predictions(conn, season)
    mine = [r for r in all_rows if str(r.user_id) == user.id]
    totals = _totals(all_rows, outcomes)
    rank = next((rk for rk, k, *_ in rank_rows(totals) if k == user.id), None)
    preds = []
    for r in mine:
        pick = PredictionIn(p1=r.p1, p2=r.p2, p3=r.p3, fastest_lap=r.fastest_lap)
        outcome = outcomes.get(r.event_id)
        preds.append(
            Prediction(
                **pick.model_dump(),
                event_id=r.event_id,
                season=r.season,
                round=r.round,
                name=r.name,
                race_start_utc=r.race_start_utc,
                locked=r.race_start_utc is None or r.race_start_utc <= now,
                score=score(pick, outcome) if outcome else None,
                outcome=outcome,
                updated_at=r.updated_at,
            )
        )
    return MyPredictions(
        season=season,
        nickname=player,
        points=totals.get(user.id, (0, 0, 0))[0],
        rank=rank if user.id in totals else None,
        predictions=preds,
    )


# ---------------------------------------------------------------- writes (service role)


async def _player(conn: AsyncConnection, user_id: str) -> str | None:
    return await conn.scalar(
        text("select nickname from players where user_id = cast(:u as uuid)"), {"u": user_id}
    )


async def get_player(engine: AsyncEngine, user: User) -> Player:
    async with engine.connect() as conn:
        return Player(nickname=await _player(conn, user.id))


async def set_player(engine: AsyncEngine, user: User, raw: str) -> Player:
    async with engine.connect() as conn:
        drivers = (await conn.execute(text("select code, full_name from drivers"))).all()
    try:
        name = nicknames.check(
            raw,
            {nicknames.driver_name_key(d.full_name) for d in drivers},
            {d.code.lower() for d in drivers},
        )
    except nicknames.NicknameError as err:
        raise PredictionError(422, str(err)) from err
    try:
        async with engine.begin() as conn:
            await conn.execute(
                text(
                    """
                    insert into players (user_id, nickname, nickname_key)
                    values (cast(:u as uuid), :n, :k)
                    on conflict (user_id) do update
                      set nickname = excluded.nickname, nickname_key = excluded.nickname_key
                    """
                ),
                {"u": user.id, "n": name, "k": nicknames.key(name)},
            )
    except IntegrityError as err:
        raise PredictionError(409, "That nickname is taken.") from err
    return Player(nickname=name)


async def put_prediction(
    engine: AsyncEngine, user: User, event_id: int, pick: PredictionIn
) -> Prediction:
    now = datetime.now(UTC)
    async with engine.connect() as conn:
        ev = (
            await conn.execute(
                text("select id, season, round, name, race_start_utc from events where id = :e"),
                {"e": event_id},
            )
        ).first()
        if ev is None:
            raise PredictionError(404, f"event {event_id} not found")
        if ev.race_start_utc is None or ev.race_start_utc <= now:
            raise PredictionError(409, "Predictions for this race are closed.")
        if await _player(conn, user.id) is None:
            raise PredictionError(409, "Choose a nickname before predicting.")
        drivers, _ = await _entry_list(conn, ev.season, ev.race_start_utc)
    allowed = {d.id for d in drivers}
    unknown = sorted({pick.p1, pick.p2, pick.p3, pick.fastest_lap} - allowed)
    if unknown:
        raise PredictionError(422, f"not in the entry list: {', '.join(unknown)}")
    try:
        async with engine.begin() as conn:
            updated = await conn.scalar(
                text(
                    """
                    insert into predictions (user_id, event_id, p1, p2, p3, fastest_lap)
                    values (cast(:u as uuid), :e, :p1, :p2, :p3, :fl)
                    on conflict (user_id, event_id) do update
                      set p1 = excluded.p1, p2 = excluded.p2, p3 = excluded.p3,
                          fastest_lap = excluded.fastest_lap
                    returning updated_at
                    """
                ),
                {
                    "u": user.id,
                    "e": event_id,
                    **pick.model_dump(exclude={"fastest_lap"}),
                    "fl": pick.fastest_lap,
                },
            )
    except DBAPIError as err:  # the lights-out trigger, if the race started meanwhile
        raise PredictionError(409, "Predictions for this race are closed.") from err
    return Prediction(
        **pick.model_dump(), event_id=ev.id, season=ev.season, round=ev.round, name=ev.name,
        race_start_utc=ev.race_start_utc, locked=False, score=None, outcome=None,
        updated_at=updated,
    )  # fmt: skip
