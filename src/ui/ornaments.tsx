import type { ReactNode } from "react";

export interface FleuronProps {
  className?: string;
  /** Lozenge menyala bergiliran dari tengah ke tepi. */
  breathe?: boolean;
}

/** Deretan lozenge kecil sebagai ornamen judul; murni hiasan. */
export function Fleuron({
  className = "h-3 w-11",
  breathe = false,
}: FleuronProps) {
  const part = (extra = "") =>
    breathe ? `kv-fl-part${extra ? ` ${extra}` : ""}` : undefined;
  return (
    <svg
      viewBox="0 0 60 12"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path
        d="M30 1l4.6 5-4.6 5-4.6-5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        className={part()}
      />
      <path
        d="M30 4.1l2.1 1.9-2.1 1.9-2.1-1.9z"
        fill="currentColor"
        className={part()}
      />
      <path
        d="M17 3.1l3.2 2.9-3.2 2.9-3.2-2.9z"
        fill="currentColor"
        fillOpacity=".55"
        className={part("kv-fl-mid")}
      />
      <path
        d="M43 3.1l3.2 2.9-3.2 2.9-3.2-2.9z"
        fill="currentColor"
        fillOpacity=".55"
        className={part("kv-fl-mid")}
      />
      <circle
        cx="8.4"
        cy="6"
        r="1.3"
        fill="currentColor"
        fillOpacity=".5"
        className={part("kv-fl-edge")}
      />
      <circle
        cx="51.6"
        cy="6"
        r="1.3"
        fill="currentColor"
        fillOpacity=".5"
        className={part("kv-fl-edge")}
      />
    </svg>
  );
}

/** Segel lilin berukir lubang kunci, pengikat visual seluruh layar Kuroveil. */
export function WaxSeal({ className = "size-8" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path
        d="M24 2.8 L28.81 6.03 L34.6 5.64 L37.15 10.85 L42.36 13.4 L41.97 19.19 L45.2 24 L41.97 28.81 L42.36 34.6 L37.15 37.15 L34.6 42.36 L28.81 41.97 L24 45.2 L19.19 41.97 L13.4 42.36 L10.85 37.15 L5.64 34.6 L6.03 28.81 L2.8 24 L6.03 19.19 L5.64 13.4 L10.85 10.85 L13.4 5.64 L19.19 6.03 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle
        cx="24"
        cy="24"
        r="13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="1.4 2.6"
      />
      <circle cx="24" cy="21.4" r="3.5" fill="currentColor" />
      <path d="M21.7 24.6h4.6L25.2 32.2h-2.4z" fill="currentColor" />
    </svg>
  );
}

export interface DossierStampProps {
  children: ReactNode;
  className?: string;
  testId?: string;
}

/** Cap kertas miring dengan teks status singkat; teks tetap terbaca pembaca layar. */
export function DossierStamp({
  children,
  className = "",
  testId,
}: DossierStampProps) {
  return (
    <span
      data-testid={testId}
      className={`kv-stamp text-kv-amber ${className}`}
    >
      {children}
    </span>
  );
}
