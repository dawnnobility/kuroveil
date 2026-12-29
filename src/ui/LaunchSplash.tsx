import { useEffect, useState } from "react";
import { useI18n } from "../lib/useI18n";
import { BrandMark } from "./BrandMark";

/** Lama minimal segel digambar sebelum lapisan splash memudar. */
export const SPLASH_HOLD_MS = 1000;
/** Lama transisi pudar splash. */
export const SPLASH_FADE_MS = 320;

export interface LaunchSplashProps {
  ready: boolean;
  reducedMotion: boolean;
}

export function LaunchSplash({ ready, reducedMotion }: LaunchSplashProps) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!ready || done) return;
    if (reducedMotion) {
      setDone(true);
      return;
    }
    const hold = window.setTimeout(() => setLeaving(true), SPLASH_HOLD_MS);
    return () => window.clearTimeout(hold);
  }, [ready, reducedMotion, done]);

  useEffect(() => {
    if (!leaving) return;
    const fade = window.setTimeout(() => setDone(true), SPLASH_FADE_MS);
    return () => window.clearTimeout(fade);
  }, [leaving]);

  if (done) return null;

  return (
    <div
      data-testid="splash-layar"
      data-leaving={leaving ? "true" : "false"}
      role="status"
      aria-label={t.splash.opening}
      className="kv-splash fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6"
    >
      <BrandMark draw={!reducedMotion} className="size-32" />
      <div className="kv-splash-word flex flex-col items-center gap-2">
        <p className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.01em] text-kv-aluminium">
          Kuroveil
        </p>
        <p className="font-mono text-[0.625rem] uppercase tracking-[0.22em] text-kv-fog">
          {t.common.tagline}
        </p>
      </div>
    </div>
  );
}
