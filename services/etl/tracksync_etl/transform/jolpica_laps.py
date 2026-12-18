"""Jolpica lap times and pit stops → laps and stints rows, for seasons before 2023.

OpenF1 starts in 2023; before that the only free lap data is Jolpica's (decision 0045):
lap time and running position per lap from 1996, pit stops from 2011. There are no tyre
compounds, tyre ages, track status or accuracy flags, so those stay null/false. Stints are
derived from pit stops, so a season without pit data gets no stints at all rather than a
misleading one-stint race for everyone.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any

Row = dict[str, Any]


def _stop_laps(pits: list[Row]) -> dict[str, list[int]]:
    """driver → sorted distinct laps on which they pitted (the in-lap)."""
    out: dict[str, set[int]] = defaultdict(set)
    for p in pits:
        if p.get("lap"):
            out[p["driver_id"]].add(int(p["lap"]))
    return {d: sorted(laps) for d, laps in out.items()}


def build_laps(
    *, event_id: int, session: str, laps: list[Row], pits: list[Row], has_pit_data: bool
) -> list[Row]:
    """One row per driver lap. `has_pit_data` is False before 2011 (Jolpica has no stops)."""
    stops = _stop_laps(pits)
    rows: dict[tuple[str, int], Row] = {}
    for lap in laps:
        driver, n = lap["driver_id"], int(lap["lap"])
        if n < 1:
            continue
        mine = stops.get(driver, [])
        pit_in = n in mine
        pit_out = (n - 1) in mine
        stint = (sum(1 for s in mine if s < n) + 1) if has_pit_data else None
        rows[(driver, n)] = {
            "event_id": event_id,
            "session": session,
            "driver_id": driver,
            "lap": n,
            "lap_time_ms": lap.get("lap_time_ms"),
            "compound": None,
            "tyre_life": None,
            "stint": stint,
            "position": lap.get("position"),
            "pit_in": pit_in,
            "pit_out": pit_out,
            "track_status": None,
            "is_accurate": False,
            "deleted": False,
        }
    return sorted(rows.values(), key=lambda r: (r["driver_id"], r["lap"]))


def build_stints(*, event_id: int, session: str, lap_rows: list[Row], pits: list[Row]) -> list[Row]:
    """Stints with an unknown compound, split at each pit stop.

    Each stint runs from the lap after a stop (or lap 1) to the next in-lap; the last ends
    at the driver's last timed lap. Stops after a driver's last lap (a retirement in the
    pits) don't open an empty stint.
    """
    last_lap: dict[str, int] = {}
    for r in lap_rows:
        last_lap[r["driver_id"]] = max(last_lap.get(r["driver_id"], 0), r["lap"])
    stops = _stop_laps(pits)
    rows = []
    for driver, end in sorted(last_lap.items()):
        start, n = 1, 1
        for stop in stops.get(driver, []):
            if stop >= end:
                break
            if stop >= start:
                rows.append(_stint(event_id, session, driver, n, start, stop))
                n += 1
                start = stop + 1
        rows.append(_stint(event_id, session, driver, n, start, end))
    return rows


def _stint(event_id: int, session: str, driver: str, n: int, start: int, end: int) -> Row:
    return {
        "event_id": event_id,
        "session": session,
        "driver_id": driver,
        "stint": n,
        "compound": None,
        "start_lap": start,
        "end_lap": end,
    }
