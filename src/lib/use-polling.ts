"use client";
import { useEffect, useEffectEvent } from "react";

// Runs `work` now and every `intervalMs` while mounted; restarts when `key` changes.
// The latest `work` is always used without restarting the timer.
export function usePolling(
  work: () => Promise<unknown>,
  intervalMs: number,
  key?: unknown,
) {
  const tick = useEffectEvent(work);

  useEffect(() => {
    void tick();
    const timer = setInterval(() => void tick(), intervalMs);

    return () => clearInterval(timer);
  }, [intervalMs, key]);
}
