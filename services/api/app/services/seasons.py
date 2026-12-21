from itertools import combinations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from ..schemas.seasons import (
    EventSummary,
    HeadToHeadCount,
    HeadToHeadPoints,
    Season,
    TeammatePair,
    TeammatesResponse,
    TeamTeammates,
)
from .common import ahead, driver_ref

COMPLETED = "e.race_start_utc < now() - interval '4 hours'"

EVENT_COLUMNS = """
    e.id, e.season, e.round, e.name, e.slug, e.format, e.circuit_id,
    c.name as circuit_name, c.locality, c.country, e.race_start_utc, e.sessions,
    exists (select 1 from results r where r.event_id = e.id and r.session = 'R') as has_data
"""


async def list_seasons(conn: AsyncConnection) -> list[Season]:
    rows = await conn.execute(
        text(
            f"""
            select s.year, count(e.id) as events,
                   count(e.id) filter (where {COMPLETED}) as completed
            from seasons s left join events e on e.season = s.year
            group by s.year order by s.year desc
            """
        )
    )
    return [Season(year=r.year, events=r.events, completed=r.completed) for r in rows]


async def list_events(conn: AsyncConnection, year: int) -> list[EventSummary] | None:
    exists = await conn.execute(text("select 1 from seasons where year = :y"), {"y": year})
    if exists.first() is None:
        return None
    rows = await conn.execute(
        text(
            f"""
            select {EVENT_COLUMNS}
            from events e join circuits c on c.id = e.circuit_id
            where e.season = :y order by e.round
            """
        ),
        {"y": year},
    )
    return [EventSummary.model_validate(r._mapping) for r in rows]


TEAMMATE_ROWS = text(
    """
    select e.id as event_id, r.session, r.team_id, r.position, r.points,
           d.id, d.code, d.full_name, d.number,
           t.name as team_name, t.color_hex, cs.position as team_rank
    from results r
    join events e on e.id = r.event_id
    join drivers d on d.id = r.driver_id
    left join teams t on t.id = r.team_id and t.season = e.season
    left join standings cs on cs.season = e.season and cs.kind = 'constructor'
                          and cs.entity_id = r.team_id
    where e.season = :y and r.session in ('R', 'Q', 'S')
    """
)


async def teammates(conn: AsyncConnection, year: int) -> TeammatesResponse | None:
    """Teammate head-to-heads for a season (decision 0051).

    A pair is two drivers who drove for the same team at the same event; only those shared
    events count, so a mid-season replacement forms a separate, smaller pair.
    """
    exists = await conn.execute(text("select 1 from seasons where year = :y"), {"y": year})
    if exists.first() is None:
        return None
    rows = (await conn.execute(TEAMMATE_ROWS, {"y": year})).all()
    teams: dict[str, dict] = {}
    # (team, event) -> session -> driver -> row
    sessions: dict[tuple[str, int], dict[str, dict[str, object]]] = {}
    for r in rows:
        team = teams.setdefault(
            r.team_id,
            {"name": r.team_name or r.team_id, "color": r.color_hex, "rank": r.team_rank,
             "drivers": {}},
        )  # fmt: skip
        team["drivers"].setdefault(r.id, driver_ref(r))
        sessions.setdefault((r.team_id, r.event_id), {}).setdefault(r.session, {})[r.id] = r

    out: list[TeamTeammates] = []
    for team_id, team in teams.items():
        events = {ev: s for (t, ev), s in sessions.items() if t == team_id}
        pairs = []
        for a_id, b_id in combinations(sorted(team["drivers"]), 2):
            shared = [s for s in events.values() if _both(s, a_id, b_id)]
            if not shared:
                continue
            q, r_, pts = [0, 0], [0, 0], [0.0, 0.0]
            for s in shared:
                for code, tally in (("Q", q), ("R", r_)):
                    pair = s.get(code, {})
                    if a_id in pair and b_id in pair:
                        won = ahead(pair[a_id].position, pair[b_id].position)
                        if won:
                            tally[0 if won > 0 else 1] += 1
                for code in ("R", "S"):
                    pair = s.get(code, {})
                    pts[0] += pair[a_id].points if a_id in pair else 0
                    pts[1] += pair[b_id].points if b_id in pair else 0
            drivers = [team["drivers"][a_id], team["drivers"][b_id]]
            # The pair leader goes first: more points, then more qualifying wins.
            if (pts[1], q[1]) > (pts[0], q[0]):
                drivers.reverse()
                q, r_, pts = q[::-1], r_[::-1], pts[::-1]
            pairs.append(
                TeammatePair(
                    a=drivers[0],
                    b=drivers[1],
                    shared_rounds=len(shared),
                    qualifying=HeadToHeadCount(a=q[0], b=q[1]),
                    races=HeadToHeadCount(a=r_[0], b=r_[1]),
                    points=HeadToHeadPoints(a=pts[0], b=pts[1]),
                )
            )
        if pairs:
            pairs.sort(key=lambda p: -p.shared_rounds)
            out.append(
                TeamTeammates(
                    team_id=team_id,
                    team_name=team["name"],
                    color_hex=team["color"],
                    pairs=pairs,
                )
            )
    rank = {t: (teams[t]["rank"] is None, teams[t]["rank"] or 0, teams[t]["name"]) for t in teams}
    out.sort(key=lambda t: rank[t.team_id])
    return TeammatesResponse(season=year, teams=out)


def _both(event_sessions: dict, a_id: str, b_id: str) -> bool:
    """Both drivers took part in this event for the team (race or qualifying)."""
    return any(a_id in s and b_id in s for s in event_sessions.values())
