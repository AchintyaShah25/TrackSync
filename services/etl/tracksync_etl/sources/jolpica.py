"""Jolpica-F1 (Ergast-compatible) access through FastF1's interface.

Gives the schedule, official results, standings, and the stable Jolpica IDs we use as
primary keys (docs/decisions/0005). For seasons before 2023 it also gives lap times and
pit stops (decision 0045). Returns plain pandas DataFrames, or lists of dicts for laps.
"""

from __future__ import annotations

import functools
import logging
import time

import pandas as pd
import requests

log = logging.getLogger(__name__)


RATE_LIMIT_DELAY = 60.0
# FastF1 allows 200 Jolpica calls an hour and raises RateLimitExceededError past that. Its
# limiter records refused calls too, so wait in steps until the oldest call ages out.
HOURLY_LIMIT_WAIT = 300.0
HOURLY_LIMIT_WAITS = 15  # 75 minutes: always enough for a one-hour window
PAGE_SIZE = 100  # Jolpica's maximum page size
# Jolpica server-side failures (FastF1 reports only the HTTP reason phrase). On 2026-12-18
# Jolpica answered 502, then 530 with no reason, for a while; the 2022 backfill lost its
# last two races and the standings. Waits add up to ~28 minutes before an event fails.
SERVER_ERROR_REASONS = (
    "'Bad Gateway'",
    "'Service Unavailable'",
    "'Gateway Timeout'",
    "'Internal Server Error'",
    "'<none>'",
    "'None'",
    "''",
)
SERVER_ERROR_WAITS = (60.0, 120.0, 300.0, 600.0, 600.0)


def _is_rate_limited(exc: Exception) -> bool:
    """FastF1 reports Jolpica's HTTP 429 as ErgastInvalidRequestError('... Too Many Requests')."""
    from fastf1.exceptions import ErgastInvalidRequestError

    return isinstance(exc, ErgastInvalidRequestError) and "Too Many Requests" in str(exc)


def _is_server_error(exc: Exception) -> bool:
    """A Jolpica 5xx (or 530 with no reason) surfaced by FastF1; not a real bad request."""
    from fastf1.exceptions import ErgastInvalidRequestError

    if not isinstance(exc, ErgastInvalidRequestError):
        return False
    text = str(exc)
    return any(f"Server response: {reason}" in text for reason in SERVER_ERROR_REASONS)


def _is_hourly_limit(exc: Exception) -> bool:
    from fastf1.exceptions import RateLimitExceededError

    return isinstance(exc, RateLimitExceededError)


def retry_transient(fn=None, *, attempts: int = 4, base_delay: float = 5.0, sleep=time.sleep):
    """Retry dropped connections, timeouts and rate limits (FastF1's Ergast client doesn't).

    During the 2026-11-14 backfill, Zandvoort 2024 failed first on a dropped connection, then
    on a Jolpica 429 when re-run quickly after the 2023 re-run. A deep backfill (decision
    0045) also reaches FastF1's own 200 calls/hour cap; that waits without using up
    `attempts`.
    """

    def wrap(f):
        @functools.wraps(f)
        def inner(*args, **kwargs):
            hourly_waits = 0
            server_waits = 0
            attempt = 0
            while True:
                attempt += 1
                try:
                    return f(*args, **kwargs)
                except Exception as exc:
                    if _is_hourly_limit(exc) and hourly_waits < HOURLY_LIMIT_WAITS:
                        hourly_waits += 1
                        attempt -= 1
                        log.info(
                            "FastF1's Jolpica limit reached (200 calls/h); waiting %.0fs (%d/%d)",
                            HOURLY_LIMIT_WAIT,
                            hourly_waits,
                            HOURLY_LIMIT_WAITS,
                        )
                        sleep(HOURLY_LIMIT_WAIT)
                        continue
                    if _is_server_error(exc) and server_waits < len(SERVER_ERROR_WAITS):
                        delay = SERVER_ERROR_WAITS[server_waits]
                        server_waits += 1
                        attempt -= 1
                        log.warning(
                            "Jolpica %s: server error (%s); retry in %.0fs (%d/%d)",
                            f.__name__,
                            str(exc).rsplit("Server response: ", 1)[-1],
                            delay,
                            server_waits,
                            len(SERVER_ERROR_WAITS),
                        )
                        sleep(delay)
                        continue
                    network = isinstance(exc, (requests.ConnectionError, requests.Timeout))
                    limited = _is_rate_limited(exc)
                    if not (network or limited) or attempt == attempts:
                        raise
                    delay = (
                        RATE_LIMIT_DELAY * attempt if limited else base_delay * 2 ** (attempt - 1)
                    )
                    log.warning(
                        "Jolpica %s failed (%s), retry %d in %.0fs", f.__name__, exc, attempt, delay
                    )
                    sleep(delay)

        return inner

    return wrap(fn) if fn else wrap


