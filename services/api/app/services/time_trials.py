"""Racing game time trials (decision 0054).

Laps are checked against the game's own physics: the fastest lap and the fastest section
times the car can do on this centerline (`game_physics.ideal_profile`). Floors leave room
for players who use the track's width for a straighter line than the centerline. A
determined forger could still submit a plausible fake; that limit is accepted (0054).
Only the API writes; boards keep each player's best lap.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from itertools import pairwise

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from ..auth import User
from ..schemas.time_trials import (
    Board,
    BoardRow,
    Boards,
    HallOfFame,
    HallOfFameEntry,
    LapIn,
    LapSaved,
    MyLap,
    RaceWeek,
)
from . import game
from .game_physics import PHYSICS, PHYSICS_VERSION, ideal_gate_times

LAP_FLOOR = 0.92  # a lap can't be faster than 92% of the ideal lap
SECTION_FLOOR = 0.75  # nor any of the 21 sections faster than 75% of its ideal time
WEEK_BEFORE = timedelta(days=7)
WEEK_AFTER = timedelta(hours=3)
BOARD_SIZE = 50
DAILY_LAPS = 500

_ideal_cache: dict[tuple, tuple[float, list[float]]] = {}


class LapError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def sections(lap_ms: float, gates: list[float]) -> list[float]:
    """The 21 section times: line to gate 1, gate to gate, last gate to the line."""
    marks = [0.0, *gates, lap_ms]
    return [b - a for a, b in pairwise(marks)]


def check_lap(lap: LapIn, ideal_lap_s: float, ideal_gates_s: list[float]) -> None:
    """Raise LapError unless the lap is physically plausible for this track."""
    g = lap.gates
    if g[0] <= 0 or any(b <= a for a, b in pairwise(g)) or g[-1] >= lap.lap_ms:
        raise LapError(422, "gate times must rise and fall inside the lap")
    if lap.lap_ms < LAP_FLOOR * ideal_lap_s * 1000:
        raise LapError(422, "lap is faster than the car can go on this track")
    ideal = sections(ideal_lap_s * 1000, [t * 1000 for t in ideal_gates_s])
    for got, best in zip(sections(lap.lap_ms, g), ideal, strict=True):
        if got < SECTION_FLOOR * best:
            raise LapError(422, "a section is faster than the car can go on this track")


async def _ideal(conn: AsyncConnection, circuit_id: str):
    track = await game.track(conn, circuit_id)
    if track is None:
        raise LapError(404, f"circuit {circuit_id} is not playable")
    key = (circuit_id, PHYSICS_VERSION, len(track.x), track.x[0], track.y[0], track.length_m)
    if key not in _ideal_cache:
        _ideal_cache[key] = ideal_gate_times(track.x, track.y, track.gates)
    return _ideal_cache[key]


# ---------------------------------------------------------------- race weeks


def _week(row, now: datetime) -> RaceWeek:
    opens, closes = row.race_start_utc - WEEK_BEFORE, row.race_start_utc + WEEK_AFTER
    return RaceWeek(
        event_id=row.id, season=row.season, name=row.name, opens_utc=opens, closes_utc=closes,
        open=opens <= now <= closes,
    )  # fmt: skip


async def open_weeks(conn: AsyncConnection, now: datetime | None = None) -> dict[str, RaceWeek]:
    """Race weeks open now, by circuit."""
    now = now or datetime.now(UTC)
    rows = await conn.execute(
        text(
            """
            select id, season, name, circuit_id, race_start_utc from events
            where race_start_utc - interval '7 days' <= :now
              and race_start_utc + interval '3 hours' >= :now
            """
        ),
        {"now": now},
    )
    return {r.circuit_id: _week(r, now) for r in rows}


async def _shown_week(conn: AsyncConnection, circuit_id: str, now: datetime) -> RaceWeek | None:
    """The open race week, else the latest closed one that has laps (a frozen board)."""
    row = (
        await conn.execute(
            text(
                """
                select e.id, e.season, e.name, e.race_start_utc from events e
                where e.circuit_id = :c and e.race_start_utc - interval '7 days' <= :now
                  and (e.race_start_utc + interval '3 hours' >= :now
                       or exists (select 1 from time_trial_bests b
                                  where b.circuit_id = :c and b.board = e.id::text))
                order by e.race_start_utc desc limit 1
                """
            ),
            {"c": circuit_id, "now": now},
        )
    ).first()
    return _week(row, now) if row else None


# ---------------------------------------------------------------- boards


def _ranked(rows) -> list[BoardRow]:
    out, prev, rank = [], None, 0
    for i, r in enumerate(rows, start=1):
        if r.lap_ms != prev:
            rank, prev = i, r.lap_ms
        out.append(BoardRow(rank=rank, nickname=r.nickname, lap_ms=r.lap_ms, set_at=r.set_at))
    return out


async def _board(conn: AsyncConnection, circuit_id: str, board: str, current_only: bool) -> Board:
    rows = await conn.execute(
        text(
            f"""
            select p.nickname, b.lap_ms, b.set_at from time_trial_bests b
            join players p on p.user_id = b.user_id
            where b.circuit_id = :c and b.board = :b and not p.hidden
              {"and b.physics_version = :v" if current_only else ""}
            order by b.lap_ms, b.set_at limit :n
            """
        ),
        {"c": circuit_id, "b": board, "v": PHYSICS_VERSION, "n": BOARD_SIZE},
    )
    return Board(rows=_ranked(rows.all()))


async def boards(conn: AsyncConnection, circuit_id: str, now: datetime | None = None) -> Boards:
    now = now or datetime.now(UTC)
    week = await _shown_week(conn, circuit_id, now)
    return Boards(
        circuit_id=circuit_id,
        all_time=await _board(conn, circuit_id, "all", current_only=True),
        race_week=week,
        # A frozen week keeps the laps set under the handling of its time.
        race_week_board=await _board(conn, circuit_id, str(week.event_id), current_only=week.open)
        if week
        else None,
    )


async def hall_of_fame(conn: AsyncConnection, now: datetime | None = None) -> HallOfFame:
    """The fastest lap of every race week that has closed."""
    now = now or datetime.now(UTC)
    rows = await conn.execute(
        text(
            """
            select distinct on (b.board) e.id, e.season, e.name, e.circuit_id,
                   c.name as circuit_name, p.nickname, b.lap_ms, e.race_start_utc
            from time_trial_bests b
            join players p on p.user_id = b.user_id
            join events e on e.id::text = b.board
            join circuits c on c.id = e.circuit_id
            where b.board <> 'all' and not p.hidden
              and e.race_start_utc + interval '3 hours' < :now
            order by b.board, b.lap_ms, b.set_at
            """
        ),
        {"now": now},
    )
    entries = [
        HallOfFameEntry(
            event_id=r.id,
            season=r.season,
            name=r.name,
            circuit_id=r.circuit_id,
            circuit_name=r.circuit_name,
            nickname=r.nickname,
            lap_ms=r.lap_ms,
        )
        for r in sorted(rows.all(), key=lambda r: r.race_start_utc, reverse=True)
    ]
    return HallOfFame(entries=entries)


# ---------------------------------------------------------------- writes (service role)

UPSERT = text(
    """
    insert into time_trial_bests (user_id, circuit_id, board, lap_ms, gates, physics_version)
    values (cast(:u as uuid), :c, :b, :ms, :g, :v)
    on conflict (user_id, circuit_id, board) do update
      set lap_ms = excluded.lap_ms, gates = excluded.gates,
          physics_version = excluded.physics_version, set_at = now()
      where excluded.lap_ms < time_trial_bests.lap_ms
         or time_trial_bests.physics_version <> excluded.physics_version
    returning lap_ms
    """
)
BUMP = text(
    """
    insert into usage_counters (key, day, count) values (:key, current_date, 1)
    on conflict (key, day) do update set count = usage_counters.count + 1
    returning count
    """
)


async def _rank(conn: AsyncConnection, circuit_id: str, board: str, lap_ms: int) -> int:
    faster = await conn.scalar(
        text(
            """
            select count(*) from time_trial_bests b join players p on p.user_id = b.user_id
            where b.circuit_id = :c and b.board = :b and b.physics_version = :v
              and not p.hidden and b.lap_ms < :ms
            """
        ),
        {"c": circuit_id, "b": board, "v": PHYSICS_VERSION, "ms": lap_ms},
    )
    return int(faster) + 1


async def save_lap(
    engine: AsyncEngine, user: User, lap: LapIn, now: datetime | None = None
) -> LapSaved:
    now = now or datetime.now(UTC)
    if lap.physics_version != PHYSICS["version"]:
        raise LapError(
            409, "The game has been updated. Refresh the page to drive the latest version."
        )
    async with engine.connect() as conn:
        if (
            await conn.scalar(
                text("select 1 from players where user_id = cast(:u as uuid)"), {"u": user.id}
            )
            is None
        ):
            raise LapError(409, "Choose a nickname before saving a time.")
        ideal_lap, ideal_gates = await _ideal(conn, lap.circuit_id)
        week = (await open_weeks(conn, now)).get(lap.circuit_id)
    check_lap(lap, ideal_lap, ideal_gates)
    async with engine.begin() as conn:
        if (await conn.execute(BUMP, {"key": f"laps:user:{user.id}"})).scalar_one() > DAILY_LAPS:
            raise LapError(429, f"You've saved {DAILY_LAPS} laps today; it resets at midnight UTC.")
        params = {
            "u": user.id,
            "c": lap.circuit_id,
            "ms": lap.lap_ms,
            "g": lap.gates,
            "v": PHYSICS_VERSION,
        }
        improved = (await conn.execute(UPSERT, {**params, "b": "all"})).first() is not None
        week_improved = False
        if week:
            week_improved = (
                await conn.execute(UPSERT, {**params, "b": str(week.event_id)})
            ).first() is not None
    async with engine.connect() as conn:
        best = await conn.scalar(
            text(
                "select lap_ms from time_trial_bests where user_id = cast(:u as uuid)"
                " and circuit_id = :c and board = :b"
            ),
            {"u": user.id, "c": lap.circuit_id, "b": "all"},
        )
        rank = await _rank(conn, lap.circuit_id, "all", best)
        week_best = week_rank = None
        if week:
            week_best = await conn.scalar(
                text(
                    "select lap_ms from time_trial_bests where user_id = cast(:u as uuid)"
                    " and circuit_id = :c and board = :b"
                ),
                {"u": user.id, "c": lap.circuit_id, "b": str(week.event_id)},
            )
            week_rank = await _rank(conn, lap.circuit_id, str(week.event_id), week_best)
    return LapSaved(
        improved=improved, best_ms=best, rank=rank, race_week=week, week_improved=week_improved,
        week_best_ms=week_best, week_rank=week_rank,
    )  # fmt: skip


async def my_laps(engine: AsyncEngine, user: User) -> list[MyLap]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text(
                """
                select circuit_id, board, lap_ms, set_at from time_trial_bests
                where user_id = cast(:u as uuid) and physics_version = :v
                order by circuit_id, board
                """
            ),
            {"u": user.id, "v": PHYSICS_VERSION},
        )
        return [MyLap(**r._mapping) for r in rows]
