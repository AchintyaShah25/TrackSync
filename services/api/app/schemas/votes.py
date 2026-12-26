"""Fan verdict: driver of the day vote and race rating (decision 0055)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from .common import DriverRef

RATING_MAX = 5

# none: the race has no start time. upcoming: before 2 h after lights out. open: until 72 h
# after lights out. closed: after that.
Status = Literal["none", "upcoming", "open", "closed"]


class VoteIn(BaseModel):
    """A whole vote; a field left out is cleared. At least one is required."""

    dotd: str | None = Field(default=None, min_length=1, max_length=64)
    rating: int | None = Field(default=None, ge=1, le=RATING_MAX)

    @model_validator(mode="after")
    def _not_empty(self) -> "VoteIn":
        if self.dotd is None and self.rating is None:
            raise ValueError("vote for a driver of the day, a rating, or both")
        return self


class DotdShare(BaseModel):
    driver: DriverRef
    votes: int
    share: float  # of driver of the day votes, 0..1
    rank: int  # ties share a rank


class RatingSummary(BaseModel):
    average: float | None  # None without ratings
    votes: int
    histogram: list[int]  # counts for 1..5 stars


class Split(BaseModel):
    voters: int
    dotd: list[DotdShare]  # every driver with votes, most first
    rating: RatingSummary


class Verdict(BaseModel):
    event_id: int
    status: Status
    opens_at: datetime | None
    closes_at: datetime | None
    voters: int
    candidates: list[DriverRef]  # while open; empty otherwise
    split: Split | None  # only once closed (voters see it earlier through /me/votes)


class MyVote(BaseModel):
    event_id: int
    status: Status
    closes_at: datetime | None
    dotd: str | None
    rating: int | None
    split: Split | None  # once you have voted


class OpenVote(BaseModel):
    event_id: int
    season: int
    round: int
    name: str
    closes_at: datetime


class OpenVoteResponse(BaseModel):
    open: OpenVote | None


class SeasonRating(BaseModel):
    event_id: int
    round: int
    name: str
    average: float | None
    ratings: int
    voters: int
    dotd: list[DriverRef]  # the winner, or tied winners


class SeasonRatings(BaseModel):
    season: int
    races: list[SeasonRating]  # closed races with votes, by round