def _ergast():
    from fastf1.ergast import Ergast

    return Ergast(result_type="pandas", auto_cast=True)


def _first(resp) -> pd.DataFrame:
    return resp.content[0] if getattr(resp, "content", None) else pd.DataFrame()


@retry_transient
def schedule(season: int) -> pd.DataFrame:
    return _ergast().get_race_schedule(season)


@retry_transient
def race_results(season: int, rnd: int) -> pd.DataFrame:
    return _first(_ergast().get_race_results(season, rnd))


@retry_transient
def sprint_results(season: int, rnd: int) -> pd.DataFrame:
    return _first(_ergast().get_sprint_results(season, rnd))


@retry_transient
def qualifying_results(season: int, rnd: int) -> pd.DataFrame:
    return _first(_ergast().get_qualifying_results(season, rnd))


@retry_transient
def driver_standings(season: int) -> tuple[pd.DataFrame, int | None]:
    resp = _ergast().get_driver_standings(season)
    return _first(resp), _last_round(resp)


@retry_transient
def constructor_standings(season: int) -> tuple[pd.DataFrame, int | None]:
    resp = _ergast().get_constructor_standings(season)
    return _first(resp), _last_round(resp)


def _last_round(resp) -> int | None:
    desc = getattr(resp, "description", None)
    if desc is None or desc.empty:
        return None
    return int(desc["round"].iloc[-1])


def _all_pages(first) -> pd.DataFrame:
    """Concatenate every page of a paged Ergast response (Jolpica caps pages at 100 rows)."""
    frames, resp = [], first
    while True:
        frames.extend(df for df in (getattr(resp, "content", None) or []) if not df.empty)
        offset = int(resp._response_headers.get("offset", 0))
        limit = int(resp._response_headers.get("limit", 0))
        if limit <= 0 or offset + limit >= resp.total_results:
            break
        resp = _next_page(resp)
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


@retry_transient
def _next_page(resp):
    return resp.get_next_result_page()


@retry_transient
def _lap_times_first(season: int, rnd: int):
    return _ergast().get_lap_times(season, rnd, limit=PAGE_SIZE)


@retry_transient
def _pit_stops_first(season: int, rnd: int):
    return _ergast().get_pit_stops(season, rnd, limit=PAGE_SIZE)


def lap_times(season: int, rnd: int) -> list[dict]:
    """Every timed race lap: [{driver_id, lap, position, lap_time_ms}] (laps from 1996)."""
    df = _all_pages(_lap_times_first(season, rnd))
    out = []
    for r in df.itertuples(index=False):
        t = getattr(r, "time", None)
        out.append(
            {
                "driver_id": r.driverId,
                "lap": int(r.number),
                "position": int(r.position) if pd.notna(r.position) else None,
                "lap_time_ms": int(t.total_seconds() * 1000) if pd.notna(t) else None,
            }
        )
    return out


def pit_stops(season: int, rnd: int) -> list[dict]:
    """Race pit stops: [{driver_id, stop, lap}]. Jolpica has none before 2011."""
    df = _all_pages(_pit_stops_first(season, rnd))
    return [
        {"driver_id": r.driverId, "stop": int(r.stop), "lap": int(r.lap)}
        for r in df.itertuples(index=False)
    ]
