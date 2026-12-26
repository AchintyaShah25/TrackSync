"""Fan verdict: driver of the day vote and race rating (decision 0055).

Writes run as the service role with the user id from the verified JWT; signed-in users can
only read their own rows directly (RLS). Votes are open from 2 h to 72 h after lights out
(a trigger enforces the same window). Only totals are ever shown, never who voted for what.
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..auth import User
from ..schemas.common import DriverRef
from ..schemas.votes import (
    RATING_MAX,
    DotdShare,
    MyVote,
    OpenVote,
    OpenVoteResponse,
    RatingSummary,
    SeasonRating,
    SeasonRatings,
    Split,
    Status,
    Verdict,
    VoteIn,
)
from .common import entry_list, event_drivers

OPENS_AFTER = timedelta(hours=2)
CLOSES_AFTER = timedelta(hours=72)


class VoteError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def window(race_start: datetime) -> tuple[datetime, datetime]:
    return race_start + OPENS_AFTER, race_start + CLOSES_AFTER


def status(race_start: datetime | None, now: datetime) -> Status:
    if race_start is None:
        return "none"
    opens, closes = window(race_start)
    if now < opens:
        return "upcoming"
    return "open" if now < closes else "closed"


def rank_shares(counts: dict[str, int]) -> list[tuple[str, int, float, int]]:
    """(driver id, votes, share, rank): most votes first; equal votes share a rank."""
    total = sum(counts.values())
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    out, prev, rank = [], None, 0
    for i, (d, n) in enumerate(ordered, start=1):
        if n != prev:
            rank, prev = i, n
        out.append((d, n, n / total, rank))
    return out


def summarize_ratings(ratings: list[int]) -> RatingSummary:
    hist = [0] * RATING_MAX
    for r in ratings:
        hist[r - 1] += 1
    avg = round(sum(ratings) / len(ratings), 2) if ratings else None
    return RatingSummary(average=avg, votes=len(ratings), histogram=hist)


# ---------------------------------------------------------------- reads


async def _event(conn: AsyncConnection, event_id: int):
    ev = (
        await conn.execute(
            text("select id, season, round, name, race_start_utc from events where id = :e"),
            {"e": event_id},
        )
    ).first()
    if ev is None:
        raise VoteError(404, f"event {event_id} not found")
    return ev


async def candidates(conn: AsyncConnection, ev) -> list[DriverRef]:
    """The race's own drivers once results are loaded (Mondays); before that, the drivers
    of the last raced event, as the prediction entry list uses."""
    own = await event_drivers(conn, ev.id)
    if own:
        return sorted(own.values(), key=lambda d: (d.team_name or "", d.code))
    drivers, _ = await entry_list(conn, ev.season, ev.race_start_utc)
    return drivers


async def _refs(conn: AsyncConnection, event_id: int, ids: set[str]) -> dict[str, DriverRef]:
    refs = {k: v for k, v in (await event_drivers(conn, event_id)).items() if k in ids}
    missing = sorted(ids - refs.keys())
    if missing:  # results not loaded yet: names without a team
        rows = await conn.execute(
            text("select id, code, full_name, number from drivers where id = any(:ids)"),
            {"ids": missing},
        )
        for r in rows:
            refs[r.id] = DriverRef(id=r.id, code=r.code, full_name=r.full_name, number=r.number)
    return refs


async def split(conn: AsyncConnection, event_id: int) -> Split:
    rows = (
        await conn.execute(
            text("select dotd, rating from race_votes where event_id = :e"), {"e": event_id}
        )
    ).all()
    counts = Counter(r.dotd for r in rows if r.dotd)
    refs = await _refs(conn, event_id, set(counts))
    return Split(
        voters=len(rows),
        dotd=[
            DotdShare(driver=refs[d], votes=n, share=round(s, 4), rank=rk)
            for d, n, s, rk in rank_shares(dict(counts))
            if d in refs
        ],
        rating=summarize_ratings([r.rating for r in rows if r.rating is not None]),
    )


async def _voters(conn: AsyncConnection, event_id: int) -> int:
    return await conn.scalar(
        text("select count(*) from race_votes where event_id = :e"), {"e": event_id}
    )


async def verdict(conn: AsyncConnection, event_id: int, now: datetime | None = None) -> Verdict:
    now = now or datetime.now(UTC)
    ev = await _event(conn, event_id)
    st = status(ev.race_start_utc, now)
    opens, closes = window(ev.race_start_utc) if ev.race_start_utc else (None, None)
    voters = await _voters(conn, event_id) if st in ("open", "closed") else 0
    return Verdict(
        event_id=ev.id,
        status=st,
        opens_at=opens,
        closes_at=closes,
        voters=voters,
        candidates=await candidates(conn, ev) if st == "open" else [],
        split=await split(conn, ev.id) if st == "closed" and voters else None,
    )


async def open_vote(conn: AsyncConnection, now: datetime | None = None) -> OpenVoteResponse:
    now = now or datetime.now(UTC)
    ev = (
        await conn.execute(
            text(
                """
                select id, season, round, name, race_start_utc from events
                where race_start_utc <= :opened and race_start_utc > :closed
                order by race_start_utc desc limit 1
                """
            ),
            {"opened": now - OPENS_AFTER, "closed": now - CLOSES_AFTER},
        )
    ).first()
    if ev is None:
        return OpenVoteResponse(open=None)
    return OpenVoteResponse(
        open=OpenVote(
            event_id=ev.id, season=ev.season, round=ev.round, name=ev.name,
            closes_at=window(ev.race_start_utc)[1],
        )
    )  # fmt: skip


async def season_ratings(
    conn: AsyncConnection, season: int, now: datetime | None = None
) -> SeasonRatings:
    now = now or datetime.now(UTC)
    events = (
        await conn.execute(
            text(
                """
                select e.id, e.round, e.name from events e
                where e.season = :s and e.race_start_utc <= :closed
                  and exists (select 1 from race_votes v where v.event_id = e.id)
                order by e.round
                """
            ),
            {"s": season, "closed": now - CLOSES_AFTER},
        )
    ).all()
    races = []
    for ev in events:
        sp = await split(conn, ev.id)
        races.append(
            SeasonRating(
                event_id=ev.id,
                round=ev.round,
                name=ev.name,
                average=sp.rating.average,
                ratings=sp.rating.votes,
                voters=sp.voters,
                dotd=[s.driver for s in sp.dotd if s.rank == 1],
            )
        )
    return SeasonRatings(season=season, races=races)


# ---------------------------------------------------------------- your vote (service role)


async def _mine(conn: AsyncConnection, user_id: str, event_id: int):
    return (
        await conn.execute(
            text(
                "select dotd, rating from race_votes"
                " where user_id = cast(:u as uuid) and event_id = :e"
            ),
            {"u": user_id, "e": event_id},
        )
    ).first()


async def my_vote(engine: AsyncEngine, user: User, event_id: int) -> MyVote:
    now = datetime.now(UTC)
    async with engine.connect() as conn:
        ev = await _event(conn, event_id)
        mine = await _mine(conn, user.id, event_id)
        sp = await split(conn, event_id) if mine else None
    return MyVote(
        event_id=ev.id,
        status=status(ev.race_start_utc, now),
        closes_at=window(ev.race_start_utc)[1] if ev.race_start_utc else None,
        dotd=mine.dotd if mine else None,
        rating=mine.rating if mine else None,
        split=sp,
    )


async def put_vote(engine: AsyncEngine, user: User, event_id: int, vote: VoteIn) -> MyVote:
    now = datetime.now(UTC)
    async with engine.connect() as conn:
        ev = await _event(conn, event_id)
        if status(ev.race_start_utc, now) != "open":
            raise VoteError(409, "Voting for this race is closed.")
        if vote.dotd is not None:
            allowed = {d.id for d in await candidates(conn, ev)}
            if vote.dotd not in allowed:
                raise VoteError(422, f"not a driver in this race: {vote.dotd}")
    try:
        async with engine.begin() as conn:
            await conn.execute(
                text(
                    """
                    insert into race_votes (user_id, event_id, dotd, rating)
                    values (cast(:u as uuid), :e, :d, :r)
                    on conflict (user_id, event_id) do update
                      set dotd = excluded.dotd, rating = excluded.rating
                    """
                ),
                {"u": user.id, "e": event_id, "d": vote.dotd, "r": vote.rating},
            )
    except DBAPIError as err:  # the window trigger, if voting closed meanwhile
        raise VoteError(409, "Voting for this race is closed.") from err
    return await my_vote(engine, user, event_id)
