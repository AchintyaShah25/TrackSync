"""Race prediction leaderboard (decision 0053)."""

from datetime import datetime

from pydantic import BaseModel, Field, model_validator

from .common import DriverRef

POINTS_EXACT = 5  # driver in the exact podium spot
POINTS_PODIUM = 2  # podium driver, wrong spot
POINTS_FASTEST = 3  # fastest lap


class OpenRace(BaseModel):
    event_id: int
    season: int
    round: int
    name: str
    circuit_name: str
    race_start_utc: datetime  # predictions lock at lights out
    drivers: list[DriverRef]  # who can be picked
    lineup_note: str | None  # set when the list comes from an earlier season


class OpenResponse(BaseModel):
    open: OpenRace | None
    reason: str | None  # "off-season" when no race is scheduled


class PredictionIn(BaseModel):
    p1: str = Field(min_length=1, max_length=40)
    p2: str = Field(min_length=1, max_length=40)
    p3: str = Field(min_length=1, max_length=40)
    fastest_lap: str = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def distinct_podium(self):
        if len({self.p1, self.p2, self.p3}) != 3:
            raise ValueError("pick three different drivers for the podium")
        return self


class Score(BaseModel):
    points: int
    exact: int  # podium spots exactly right
    on_podium: int  # podium drivers in the wrong spot
    fastest_lap: bool


class RaceOutcome(BaseModel):
    podium: list[str]  # driver ids, P1 first
    fastest_lap: str | None


class Prediction(PredictionIn):
    event_id: int
    season: int
    round: int
    name: str
    race_start_utc: datetime | None
    locked: bool  # the race has started; no more edits
    score: Score | None  # set once results are in
    outcome: RaceOutcome | None
    updated_at: datetime


class MyPredictions(BaseModel):
    season: int
    nickname: str | None
    points: int
    rank: int | None  # None until a prediction has been scored
    predictions: list[Prediction]


class LeaderboardRow(BaseModel):
    rank: int  # ties share a rank (1, 2, 2, 4)
    nickname: str
    points: int
    races: int  # scored predictions
    exact: int


class Leaderboard(BaseModel):
    season: int
    rows: list[LeaderboardRow]


class Player(BaseModel):
    nickname: str | None


class PlayerIn(BaseModel):
    nickname: str = Field(min_length=1, max_length=40)
