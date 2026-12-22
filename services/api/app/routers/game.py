"""Racing game (decision 0054): circuits and tracks, time-trial boards, and saving laps."""

import math
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from ..auth import User, current_user
from ..caching import public_cache
from ..db import get_conn
from ..ratelimit import TokenBucket
from ..schemas.game import GameCircuit, GameTrack
from ..schemas.time_trials import Boards, HallOfFame, LapIn, LapSaved, MyLap
from ..services import game as service
from ..services import time_trials

router = APIRouter(tags=["game"])
Conn = Annotated[AsyncConnection, Depends(get_conn)]
Me = Annotated[User, Depends(current_user)]
CircuitId = Annotated[str, Path(pattern=r"^[a-z0-9_]{2,40}$")]

LAPS_PER_MINUTE = 6  # a real lap takes over a minute; this never limits real play


def lap_limiter() -> TokenBucket:
    return TokenBucket(LAPS_PER_MINUTE, burst=LAPS_PER_MINUTE)


def _short_cache(response: Response) -> None:
    response.headers["Cache-Control"] = "public, max-age=60"


@router.get(
    "/game/circuits", response_model=list[GameCircuit], dependencies=[Depends(public_cache)]
)
async def circuits(conn: Conn):
    """Circuits you can drive: an outline and a recorded pole lap to race against."""
    out = await service.circuits(conn)
    weeks = await time_trials.open_weeks(conn)
    return [c.model_copy(update={"race_week": weeks.get(c.id)}) for c in out]


@router.get(
    "/game/circuits/{circuit_id}", response_model=GameTrack, dependencies=[Depends(public_cache)]
)
async def track(conn: Conn, circuit_id: CircuitId):
    """Centerline in metres (start line first), gates, the pole-lap ghost and the physics."""
    result = await service.track(conn, circuit_id)
    if result is None:
        raise HTTPException(404, f"circuit {circuit_id} is not playable")
    return result


@router.get("/game/circuits/{circuit_id}/boards", response_model=Boards)
async def boards(response: Response, conn: Conn, circuit_id: CircuitId):
    """All-time board and the open (or latest frozen) race-week board, by nickname."""
    _short_cache(response)
    if await service.track(conn, circuit_id) is None:
        raise HTTPException(404, f"circuit {circuit_id} is not playable")
    return await time_trials.boards(conn, circuit_id)


@router.get("/game/hall-of-fame", response_model=HallOfFame)
async def hall_of_fame(response: Response, conn: Conn):
    """The fastest lap of every finished race week."""
    _short_cache(response)
    return await time_trials.hall_of_fame(conn)


@router.post("/me/laps", response_model=LapSaved)
async def save_lap(body: LapIn, request: Request, response: Response, user: Me):
    """Check a lap against the game's physics and keep it if it's a personal best."""
    response.headers["Cache-Control"] = "private, no-store"
    wait = request.app.state.lap_limiter.take(user.id)
    if wait:
        secs = max(1, math.ceil(wait))
        raise HTTPException(
            429, f"too many laps; try again in {secs} s", headers={"Retry-After": str(secs)}
        )
    try:
        return await time_trials.save_lap(request.app.state.engine, user, body)
    except time_trials.LapError as err:
        raise HTTPException(err.status, err.detail) from err


@router.get("/me/laps", response_model=list[MyLap])
async def my_laps(request: Request, response: Response, user: Me):
    response.headers["Cache-Control"] = "private, no-store"
    return await time_trials.my_laps(request.app.state.engine, user)
