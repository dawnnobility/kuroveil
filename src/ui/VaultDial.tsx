const LOZENGE_ANGLES = [0, 120, 240];

/** Roda kombinasi di belakang judul Brankas; dua cincin berputar berlawanan arah. */
export function VaultDial({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 200 200"
      aria-hidden="true"
      focusable="false"
      data-testid="roda-kombinasi"
      className={`kv-dial ${className}`}
    >
      <g className="kv-dial-outer">
        <circle
          cx="100"
          cy="100"
          r="95"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          opacity=".45"
        />
        <circle
          cx="100"
          cy="100"
          r="86"
          fill="none"
          stroke="currentColor"
          strokeWidth="6"
          strokeDasharray="1.5 6.005"
        />
        <circle
          cx="100"
          cy="100"
          r="78"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          opacity=".6"
        />
      </g>
      <g className="kv-dial-inner">
        <circle
          cx="100"
          cy="100"
          r="63"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          opacity=".85"
        />
        <circle
          cx="100"
          cy="100"
          r="47"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="1.2 4.2"
          opacity=".7"
        />
        {LOZENGE_ANGLES.map((angle) => (
          <path
            key={angle}
            d="M100 39.5l5.8 5.8-5.8 5.8-5.8-5.8z"
            transform={`rotate(${angle} 100 100)`}
            fill="currentColor"
            opacity=".9"
          />
        ))}
        <circle cx="100" cy="100" r="3.2" fill="currentColor" opacity=".85" />
      </g>
      <path className="kv-dial-pointer" d="M100 1l6 11h-12z" fill="currentColor" />
    </svg>
  );
}
