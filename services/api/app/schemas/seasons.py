from datetime import datetime

from pydantic import BaseModel

from .common import DriverRef


class Season(BaseModel):
    year: int
    events: int
    completed: int


class EventSession(BaseModel):
    code: str
    name: str
    start_utc: datetime


class EventSummary(BaseModel):
    id: int
    season: int
    round: int
    name: str
    slug: str
    format: str
    circuit_id: str
    circuit_name: str
    locality: str | None
    country: str | None
    race_start_utc: datetime | None
    sessions: list[EventSession]
    has_data: bool


class HeadToHeadCount(BaseModel):
    a: int
    b: int


class HeadToHeadPoints(BaseModel):
    a: float
    b: float


class TeammatePair(BaseModel):
    """Two drivers of one team, compared only at the events where both drove for it."""

    a: DriverRef  # the one with more points in their shared rounds
    b: DriverRef
    shared_rounds: int
    qualifying: HeadToHeadCount  # sessions each out-qualified the other
    races: HeadToHeadCount  # races each finished ahead (a classified car beats a retirement)
    points: HeadToHeadPoints  # race + sprint points scored in the shared rounds


class TeamTeammates(BaseModel):
    team_id: str
    team_name: str
    color_hex: str | None
    pairs: list[TeammatePair]


class TeammatesResponse(BaseModel):
    season: int
    teams: list[TeamTeammates]  # constructor standings order
