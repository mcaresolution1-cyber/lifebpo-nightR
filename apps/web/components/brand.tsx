export function BrandMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#0f766e" />
      <circle cx="22" cy="24" r="7" fill="#ccfbf1" />
      <circle cx="42" cy="24" r="7" fill="#99f6e4" />
      <path
        d="M12 46c0-7 5-12 10-12s10 5 10 12M32 46c0-7 5-12 10-12s10 5 10 12"
        stroke="#ccfbf1"
        strokeWidth="5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "TeamHub";
