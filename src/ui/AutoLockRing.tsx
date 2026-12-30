import type { CSSProperties } from "react";

export interface AutoLockRingProps {
  idleLockMs: number;
  lastActivityAt: number;
}

/**
 * Cincin kunci otomatis di keliling segel BrandBar. Busur dan titik aksennya
 * menguras sejak aktivitas terakhir; backend tetap yang memutuskan kapan
 * brankas benar-benar terkunci.
 */
export function AutoLockRing({ idleLockMs, lastActivityAt }: AutoLockRingProps) {
  const style = { "--kv-lock-ms": `${idleLockMs}ms` } as CSSProperties;
  return (
    <svg
      viewBox="0 0 44 44"
      aria-hidden="true"
      focusable="false"
      data-testid="cincin-kunci"
      style={style}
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
      <g key={`${lastActivityAt}-${idleLockMs}`}>
        <circle
          data-testid="kuras-kunci"
          cx="22"
          cy="22"
          r="20.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          pathLength={100}
          transform="rotate(-90 22 22)"
          className="kv-lock-ring"
        />
        <circle
          data-testid="titik-kunci"
          cx="22"
          cy="1.8"
          r="1.7"
          fill="currentColor"
          className="kv-lock-head"
        />
      </g>
    </svg>
  );
}
