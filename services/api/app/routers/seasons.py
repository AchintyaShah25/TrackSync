from fastapi import APIRouter, Depends, HTTPException, Path
from sqlalchemy.ext.asyncio import AsyncConnection

from ..caching import public_cache
from ..db import get_conn
from ..schemas.seasons import EventSummary, Season, TeammatesResponse
from ..services import seasons as service

router = APIRouter(tags=["seasons"], dependencies=[Depends(public_cache)])


@router.get("/seasons", response_model=list[Season])
async def list_seasons(conn: AsyncConnection = Depends(get_conn)):
    return await service.list_seasons(conn)


@router.get("/seasons/{year}/events", response_model=list[EventSummary])
async def list_events(
    year: int = Path(ge=1950, le=2100), conn: AsyncConnection = Depends(get_conn)
):
    events = await service.list_events(conn, year)
    if events is None:
        raise HTTPException(404, f"season {year} not found")
    return events


@router.get("/seasons/{year}/teammates", response_model=TeammatesResponse)
async def teammates(year: int = Path(ge=1950, le=2100), conn: AsyncConnection = Depends(get_conn)):
    """Teammate head-to-heads: qualifying, races and points in shared rounds (decision 0051)."""
    result = await service.teammates(conn, year)
    if result is None:
        raise HTTPException(404, f"season {year} not found")
    return result
