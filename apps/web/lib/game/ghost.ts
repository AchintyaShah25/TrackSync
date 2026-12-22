import type { GameGhost } from "../api/types";
import { pointAt } from "../replay";

/** Where the pole lap was after `ms` of its lap (clamped at the finish). */
export function ghostAt(ghost: GameGhost, ms: number): { x: number; y: number } {
  return pointAt(ghost, Math.min(Math.max(ms / ghost.lap_time_ms, 0), 1));
}

/** Delta to the pole lap at the last gate passed, in ms (positive is slower). */
export function gateDelta(gateTimes: number[], ghostGateMs: number[]): number | null {
  const k = gateTimes.length - 1;
  return k >= 0 && ghostGateMs[k] != null ? gateTimes[k] - ghostGateMs[k] : null;
}
