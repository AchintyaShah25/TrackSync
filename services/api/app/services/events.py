from racemodel.events import periods as race_periods
from racemodel.events import race_sequence
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from ..schemas.events import (
    Availability,
    EventDetail,
    LapChartResponse,
    LapChartSeries,
    LapRow,
    LapsPage,
    ReplayLine,
    ReplayPeriod,
    ReplayResponse,
    ResultRow,
    StintRow,
    StrategyResponse,
    Trace,
    TracesResponse,
)
from .common import event_drivers
from .seasons import EVENT_COLUMNS

MAX_TRACE_DRIVERS = 3


async def get_event(conn: AsyncConnection, event_id: int) -> EventDetail | None:
    row = (
        await conn.execute(
            text(
                f"""
                select {EVENT_COLUMNS},
                  (select coalesce(array_agg(distinct session), '{{}}') from results
                   where event_id = e.id) as data_sessions,
                  (select coalesce(array_agg(distinct session), '{{}}') from fastest_lap_traces
                   where event_id = e.id) as trace_sessions,
                  (select max(lap) from laps where event_id = e.id and session = 'R') as total_laps,
                  exists (select 1 from laps where event_id = e.id and session = 'R'
                          and position is not null) as has_positions,
                  exists (select 1 from laps where event_id = e.id and session = 'R'
                          and pit_in) as has_pit_stops,
                  exists (select 1 from stints where event_id = e.id and session = 'R')
                    as has_stints,
                  exists (select 1 from stints where event_id = e.id and session = 'R'
                          and compound is not null) as has_compounds,
                  exists (select 1 from circuit_model_params p where p.circuit_id = e.circuit_id)
                    as has_model
                from events e join circuits c on c.id = e.circuit_id
                where e.id = :id
                """
            ),
            {"id": event_id},
        )
    ).first()
    if row is None:
        return None
    drivers = await event_drivers(conn, event_id)
    order = (
        await conn.execute(
            text(
                """
                select driver_id from results where event_id = :id
                order by (session = 'R') desc, position nulls last, driver_id
                """
            ),
            {"id": event_id},
        )
    ).scalars()
    ordered = list(dict.fromkeys(d for d in order if d in drivers))
    data = dict(row._mapping)
    flags = {k: data.pop(k) for k in list(data) if k.startswith("has_") and k != "has_data"}
    data["data_sessions"] = sorted(data["data_sessions"])
    data["trace_sessions"] = sorted(data["trace_sessions"])
    availability = Availability(
        laps=data["total_laps"] is not None,
        positions=flags["has_positions"],
        stints=flags["has_stints"],
        compounds=flags["has_compounds"],
        pit_stops=flags["has_pit_stops"],
        traces=bool(data["trace_sessions"]),
        forecast=flags["has_compounds"] and flags["has_model"],
        replay=data["total_laps"] is not None and "R" in data["trace_sessions"],
    )
    return EventDetail(**data, drivers=[drivers[d] for d in ordered], availability=availability)


async def event_exists(conn: AsyncConnection, event_id: int) -> bool:
    row = await conn.execute(text("select 1 from events where id = :id"), {"id": event_id})
    return row.first() is not None


async def get_results(conn: AsyncConnection, event_id: int, session: str) -> list[ResultRow]:
    drivers = await event_drivers(conn, event_id)
    rows = await conn.execute(
        text(
            """
            select driver_id, position, grid, points, status, time_ms, laps from results
            where event_id = :id and session = :s
            order by position nulls last, driver_id
            """
        ),
        {"id": event_id, "s": session},
    )
    return [
        ResultRow(
            position=r.position,
            driver=drivers[r.driver_id],
            grid=r.grid,
            points=r.points,
            status=r.status,
            time_ms=r.time_ms,
            laps=r.laps,
        )
        for r in rows
        if r.driver_id in drivers
    ]


def _parse_cursor(cursor: str | None) -> tuple[str, int]:
    if not cursor:
        return "", 0
    driver, _, lap = cursor.rpartition(":")
    return driver, int(lap)


