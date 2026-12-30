export interface BrandMarkProps {
  className?: string;
  /** Menggambar ulang segel dengan animasi garis untuk splash peluncuran. */
  draw?: boolean;
  /** Menandai segel BrandBar sebagai titik mendarat segel splash. */
  anchor?: boolean;
  /** Kilau pendek yang menyusuri lengkung kiri lalu kanan. */
  sheen?: boolean;
}

export function BrandMark({
  className = "",
  draw = false,
  anchor = false,
  sheen = false,
}: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      data-kv-mark-anchor={anchor ? "" : undefined}
      className={`${draw ? "kv-mark-draw " : ""}${className}`}
    >
      <rect width="64" height="64" rx="14" fill="#0C1714" />
      <rect
        x="3"
        y="3"
        width="58"
        height="58"
        rx="11.5"
        fill="none"
        stroke="#2A4439"
        strokeWidth="1.5"
        className={draw ? "kv-mark-frame" : undefined}
      />
      <path
        d="M32 10.5c-8.6 5.2-13.2 13.8-13.2 24.4 0 8.1 3 15.1 8.6 20.1"
        fill="none"
        stroke="#E8BF6A"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={draw ? 1 : undefined}
        className={draw ? "kv-mark-arc" : undefined}
      />
      <path
        d="M32 10.5c8.6 5.2 13.2 13.8 13.2 24.4 0 8.1-3 15.1-8.6 20.1"
        fill="none"
        stroke="#E8BF6A"
        strokeWidth="3"
        strokeLinecap="round"
        pathLength={draw ? 1 : undefined}
        className={draw ? "kv-mark-arc kv-mark-arc-b" : undefined}
      />
      {sheen && (
        <>
          <path
            d="M32 10.5c-8.6 5.2-13.2 13.8-13.2 24.4 0 8.1 3 15.1 8.6 20.1"
            fill="none"
            stroke="#FFF6DF"
            strokeWidth="2.5"
            strokeLinecap="round"
            pathLength={100}
            className="kv-mark-sheen kv-mark-sheen-a"
          />
          <path
            d="M32 10.5c8.6 5.2 13.2 13.8 13.2 24.4 0 8.1-3 15.1-8.6 20.1"
            fill="none"
            stroke="#FFF6DF"
            strokeWidth="2.5"
            strokeLinecap="round"
            pathLength={100}
            className="kv-mark-sheen kv-mark-sheen-b"
          />
        </>
      )}
      <g className={draw ? "kv-mark-key" : undefined}>
        <circle cx="32" cy="27" r="6.4" fill="#F1E8D5" />
        <path d="M28.6 31.4h6.8L33.3 45.5h-2.6z" fill="#F1E8D5" />
      </g>
    </svg>
  );
}
