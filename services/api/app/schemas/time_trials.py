"""Racing game time trials (decision 0054)."""

from datetime import datetime

from pydantic import BaseModel, Field

from .game import GATES, RaceWeek


class LapIn(BaseModel):
    circuit_id: str = Field(pattern=r"^[a-z0-9_]{2,40}$")
    lap_ms: int = Field(ge=1, le=600_000)
    gates: list[int] = Field(min_length=GATES, max_length=GATES)  # ms since the line
    physics_version: int


class BoardRow(BaseModel):
    rank: int  # ties share a rank
    nickname: str
    lap_ms: int
    set_at: datetime


class Board(BaseModel):
    rows: list[BoardRow]


class Boards(BaseModel):
    circuit_id: str
    all_time: Board
    race_week: RaceWeek | None  # open now, or the latest closed one that has laps
    race_week_board: Board | None


class LapSaved(BaseModel):
    improved: bool  # a new all-time personal best
    best_ms: int
    rank: int
    race_week: RaceWeek | None
    week_improved: bool
    week_best_ms: int | None
    week_rank: int | None


class MyLap(BaseModel):
    circuit_id: str
    board: str  # "all" or an event id
    lap_ms: int
    set_at: datetime


class HallOfFameEntry(BaseModel):
    event_id: int
    season: int
    name: str
    circuit_id: str
    circuit_name: str
    nickname: str
    lap_ms: int


class HallOfFame(BaseModel):
    entries: list[HallOfFameEntry]
