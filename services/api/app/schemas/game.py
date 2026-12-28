"""Racing game: playable circuits, track geometry and the pole-lap ghost (decision 0054)."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from .common import DriverRef

GATES = 20  # timing gates per lap, at the middle of 20 equal-length sections
TRACK_WIDTH_M = 15.0


class RaceWeek(BaseModel):
    event_id: int
    season: int
    name: str
    opens_utc: datetime
    closes_utc: datetime  # the board freezes here
    open: bool


class PoleLap(BaseModel):
    driver: DriverRef
    season: int
    event_name: str
    lap_time_ms: int


class GameCircuit(BaseModel):
    id: str
    name: str
    locality: str | None
    country: str | None
    length_m: int
    pole: PoleLap
    outline: list[list[float]]  # small [x, y] polyline for the picker's mini map (normalized)
    race_week: RaceWeek | None = None  # set while this circuit's race week board is open


class Ghost(PoleLap):
    x: list[float]  # metres, in the track's frame
    y: list[float]
    t: list[float]  # share of the lap time elapsed at each point, 0 -> 1


class Corner(BaseModel):
    number: int
    letter: str
    x: float  # metres
    y: float


class Physics(BaseModel):
    """Handling constants, shared by the browser game and the server checks (0054)."""

    version: int
    grip_base: float
    grip_aero: float
    accel_max: float
    top_speed: float
    drag: float
    brake_base: float
    brake_aero: float
    off_track_grip: float


class BrakePoint(BaseModel):
    distance_m: float  # from the start line, in driving order
    side: Literal["left", "right"]  # the outside of the corner, relative to travel


class GameTrack(BaseModel):
    id: str
    name: str
    length_m: int
    width_m: float
    x: list[float]  # centerline in metres; index 0 is the start line, then driving order
    y: list[float]
    gates: list[float]  # gate positions as shares of the lap distance
    ghost_gate_ms: list[int]  # the pole lap's elapsed time at each gate
    ghost: Ghost
    corners: list[Corner]
    physics: Physics
    ideal_lap_ms: int  # the fastest lap these physics allow on the centerline
    # Where the ideal lap starts braking for each big corner (decision 0058).
    brake_points: list[BrakePoint] = []