async def get_laps(
    conn: AsyncConnection,
    event_id: int,
    session: str,
    drivers: list[str] | None,
    limit: int,
    cursor: str | None,
) -> LapsPage:
    """Keyset pagination on (driver_id, lap)."""
    after_driver, after_lap = _parse_cursor(cursor)
    rows = (
        await conn.execute(
            text(
                """
                select driver_id, lap, lap_time_ms, compound, tyre_life, stint, position,
                       pit_in, pit_out, track_status, is_accurate
                from laps
                where event_id = :id and session = :s
                  and (cast(:drivers as text[]) is null
                       or driver_id = any(cast(:drivers as text[])))
                  and (driver_id, lap) > (:after_driver, :after_lap)
                order by driver_id, lap
                limit :limit
                """
            ),
            {
                "id": event_id,
                "s": session,
                "drivers": drivers,
                "after_driver": after_driver,
                "after_lap": after_lap,
                "limit": limit + 1,
            },
        )
    ).all()
    items = [LapRow.model_validate(r._mapping) for r in rows[:limit]]
    next_cursor = f"{items[-1].driver_id}:{items[-1].lap}" if len(rows) > limit else None
    return LapsPage(items=items, next_cursor=next_cursor)


async def get_lapchart(conn: AsyncConnection, event_id: int, session: str) -> LapChartResponse:
    """Positions and lap times per driver in one small columnar payload (decision 0046).

    About 1,100 laps a race; as columns this is ~10 KB gzipped, against ~100 KB for the
    row-per-lap /laps pages.
    """
    drivers = await event_drivers(conn, event_id)
    results = {
        r.driver_id: r
        for r in await conn.execute(
            text(
                "select driver_id, position, grid from results "
                "where event_id = :id and session = :s"
            ),
            {"id": event_id, "s": session},
        )
    }
    series: dict[str, LapChartSeries] = {}
    for r in await conn.execute(
        text(
            """
            select driver_id, lap, position, lap_time_ms, pit_in from laps
            where event_id = :id and session = :s order by driver_id, lap
            """
        ),
        {"id": event_id, "s": session},
    ):
        if r.driver_id not in drivers:
            continue
        res = results.get(r.driver_id)
        s = series.get(r.driver_id)
        if s is None:
            grid = res.grid if res is not None and res.grid else None  # 0 = pit-lane start
            s = series[r.driver_id] = LapChartSeries(
                driver_id=r.driver_id, grid=grid, laps=[], positions=[], lap_time_ms=[], pit_laps=[]
            )
        s.laps.append(r.lap)
        s.positions.append(r.position)
        s.lap_time_ms.append(r.lap_time_ms)
        if r.pit_in:
            s.pit_laps.append(r.lap)

    def finish(d: str) -> tuple:
        res = results.get(d)
        pos = res.position if res is not None else None
        return (pos is None, pos or 99, -len(series[d].laps), drivers[d].code)

    order = sorted(series, key=finish)
    return LapChartResponse(
        event_id=event_id,
        session=session,
        total_laps=max((s.laps[-1] for s in series.values()), default=0),
        drivers=[drivers[d] for d in order],
        series=[series[d] for d in order],
    )


async def get_strategy(conn: AsyncConnection, event_id: int, session: str) -> StrategyResponse:
    drivers = await event_drivers(conn, event_id)
    finish = dict(
        (
            await conn.execute(
                text(
                    """
                    select driver_id, position from results
                    where event_id = :id and session = :s
                    """
                ),
                {"id": event_id, "s": session},
            )
        ).all()
    )
    stints = [
        StintRow.model_validate(r._mapping)
        for r in await conn.execute(
            text(
                """
                select driver_id, stint, compound, start_lap, end_lap from stints
                where event_id = :id and session = :s order by driver_id, stint
                """
            ),
            {"id": event_id, "s": session},
        )
    ]
    total = (
        await conn.execute(
            text("select max(lap) from laps where event_id = :id and session = :s"),
            {"id": event_id, "s": session},
        )
    ).scalar()
    with_stints = {s.driver_id for s in stints}
    ordered = sorted(
        (d for d in drivers.values() if d.id in with_stints),
        key=lambda d: (finish.get(d.id) is None, finish.get(d.id) or 99, d.code),
    )
    return StrategyResponse(
        session=session,
        total_laps=total or max((s.end_lap for s in stints), default=0),
        drivers=ordered,
        finish_position={d.id: finish.get(d.id) for d in ordered},
        stints=[s for s in stints if s.driver_id in drivers],
    )


