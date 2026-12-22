import type { LapIn } from "../api/types";

// A guest's best lap, kept for this browser tab so it can be saved after signing in
// (decision 0054). sessionStorage: it never leaves the browser and ends with the tab.

const key = (circuitId: string) => `tracksync:lap:${circuitId}`;

export function readPending(circuitId: string): LapIn | null {
  try {
    const raw = window.sessionStorage.getItem(key(circuitId));
    const lap = raw ? (JSON.parse(raw) as LapIn) : null;
    return lap && lap.circuit_id === circuitId && Array.isArray(lap.gates) ? lap : null;
  } catch {
    return null;
  }
}

/** Keep the faster of the stored and the new lap. */
export function keepPending(lap: LapIn): void {
  try {
    const old = readPending(lap.circuit_id);
    if (!old || lap.lap_ms < old.lap_ms || old.physics_version !== lap.physics_version) {
      window.sessionStorage.setItem(key(lap.circuit_id), JSON.stringify(lap));
    }
  } catch {
    /* storage full or blocked: the lap simply isn't kept */
  }
}

export function clearPending(circuitId: string): void {
  try {
    window.sessionStorage.removeItem(key(circuitId));
  } catch {
    /* ignore */
  }
}
