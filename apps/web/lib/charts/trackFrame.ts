/**
 * SVG frame for circuit drawings in the ETL's normalized coordinates (decision 0007): a
 * padded viewBox, and `fy` to mirror y (SVG y grows downward) within the data range so the
 * padding stays even. Shared by the track map and the race replay.
 */
export interface TrackFrame {
  minX: number;
  minY: number;
  w: number;
  h: number;
  fy: (v: number) => number;
  viewBox: string;
}

export function trackFrame(xs: number[], ys: number[], pad = 0.06): TrackFrame {
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const flip = minY + maxY;
  const box = { minX: minX - pad, minY: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
  return { ...box, fy: (v: number) => flip - v, viewBox: `${box.minX} ${box.minY} ${box.w} ${box.h}` };
}
