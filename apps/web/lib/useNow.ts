"use client";

import { useSyncExternalStore } from "react";

/** The current time, refreshed every 30 s; null during the server render (and hydration),
 *  so time-dependent output never mismatches the server HTML. */
export function useNow(): Date | null {
  const tick = useSyncExternalStore(
    (onChange) => {
      const id = setInterval(onChange, 30_000);
      return () => clearInterval(id);
    },
    () => Math.floor(Date.now() / 30_000),
    () => null,
  );
  return tick === null ? null : new Date(tick * 30_000);
}
