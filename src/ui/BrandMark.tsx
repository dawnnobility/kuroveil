export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
      className={className}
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
      />
      <path
        d="M32 10.5c-8.6 5.2-13.2 13.8-13.2 24.4 0 8.1 3 15.1 8.6 20.1"
        fill="none"
        stroke="#E8BF6A"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M32 10.5c8.6 5.2 13.2 13.8 13.2 24.4 0 8.1-3 15.1-8.6 20.1"
        fill="none"
        stroke="#E8BF6A"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="32" cy="27" r="6.4" fill="#F1E8D5" />
      <path d="M28.6 31.4h6.8L33.3 45.5h-2.6z" fill="#F1E8D5" />
    </svg>
  );
}
