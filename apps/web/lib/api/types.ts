// Mirrors services/api/app/schemas/*.py. Keep in sync when the API changes.

export type RaceSession = "R" | "S";
export type AnySession = "R" | "S" | "Q" | "SQ";
export type TraceSession = "Q" | "R" | "SQ" | "S";

export interface DriverRef {
  id: string;
  code: string;
  full_name: string;
  number: number | null;
  team_id: string | null;
  team_name: string | null;
  color_hex: string | null;
}

export interface Season {
  year: number;
  events: number;
  completed: number;
}

export interface EventSession {
  code: string;
  name: string;
  start_utc: string;
}

export interface EventSummary {
  id: number;
  season: number;
  round: number;
  name: string;
  slug: string;
  format: string;
  circuit_id: string;
  circuit_name: string;
  locality: string | null;
  country: string | null;
  race_start_utc: string | null;
  sessions: EventSession[];
  has_data: boolean;
}

/** Which race data exists (decision 0046); seasons before 2023 come from Jolpica (0045). */
export interface Availability {
  laps: boolean;
  positions: boolean;
  stints: boolean;
  compounds: boolean;
  pit_stops: boolean;
  traces: boolean;
  forecast: boolean;
  replay?: boolean; // race laps + a recorded race lap (decision 0052); missing in old snapshots
}

export interface EventDetail extends EventSummary {
  drivers: DriverRef[];
  data_sessions: string[];
  trace_sessions: string[];
  total_laps: number | null;
  availability: Availability;
}

export interface LapChartSeries {
  driver_id: string;
  grid: number | null;
  laps: number[];
  positions: (number | null)[];
  lap_time_ms: (number | null)[];
  pit_laps: number[];
}

export interface LapChartResponse {
  event_id: number;
  session: string;
  total_laps: number;
  drivers: DriverRef[];
  series: LapChartSeries[];
}

export interface ReplayLine {
  driver: DriverRef;
  lap: number;
  lap_time_ms: number;
  x: number[];
  y: number[];
  t: number[]; // share of the lap time elapsed at each point, 0 -> 1
}

export interface ReplayPeriod {
  kind: "SC" | "VSC";
  start_lap: number;
  end_lap: number;
}

export interface ReplayResponse {
  event_id: number;
  total_laps: number;
  reference: ReplayLine;
  periods: ReplayPeriod[];
}

export interface ResultRow {
  position: number | null;
  driver: DriverRef;
  grid: number | null;
  points: number;
  status: string | null;
  time_ms: number | null;
  laps: number | null;
}

export interface StintRow {
  driver_id: string;
  stint: number;
  compound: string | null;
  start_lap: number;
  end_lap: number;
}

export interface StrategyResponse {
  session: string;
  total_laps: number;
  drivers: DriverRef[];
  finish_position: Record<string, number | null>;
  stints: StintRow[];
}

export interface TracePoints {
  d: number[];
  speed: number[];
  throttle: number[];
  brake: number[];
  gear: number[];
  x: number[];
  y: number[];
}

export interface Trace {
  driver: DriverRef;
  lap: number;
  lap_time_ms: number;
  points: TracePoints;
}

export interface TracesResponse {
  event_id: number;
  session: string;
  circuit_id: string;
  traces: Trace[];
}

export interface HeadToHeadCount {
  a: number;
  b: number;
}

export interface TeammatePair {
  a: DriverRef; // more points in their shared rounds
  b: DriverRef;
  shared_rounds: number;
  qualifying: HeadToHeadCount;
  races: HeadToHeadCount;
  points: HeadToHeadCount; // race + sprint points in the shared rounds
}

export interface TeamTeammates {
  team_id: string;
  team_name: string;
  color_hex: string | null;
  pairs: TeammatePair[];
}

export interface TeammatesResponse {
  season: number;
  teams: TeamTeammates[]; // constructor standings order
}

export interface DriverStanding {
  position: number | null;
  driver: DriverRef;
  points: number;
  wins: number;
}

export interface ConstructorStanding {
  position: number | null;
  team_id: string;
  team_name: string;
  color_hex: string | null;
  points: number;
  wins: number;
}

export interface StandingsResponse {
  season: number;
  after_round: number;
  drivers: DriverStanding[];
  constructors: ConstructorStanding[];
}

export interface Corner {
  number: number;
  letter: string;
  x: number;
  y: number;
  angle: number;
}

