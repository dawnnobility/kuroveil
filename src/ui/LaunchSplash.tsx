import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useI18n } from "../lib/useI18n";
import { BrandMark } from "./BrandMark";
import { Fleuron } from "./ornaments";

/** Lama minimal segel digambar sebelum lapisan splash mulai keluar. */
export const SPLASH_HOLD_MS = 2000;
/** Lama transisi keluar splash, sepanjang segel mendarat di BrandBar. */
export const SPLASH_FADE_MS = 640;

export interface LaunchSplashProps {
  ready: boolean;
  reducedMotion: boolean;
}

interface DockPose {
  dx: number;
  dy: number;
  scale: number;
}

/**
 * Hitung posisi segel tujuan di BrandBar agar segel splash bisa mendarat
 * tepat di tempatnya saat lapisan splash melebur ke latar beranda.
 */
function measureDock(seal: HTMLElement | null): DockPose | null {
  if (!seal) return null;
  const anchor = document.querySelector<HTMLElement>("[data-kv-mark-anchor]");
  if (!anchor) return null;
  const from = seal.getBoundingClientRect();
  const to = anchor.getBoundingClientRect();
  if (from.width === 0 || to.width === 0) return null;
  return {
    dx: to.left + to.width / 2 - (from.left + from.width / 2),
    dy: to.top + to.height / 2 - (from.top + from.height / 2),
    scale: to.width / from.width,
  };
}

export function LaunchSplash({ ready, reducedMotion }: LaunchSplashProps) {
  const { t } = useI18n();
  const [leaving, setLeaving] = useState(false);
  const [done, setDone] = useState(false);
  const [dock, setDock] = useState<DockPose | null>(null);
  const sealRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ready || done) return;
    if (reducedMotion) {
      setDone(true);
      return;
    }
    const hold = window.setTimeout(() => {
      setDock(measureDock(sealRef.current));
      setLeaving(true);
    }, SPLASH_HOLD_MS);
    return () => window.clearTimeout(hold);
  }, [ready, reducedMotion, done]);

  useEffect(() => {
    if (!leaving || done) return;
    const root = document.documentElement;
    root.dataset.splash = "leaving";
    return () => {
      delete root.dataset.splash;
    };
  }, [leaving, done]);

  useEffect(() => {
    if (!leaving) return;
    const fade = window.setTimeout(() => setDone(true), SPLASH_FADE_MS);
    return () => window.clearTimeout(fade);
  }, [leaving]);

  if (done) return null;

  const dockStyle = dock
    ? ({
        "--kv-dock-x": `${dock.dx}px`,
        "--kv-dock-y": `${dock.dy}px`,
        "--kv-dock-scale": String(dock.scale),
      } as CSSProperties)
    : undefined;

  return (
    <div
      data-testid="splash-layar"
      data-leaving={leaving ? "true" : "false"}
      data-docking={dock ? "true" : "false"}
      style={dockStyle}
      role="status"
      aria-label={t.splash.opening}
      className="kv-splash fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6"
    >
      <div ref={sealRef} className="kv-splash-seal">
        <BrandMark draw={!reducedMotion} className="size-32" />
      </div>
      <div className="kv-splash-word flex flex-col items-center gap-2">
        <p className="font-display text-[1.75rem] font-semibold leading-none tracking-[-0.01em] text-kv-aluminium">
          Kuroveil
        </p>
        <p className="font-mono text-xs uppercase tracking-[0.18em] text-kv-fog">
          {t.common.tagline}
        </p>
        <Fleuron className="mt-1 h-3 w-12 text-kv-amber" />
        <p
          data-testid="splash-suite"
          className="font-mono text-xs uppercase tracking-[0.12em] text-kv-amber"
        >
          {t.ornaments.suite}
        </p>
      </div>
    </div>
  );
}
