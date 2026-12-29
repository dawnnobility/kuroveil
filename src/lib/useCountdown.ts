import { useEffect, useState } from "react";

export const COUNTDOWN_TICK_MS = 250;

export function secondsUntil(untilMs: number | null, nowMs: number): number {
  if (untilMs === null) return 0;
  return Math.max(0, Math.ceil((untilMs - nowMs) / 1000));
}

// Sisa detik menuju waktu selesai; nol saat tidak ada jeda aktif.
export function useCountdown(untilMs: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (untilMs === null) return;
    setNow(Date.now());
    const timer = window.setInterval(
      () => setNow(Date.now()),
      COUNTDOWN_TICK_MS,
    );
    return () => window.clearInterval(timer);
  }, [untilMs]);

  return secondsUntil(untilMs, Math.max(now, Date.now()));
}
