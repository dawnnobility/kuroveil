import type { CSSProperties } from "react";

export interface AutoLockRingProps {
  idleLockMs: number;
  lastActivityAt: number;
}

/**
 * Cincin kunci otomatis di keliling segel BrandBar. Menguras sejak aktivitas
 * terakhir; backend tetap yang memutuskan kapan brankas benar-benar terkunci.
 */
export function AutoLockRing({ idleLockMs, lastActivityAt }: AutoLockRingProps) {
  const style = { "--kv-lock-ms": `${idleLockMs}ms` } as CSSProperties;
  return (
    <svg
      viewBox="0 0 44 44"
      aria-hidden="true"
      focusable="false"
      data-testid="cincin-kunci"
      className="pointer-events-none absolute -inset-1.5 text-kv-amber"
    >
      <circle
        cx="22"
        cy="22"
        r="20.5"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1"
      />
      <circle
        key={`${lastActivityAt}-${idleLockMs}`}
        data-testid="kuras-kunci"
        cx="22"
        cy="22"
        r="20.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        pathLength={100}
        transform="rotate(-90 22 22)"
        className="kv-lock-ring"
        style={style}
      />
    </svg>
  );
}
