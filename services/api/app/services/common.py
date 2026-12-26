"""Shared query fragments."""

from datetime import datetime

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from ..schemas.common import DriverRef

# Drivers who took part in an event, with the team they drove for there.
EVENT_DRIVERS = text(
    """
    select distinct on (d.id)
           d.id, d.code, d.full_name, d.number, r.team_id, t.name as team_name, t.color_hex
    from results r
    join drivers d on d.id = r.driver_id
    join events e on e.id = r.event_id
    left join teams t on t.id = r.team_id and t.season = e.season
    where r.event_id = :event_id
    order by d.id, (r.session = 'R') desc
    """
)


def driver_ref(row) -> DriverRef:
    return DriverRef(
        id=row.id,
        code=row.code,
        full_name=row.full_name,
        number=row.number,
        team_id=row.team_id,
        team_name=row.team_name,
        color_hex=row.color_hex,
    )


async def event_drivers(conn: AsyncConnection, event_id: int) -> dict[str, DriverRef]:
    rows = (await conn.execute(EVENT_DRIVERS, {"event_id": event_id})).all()
    return {r.id: driver_ref(r) for r in rows}


def ahead(pa: int | None, pb: int | None) -> int:
    """Who finished ahead: 1 for a, -1 for b, 0 when neither was classified.

    A classified result beats an unclassified one (None); otherwise the lower position wins.
    Shared by the season teammate battles and the chat head-to-head (decision 0051).
    """
    if pa is None and pb is None:
        return 0
    if pb is None or (pa is not None and pa < pb):
        return 1
    return -1


async def entry_list(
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
