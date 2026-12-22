"""Racing game data (decision 0054). Public and read-only; time trials come in phase 2."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path
from sqlalchemy.ext.asyncio import AsyncConnection

from ..caching import public_cache
from ..db import get_conn
from ..schemas.game import GameCircuit, GameTrack
from ..services import game as service

router = APIRouter(prefix="/game", tags=["game"], dependencies=[Depends(public_cache)])
Conn = Annotated[AsyncConnection, Depends(get_conn)]


@router.get("/circuits", response_model=list[GameCircuit])
async def circuits(conn: Conn):
    """Circuits you can drive: an outline and a recorded pole lap to race against."""
    return await service.circuits(conn)


@router.get("/circuits/{circuit_id}", response_model=GameTrack)
async def track(conn: Conn, circuit_id: str = Path(pattern=r"^[a-z0-9_]{2,40}$")):
    """Centerline in metres (start line first), gates and the pole-lap ghost."""
    result = await service.track(conn, circuit_id)
    if result is None:
        raise HTTPException(404, f"circuit {circuit_id} is not playable")
    return result
