from pydantic import BaseModel

from .common import DriverRef
from .seasons import EventSummary


class Availability(BaseModel):
    """Which race data exists, so the web shows only the views a race can fill (0046).

    Seasons before 2023 come from Jolpica: laps and positions, pit stops from 2011, and no
    compounds, telemetry or track map (decision 0045).
    """

    laps: bool  # race lap times
    positions: bool  # running position per lap
    stints: bool  # race stints (from 2011 for Jolpica seasons, compound unknown)
    compounds: bool  # stints with a known tyre compound (2023+)
    pit_stops: bool  # at least one pit stop recorded
    traces: bool  # fastest-lap telemetry and the track map
    forecast: bool  # compounds and a fitted race model for the circuit
    replay: bool = False  # race laps and a recorded race lap to animate them on (0052)


class EventDetail(EventSummary):
    drivers: list[DriverRef]
    data_sessions: list[str]  # sessions with stored results, e.g. ["Q", "R"]
    trace_sessions: list[str]  # sessions with fastest-lap traces
    total_laps: int | None
    availability: Availability


class ResultRow(BaseModel):
    position: int | None
    driver: DriverRef
    grid: int | None
    points: float
    status: str | None
    time_ms: int | None
    laps: int | None  # laps completed (race/sprint); null for qualifying


class LapRow(BaseModel):
    driver_id: str
    lap: int
    lap_time_ms: int | None
    compound: str | None
    tyre_life: int | None
    stint: int | None
    position: int | None
    pit_in: bool
    pit_out: bool
    track_status: str | None
    is_accurate: bool


class LapsPage(BaseModel):
    items: list[LapRow]
    next_cursor: str | None


class LapChartSeries(BaseModel):
    """One driver's race, columnar: laps[i] pairs with positions[i] and lap_time_ms[i]."""

    driver_id: str
    grid: int | None  # starting position, drawn as lap 0 (null for pit-lane starts)
    laps: list[int]
    positions: list[int | None]
    lap_time_ms: list[int | None]
    pit_laps: list[int]  # in-laps; empty when the season has no pit data (before 2011)


class LapChartResponse(BaseModel):
    event_id: int
    session: str
    total_laps: int
    drivers: list[DriverRef]  # in finishing order
    series: list[LapChartSeries]  # same order as drivers


class StintRow(BaseModel):
    driver_id: str
    stint: int
    compound: str | None
    start_lap: int
    end_lap: int


class StrategyResponse(BaseModel):
    session: str
    total_laps: int
    drivers: list[DriverRef]  # in finishing order
    finish_position: dict[str, int | None]
    stints: list[StintRow]


class TracePoints(BaseModel):
    d: list[float]
    speed: list[float]
    throttle: list[int]
    brake: list[int]
    gear: list[int]
    x: list[float]
    y: list[float]


class Trace(BaseModel):
    driver: DriverRef
    lap: int
    lap_time_ms: int
    points: TracePoints


class TracesResponse(BaseModel):
    event_id: int
    session: str
    circuit_id: str
    traces: list[Trace]


class ReplayLine(BaseModel):
    """The race's fastest lap as a path: x/y in the circuit frame and t, the share of the
    lap time elapsed at each point (0 at the line, 1 back at it). Cars are placed along it."""

    driver: DriverRef
    lap: int
    lap_time_ms: int
    x: list[float]
    y: list[float]
    t: list[float]


class ReplayPeriod(BaseModel):
    kind: str  # "SC" (red flags included) or "VSC"
    start_lap: int
    end_lap: int


class ReplayResponse(BaseModel):
    event_id: int
    total_laps: int
    reference: ReplayLine
    periods: list[ReplayPeriod]
