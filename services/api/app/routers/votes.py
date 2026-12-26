"""Fan verdict: driver of the day vote and race rating (decision 0055).

Public totals; signed-in votes through the API only.
"""

import math
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from sqlalchemy.ext.asyncio import AsyncConnection

from ..auth import User, current_user
from ..db import get_conn
from ..ratelimit import TokenBucket
from ..schemas.votes import MyVote, OpenVoteResponse, SeasonRatings, Verdict, VoteIn
from ..services import votes as service

router = APIRouter(tags=["votes"])
Me = Annotated[User, Depends(current_user)]
Conn = Annotated[AsyncConnection, Depends(get_conn)]
EventId = Annotated[int, Path(ge=1)]

VOTES_PER_MINUTE = 10


def vote_limiter() -> TokenBucket:
    return TokenBucket(VOTES_PER_MINUTE, burst=VOTES_PER_MINUTE)


def _limit(request: Request, user: User) -> None:
    wait = request.app.state.vote_limiter.take(user.id)
    if wait:
        seconds = max(1, math.ceil(wait))
        raise HTTPException(
            429,
            f"too many votes; try again in {seconds} s",
            headers={"Retry-After": str(seconds)},
        )


async def _call(fn, *args):
    try:
        return await fn(*args)
    except service.VoteError as err:
        raise HTTPException(err.status, err.detail) from err


def _private(response: Response) -> None:
    response.headers["Cache-Control"] = "private, no-store"


@router.get("/events/{event_id}/verdict", response_model=Verdict)
async def verdict(event_id: EventId, response: Response, conn: Conn):
    """Voting status and, once closed, the driver of the day and rating totals."""
    result = await _call(service.verdict, conn, event_id)
    response.headers["Cache-Control"] = (
        "public, max-age=86400" if result.status == "closed" else "public, max-age=60"
    )
    return result


@router.get("/votes/open", response_model=OpenVoteResponse)
async def open_vote(response: Response, conn: Conn):
    """The race whose voting window is open now, if any."""
    response.headers["Cache-Control"] = "public, max-age=300"
    return await service.open_vote(conn)


@router.get("/seasons/{year}/ratings", response_model=SeasonRatings)
async def season_ratings(response: Response, conn: Conn, year: int = Path(ge=2023, le=2100)):
    """Average fan rating and driver of the day for each closed race of a season."""
    response.headers["Cache-Control"] = "public, max-age=3600"
    return await service.season_ratings(conn, year)


@router.get("/me/votes/{event_id}", response_model=MyVote)
async def my_vote(event_id: EventId, request: Request, response: Response, user: Me):
    _private(response)
    return await _call(service.my_vote, request.app.state.engine, user, event_id)


@router.put("/me/votes/{event_id}", response_model=MyVote)
async def put_vote(event_id: EventId, body: VoteIn, request: Request, response: Response, user: Me):
    _private(response)
    _limit(request, user)
    return await _call(service.put_vote, request.app.state.engine, user, event_id, body)
