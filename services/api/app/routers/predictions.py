"""Race prediction leaderboard (decision 0053). Public reads; signed-in writes via the API."""

import math
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from ..auth import User, current_user
from ..db import get_conn
from ..ratelimit import TokenBucket
from ..schemas.predictions import (
    Leaderboard,
    MyPredictions,
    OpenResponse,
    Player,
    PlayerIn,
    Prediction,
    PredictionIn,
)
from ..services import predictions as service

router = APIRouter(tags=["predictions"])
Me = Annotated[User, Depends(current_user)]
Conn = Annotated[AsyncConnection, Depends(get_conn)]

WRITES_PER_MINUTE = 10


def write_limiter() -> TokenBucket:
    return TokenBucket(WRITES_PER_MINUTE, burst=WRITES_PER_MINUTE)


def _limit(request: Request, user: User) -> None:
    wait = request.app.state.prediction_limiter.take(user.id)
    if wait:
        seconds = max(1, math.ceil(wait))
        raise HTTPException(
            429,
            f"too many changes; try again in {seconds} s",
            headers={"Retry-After": str(seconds)},
        )


async def _call(fn, *args):
    try:
        return await fn(*args)
    except service.PredictionError as err:
        raise HTTPException(err.status, err.detail) from err


def _private(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"


@router.get("/predictions/open", response_model=OpenResponse)
async def open_race(response: Response, conn: Conn):
    """The next race still open for predictions, or the off-season."""
    response.headers["Cache-Control"] = "public, max-age=300"
    return await service.open_race(conn)


@router.get("/predictions/leaderboard/{season}", response_model=Leaderboard)
async def leaderboard(response: Response, conn: Conn, season: int = Path(ge=2023, le=2100)):
    """Top players of a season by points (nicknames only)."""
    response.headers["Cache-Control"] = "public, max-age=600"
    return await service.leaderboard(conn, season)


@router.get("/me/player", response_model=Player)
async def get_player(request: Request, response: Response, user: Me):
    _private(response)
    return await _call(service.get_player, request.app.state.engine, user)


@router.put("/me/player", response_model=Player)
async def put_player(body: PlayerIn, request: Request, response: Response, user: Me):
    _private(response)
    _limit(request, user)
    return await _call(service.set_player, request.app.state.engine, user, body.nickname)


@router.get("/me/predictions", response_model=MyPredictions)
async def my_predictions(
    request: Request,
    response: Response,
    user: Me,
    season: Annotated[int | None, Query(ge=2023, le=2100)] = None,
):
    _private(response)
    return await _call(
        service.my_predictions, request.app.state.engine, user, season or datetime.now(UTC).year
    )


@router.put("/me/predictions/{event_id}", response_model=Prediction)
async def put_prediction(
    event_id: int, body: PredictionIn, request: Request, response: Response, user: Me
):
    _private(response)
    _limit(request, user)
    return await _call(service.put_prediction, request.app.state.engine, user, event_id, body)