async def get_traces(
    conn: AsyncConnection, event_id: int, session: str, codes: list[str]
) -> TracesResponse | None:
    """Traces for up to MAX_TRACE_DRIVERS drivers, selected by 3-letter code (e.g. VER)."""
    circuit = (
        await conn.execute(text("select circuit_id from events where id = :id"), {"id": event_id})
    ).scalar()
    if circuit is None:
        return None
    drivers = await event_drivers(conn, event_id)
    by_code = {d.code.upper(): d for d in drivers.values()}
    wanted = [by_code[c] for c in dict.fromkeys(c.upper() for c in codes) if c in by_code]
    rows = (
        await conn.execute(
            text(
                """
                select driver_id, lap, lap_time_ms, points from fastest_lap_traces
                where event_id = :id and session = :s and driver_id = any(:ids)
                """
            ),
            {"id": event_id, "s": session, "ids": [d.id for d in wanted]},
        )
    ).all()
    by_id = {r.driver_id: r for r in rows}
    traces = [
        Trace(
            driver=d,
            lap=by_id[d.id].lap,
            lap_time_ms=by_id[d.id].lap_time_ms,
            points=by_id[d.id].points,
        )
        for d in wanted
        if d.id in by_id
    ]
    return TracesResponse(event_id=event_id, session=session, circuit_id=circuit, traces=traces)


def lap_fractions(d: list[float], speed_kmh: list[float]) -> list[float]:
    """Share of the lap time elapsed at each trace point (decision 0052).

    Time between points is distance over the mean speed of the two (km/h -> m/s), with a
    floor of 1 m/s so a stationary sample cannot make time jump. Normalized to 0..1.
    """
    if len(d) < 2:
        return [0.0] * len(d)
    t = [0.0]
    for i in range(1, len(d)):
        v = max((speed_kmh[i] + speed_kmh[i - 1]) / 2 / 3.6, 1.0)
        t.append(t[-1] + max(d[i] - d[i - 1], 0.0) / v)
    total = t[-1] or 1.0
    return [round(x / total, 5) for x in t]


async def get_replay(conn: AsyncConnection, event_id: int) -> ReplayResponse | None:
    """The race's fastest lap as a path, plus safety-car periods, for the Replay tab."""
    ref = (
        await conn.execute(
            text(
                """
                select driver_id, lap, lap_time_ms, points from fastest_lap_traces
                where event_id = :id and session = 'R'
                order by lap_time_ms, driver_id limit 1
                """
            ),
            {"id": event_id},
        )
    ).first()
    total = (
        await conn.execute(
            text("select max(lap) from laps where event_id = :id and session = 'R'"),
            {"id": event_id},
        )
    ).scalar()
    if ref is None or total is None:
        return None
    drivers = await event_drivers(conn, event_id)
    pts = ref.points
    status = (
        await conn.execute(
            text("select lap, track_status from laps where event_id = :id and session = 'R'"),
            {"id": event_id},
        )
    ).all()
    found = race_periods(race_sequence([(r.lap, r.track_status) for r in status]))
    return ReplayResponse(
        event_id=event_id,
        total_laps=total,
        reference=ReplayLine(
            driver=drivers[ref.driver_id],
            lap=ref.lap,
            lap_time_ms=ref.lap_time_ms,
            x=[round(v, 4) for v in pts["x"]],
            y=[round(v, 4) for v in pts["y"]],
            t=lap_fractions(pts["d"], pts["speed"]),
        ),
        periods=[
            ReplayPeriod(kind=p.kind, start_lap=p.start, end_lap=p.start + p.length - 1)
            for p in found
        ],
    )
