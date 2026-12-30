export type BrandTone = "open" | "locked" | "starting";

export interface StatusSealProps {
  status: string;
  tone: BrandTone;
  className?: string;
}

const R_OUTER = 9.6;
const GAP = (15 * Math.PI) / 180;
const GAP_X = R_OUTER * Math.sin(GAP);
const GAP_Y = R_OUTER * Math.cos(GAP);

/**
 * Segel status di BrandBar: pelat bermuka ganda seperti cap, dengan segel lilin
 * mini yang utuh saat terkunci dan terbelah saat brankas terbuka.
 */
export function StatusSeal({ status, tone, className = "" }: StatusSealProps) {
  const left = 12 - GAP_X;
  const right = 12 + GAP_X;
  const top = 12 - GAP_Y;
  const bottom = 12 + GAP_Y;

  return (
    <span
      key={tone}
      data-testid="segel-status"
      data-tone={tone}
      className={`kv-status ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        className="kv-status-mark"
      >
        <g className="kv-status-seal">
          {tone === "starting" ? (
            <g className="kv-status-spin">
              <circle
                cx="12"
                cy="12"
                r={R_OUTER}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeDasharray="45.24 15.08"
              />
            </g>
          ) : tone === "open" ? (
            <>
              <path
                d={`M${left} ${top} A${R_OUTER} ${R_OUTER} 0 0 0 ${left} ${bottom}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
              <path
                d={`M${right} ${top} A${R_OUTER} ${R_OUTER} 0 0 1 ${right} ${bottom}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </>
          ) : (
            <circle
              cx="12"
              cy="12"
              r={R_OUTER}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            />
          )}
          <circle
            cx="12"
            cy="12"
            r="6.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeDasharray="1.4 2.5"
            strokeLinecap="round"
            opacity="0.75"
          />
          <circle cx="12" cy="10.6" r="2.25" fill="currentColor" />
          <path
            d="M10.85 12.1h2.3l-0.5 4.5h-1.3z"
            fill="currentColor"
          />
        </g>
      </svg>
      <span className="sr-only min-[380px]:not-sr-only">{status}</span>
    </span>
  );
}
