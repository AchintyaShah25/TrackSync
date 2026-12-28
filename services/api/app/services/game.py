"""Racing game data (decision 0054): circuits with an outline and a recorded pole lap.

The outline comes from the newest pole lap (decision 0007), so the ghost is that same lap:
same frame, same direction. Everything is scaled to metres with the circuit's official
length, and the centerline is rotated so index 0 is the start line.
"""

from __future__ import annotations

import math

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from ..schemas.game import GATES, TRACK_WIDTH_M, Corner, GameCircuit, GameTrack, Ghost, PoleLap
from .common import event_drivers
from .events import lap_fractions
from .game_physics import PHYSICS, brake_points, ideal_gate_times

MINI_POINTS = 80

POLE_SQL = """
    select c.id, c.name, c.locality, c.country, c.length_m, c.outline, c.corners,
           e.id as event_id, e.season, e.name as event_name,
           t.driver_id, t.lap_time_ms, t.points
    from circuits c
    join lateral (
        -- the event whose pole lap drew the outline, else the newest with qualifying laps
        select e.* from events e
        where e.circuit_id = c.id
          and exists (select 1 from fastest_lap_traces q
                      where q.event_id = e.id and q.session = 'Q')
        order by (e.id = c.outline_event_id) desc, e.race_start_utc desc nulls last
        limit 1
    ) e on true
    join lateral (
        select * from fastest_lap_traces q
        where q.event_id = e.id and q.session = 'Q'
        order by q.lap_time_ms, q.driver_id limit 1
    ) t on true
    where c.outline is not null and c.length_m is not null {where}
    order by c.name
"""


def perimeter(x: list[float], y: list[float]) -> float:
    """Length of the closed polyline."""
    n = len(x)
    return sum(math.hypot(x[(i + 1) % n] - x[i], y[(i + 1) % n] - y[i]) for i in range(n))


def oriented(x: list[float], y: list[float], sx: float, sy: float, nx: float, ny: float):
    """The outline rotated to start nearest (sx, sy), facing towards (nx, ny), the pole
    lap's first two points. Returns (x, y) lists."""
    n = len(x)
    start = min(range(n), key=lambda i: (x[i] - sx) ** 2 + (y[i] - sy) ** 2)
    xs, ys = x[start:] + x[:start], y[start:] + y[:start]
    dx, dy = nx - sx, ny - sy
    ahead_next = (xs[1 % n] - xs[0]) * dx + (ys[1 % n] - ys[0]) * dy
    ahead_prev = (xs[-1] - xs[0]) * dx + (ys[-1] - ys[0]) * dy
    if ahead_prev > ahead_next:  # outline runs against the driving direction
        xs = [xs[0], *reversed(xs[1:])]
        ys = [ys[0], *reversed(ys[1:])]
    return xs, ys


def gate_fractions(n: int = GATES) -> list[float]:
    """Gates at the middle of n equal sections, so none sits on the start line."""
    return [round((k + 0.5) / n, 4) for k in range(n)]


def ghost_times(d: list[float], t: list[float], lap_ms: int, fractions: list[float]) -> list[int]:
    """The pole lap's elapsed ms at each distance share (interpolating t against d)."""
    total = d[-1] or 1.0
    shares = [v / total for v in d]
    out, j = [], 0
    for f in fractions:
        while j < len(shares) - 2 and shares[j + 1] < f:
            j += 1
        span = shares[j + 1] - shares[j]
        k = (f - shares[j]) / span if span > 0 else 0.0
        out.append(round((t[j] + (t[j + 1] - t[j]) * k) * lap_ms))
    return out


def _pole(row, driver) -> dict:
    return {
        "driver": driver,
        "season": row.season,
        "event_name": row.event_name,
        "lap_time_ms": row.lap_time_ms,
    }


async def circuits(conn: AsyncConnection) -> list[GameCircuit]:
    rows = (await conn.execute(text(POLE_SQL.format(where="")))).all()
    out = []
    for r in rows:
        drivers = await event_drivers(conn, r.event_id)
        x, y = r.outline["x"], r.outline["y"]
        step = max(1, len(x) // MINI_POINTS)
        out.append(
            GameCircuit(
                id=r.id,
                name=r.name,
                locality=r.locality,
                country=r.country,
                length_m=r.length_m,
                pole=PoleLap(**_pole(r, drivers[r.driver_id])),
                outline=[[round(x[i], 4), round(y[i], 4)] for i in range(0, len(x), step)],
            )
        )
    return out


async def track(conn: AsyncConnection, circuit_id: str) -> GameTrack | None:
    row = (
        await conn.execute(text(POLE_SQL.format(where="and c.id = :id")), {"id": circuit_id})
    ).first()
    if row is None:
        return None
    drivers = await event_drivers(conn, row.event_id)
    pts = row.points
    ox, oy = row.outline["x"], row.outline["y"]
    scale = row.length_m / perimeter(ox, oy)  # metres per outline unit
    xs, ys = oriented(ox, oy, pts["x"][0], pts["y"][0], pts["x"][1], pts["y"][1])
    fractions = gate_fractions()
    t = lap_fractions(pts["d"], pts["speed"])
    cx, cy = [v * scale for v in xs], [v * scale for v in ys]
    ideal_s, _ = ideal_gate_times(cx, cy, fractions)
    return GameTrack(
        id=row.id,
        name=row.name,
        length_m=row.length_m,
        width_m=TRACK_WIDTH_M,
        x=[round(v, 2) for v in cx],
        y=[round(v, 2) for v in cy],
        gates=fractions,
        ghost_gate_ms=ghost_times(pts["d"], t, row.lap_time_ms, fractions),
        ghost=Ghost(
            **_pole(row, drivers[row.driver_id]),
            x=[round(v * scale, 2) for v in pts["x"]],
            y=[round(v * scale, 2) for v in pts["y"]],
            t=t,
        ),
        corners=[
            Corner(
                number=c["number"],
                letter=c.get("letter", ""),
                x=round(c["x"] * scale, 1),
                y=round(c["y"] * scale, 1),
            )
            for c in (row.corners or [])
        ],
        physics=PHYSICS,
        ideal_lap_ms=round(ideal_s * 1000),
        brake_points=brake_points(cx, cy),
    )