export interface Circuit {
  id: string;
  name: string;
  locality: string | null;
  country: string | null;
  length_m: number | null;
  outline: { x: number[]; y: number[] } | null;
  corners: Corner[];
}

// --- Strategy forecaster (services/api/app/schemas/strategy.py) ---

export type DryCompound = "SOFT" | "MEDIUM" | "HARD";
export type SafetyCarMode = "random" | "actual";

export interface StintIn {
  compound: DryCompound;
  laps: number;
}

export interface StrategyIn {
  label: string;
  stints: StintIn[];
}

export interface SimulateRequest {
  event_id: number;
  driver_id: string;
  strategies: StrategyIn[];
  runs: number;
  seed: number;
  safety_cars: SafetyCarMode;
}

export interface Percentiles {
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface GapBands {
  p10: number[];
  p25: number[];
  p50: number[];
  p75: number[];
  p90: number[];
}

export interface PositionProb {
  position: number;
  p: number;
}

export interface StrategyOut {
  label: string;
  stints: StintIn[];
  stop_laps: number[];
  finish_delta_s: Percentiles;
  gap: GapBands;
  positions: PositionProb[] | null;
  p_gain: number | null;
  p_lose: number | null;
}

export interface SimulateResponse {
  event_id: number;
  driver: DriverRef;
  total_laps: number;
  runs: number;
  seed: number;
  safety_cars: SafetyCarMode;
  actual: {
    stints: StintIn[];
    stop_laps: number[];
    position: number | null;
    model_position: number | null;
    race_time_s: number | null;
  };
  strategies: StrategyOut[];
  sc_share: number[];
  vsc_share: number[];
  model: { version: number; n_races: number; sigma: number; pit_loss: number; sc_rate: number; vsc_rate: number };
}

export interface DegCurve {
  compound: DryCompound;
  offset: number;
  age: number[];
  seconds: number[];
}

export interface ModelSummary {
  circuit_id: string;
  version: number;
  n_races: number;
  n_laps: number;
  fitted_at: string;
  sigma: number;
  trend: number;
  pit_loss: number;
  pit_loss_sd: number;
  sc_rate: number;
  vsc_rate: number;
  curves: DegCurve[];
}

// --- Signed-in user (services/api/app/schemas/me.py) ---

export interface Preferences {
  favorite_driver_id: string | null;
  favorite_team_id: string | null;
  theme: "light" | "dark" | "system" | null;
  units: "metric" | "imperial";
  chat_level: "beginner" | "expert";
  home_widgets: string[];
}

export interface SavedItemIn {
  kind: "chart" | "strategy";
  title: string;
  path: string;
}

export interface SavedItem extends SavedItemIn {
  id: string;
  created_at: string;
}

// --- Chat (services/api/app/schemas/chat.py) ---

export interface ChatSource {
  n: number;
  title: string;
  section: string | null;
  url: string | null;
  license: string;
  source: "fia" | "wikipedia" | "summary";
  excerpt: string;
}

export interface ChatChartSpec {
  type: "line" | "bar";
  title: string;
  x_label: string;
  y_label: string;
  series: { name: string; points: [number | string, number][] }[];
}

export interface ChatResponse {
  answer: string;
  sources: ChatSource[];
  charts: ChatChartSpec[];
  tools_used: string[];
  provider: string;
  model: string;
}

// Race prediction leaderboard (decision 0053).
export interface OpenRace {
  event_id: number;
  season: number;
  round: number;
  name: string;
  circuit_name: string;
  race_start_utc: string; // predictions lock at lights out
  drivers: DriverRef[];
  lineup_note: string | null;
}

export interface OpenResponse {
  open: OpenRace | null;
  reason: string | null; // "off-season"
}

export interface PredictionIn {
  p1: string;
  p2: string;
  p3: string;
  fastest_lap: string;
}

export interface PredictionScore {
  points: number;
  exact: number;
  on_podium: number;
  fastest_lap: boolean;
}

export interface RaceOutcome {
  podium: string[];
  fastest_lap: string | null;
}

export interface Prediction extends PredictionIn {
  event_id: number;
  season: number;
  round: number;
  name: string;
  race_start_utc: string | null;
  locked: boolean;
  score: PredictionScore | null;
  outcome: RaceOutcome | null;
  updated_at: string;
}

export interface MyPredictions {
  season: number;
  nickname: string | null;
  points: number;
  rank: number | null;
  predictions: Prediction[];
}

export interface LeaderboardRow {
  rank: number;
  nickname: string;
  points: number;
  races: number;
  exact: number;
}

export interface Leaderboard {
  season: number;
  rows: LeaderboardRow[];
}

export interface Player {
  nickname: string | null;
}

// Racing game (decision 0054). Mirrors services/api/app/schemas/game.py.
export interface PoleLap {
  driver: DriverRef;
  season: number;
  event_name: string;
  lap_time_ms: number;
}

export interface GameCircuit {
  id: string;
  name: string;
  locality: string | null;
  country: string | null;
  length_m: number;
  pole: PoleLap;
  outline: [number, number][]; // normalized, for the picker's mini map
  race_week: RaceWeek | null;
}

export interface GameGhost extends PoleLap {
  x: number[];
  y: number[];
  t: number[];
}

export interface GamePhysics {
  version: number;
  grip_base: number;
  grip_aero: number;
  accel_max: number;
  top_speed: number;
  drag: number;
  brake_base: number;
  brake_aero: number;
  off_track_grip: number;
}

export interface GameTrack {
  id: string;
  name: string;
  length_m: number;
  width_m: number;
  x: number[]; // metres, start line first, driving order
  y: number[];
  gates: number[]; // shares of the lap distance
  ghost_gate_ms: number[];
  ghost: GameGhost;
  corners: { number: number; letter: string; x: number; y: number }[];
  physics: GamePhysics;
  ideal_lap_ms: number;
  brake_points?: BrakePoint[]; // decision 0058; absent from older API builds
}

export interface BrakePoint {
  distance_m: number; // from the start line, in driving order
  side: "left" | "right"; // the outside of the corner, relative to travel
}

// Time trials (decision 0054).
export interface RaceWeek {
  event_id: number;
  season: number;
  name: string;
  opens_utc: string;
  closes_utc: string; // the board freezes here
  open: boolean;
}

export interface BoardRow {
  rank: number;
  nickname: string;
  lap_ms: number;
  set_at: string;
}

export interface TimeTrialBoards {
  circuit_id: string;
  all_time: { rows: BoardRow[] };
  race_week: RaceWeek | null;
  race_week_board: { rows: BoardRow[] } | null;
}

export interface LapIn {
  circuit_id: string;
  lap_ms: number;
  gates: number[];
  physics_version: number;
}

export interface LapSaved {
  improved: boolean;
  best_ms: number;
  rank: number;
  race_week: RaceWeek | null;
  week_improved: boolean;
  week_best_ms: number | null;
  week_rank: number | null;
}

export interface MyLap {
  circuit_id: string;
  board: string;
  lap_ms: number;
  set_at: string;
}

export interface HallOfFameEntry {
  event_id: number;
  season: number;
  name: string;
  circuit_id: string;
  circuit_name: string;
  nickname: string;
  lap_ms: number;
}

// Fan verdict (services/api/app/schemas/votes.py, decision 0055).
export type VoteStatus = "none" | "upcoming" | "open" | "closed";

export interface VoteIn {
  dotd: string | null;
  rating: number | null;
}

export interface DotdShare {
  driver: DriverRef;
  votes: number;
  share: number;
  rank: number;
}

export interface RatingSummary {
  average: number | null;
  votes: number;
  histogram: number[];
}

export interface VoteSplit {
  voters: number;
  dotd: DotdShare[];
  rating: RatingSummary;
}

export interface Verdict {
  event_id: number;
  status: VoteStatus;
  opens_at: string | null;
  closes_at: string | null;
  voters: number;
  candidates: DriverRef[];
  split: VoteSplit | null;
}

export interface MyVote {
  event_id: number;
  status: VoteStatus;
  closes_at: string | null;
  dotd: string | null;
  rating: number | null;
  split: VoteSplit | null;
}

export interface OpenVote {
  event_id: number;
  season: number;
  round: number;
  name: string;
  closes_at: string;
}

export interface OpenVoteResponse {
  open: OpenVote | null;
}

export interface SeasonRating {
  event_id: number;
  round: number;
  name: string;
  average: number | null;
  ratings: number;
  voters: number;
  dotd: DriverRef[];
}

export interface SeasonRatings {
  season: number;
  races: SeasonRating[];
}
