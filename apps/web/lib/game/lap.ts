// Lap timing (decision 0054): gates in order, a lap at each forward crossing of the line
// after every gate, and track limits. Times are interpolated to the moment of crossing.

export const TRACK_LIMIT_S = 5; // seconds off track in one lap before it's invalid
const LINE_ZONE = 250; // m either side of the line where a wrap counts as a crossing

export interface LapState {
  lapStart: number | null; // sim time (s) when the current timed lap began
  nextGate: number;
  gateTimes: number[]; // ms since lapStart at each gate passed this lap
  offTime: number; // s off track this lap
  invalid: boolean;
  lastS: number | null;
}

export interface LapResult {
  ms: number;
  gates: number[];
  valid: boolean;
}

export function newLap(): LapState {
  return { lapStart: null, nextGate: 0, gateTimes: [], offTime: 0, invalid: false, lastS: null };
}

/**
 * Advance timing from the previous progress to `s` over one step ending at `time`.
 * Returns a completed lap when the line was crossed after all gates.
 */
export function updateLap(
  st: LapState,
  s: number,
  time: number,
  dt: number,
  offTrack: boolean,
  gates: number[],
  length: number,
): { state: LapState; lap: LapResult | null } {
  const prev = st.lastS;
  let state: LapState = { ...st, lastS: s };
  if (prev === null) return { state, lap: null };
  let lap: LapResult | null = null;

  const forwardWrap = prev > length - LINE_ZONE && s < LINE_ZONE;
  const backwardWrap = prev < LINE_ZONE && s > length - LINE_ZONE;
  if (backwardWrap) return { state: { ...newLap(), lastS: s }, lap: null }; // went back over the line

  if (forwardWrap) {
    const travelled = s + length - prev || 1;
    const crossTime = time - dt + ((length - prev) / travelled) * dt;
    if (state.lapStart !== null && state.nextGate === gates.length) {
      lap = {
        ms: Math.round((crossTime - state.lapStart) * 1000),
        gates: state.gateTimes,
        valid: !state.invalid,
      };
    }
    state = { lapStart: crossTime, nextGate: 0, gateTimes: [], offTime: 0, invalid: false, lastS: s };
  } else if (state.lapStart !== null && state.nextGate < gates.length) {
    const g = gates[state.nextGate];
    if (prev < g && s >= g) {
      const crossTime = time - dt + ((g - prev) / (s - prev || 1)) * dt;
      state = {
        ...state,
        nextGate: state.nextGate + 1,
        gateTimes: [...state.gateTimes, Math.round((crossTime - state.lapStart) * 1000)],
      };
    }
  }

  if (offTrack && state.lapStart !== null) {
    const offTime = state.offTime + dt;
    state = { ...state, offTime, invalid: state.invalid || offTime > TRACK_LIMIT_S };
  }
  return { state, lap };
}
