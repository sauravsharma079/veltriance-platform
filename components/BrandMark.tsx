/** The Ocriwa mark: an open O with a tick running out through the gap. Works on dark and light surfaces. */
export function BrandMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--color-celadon)" />
      <path d="M25 13.5 A10 10 0 1 1 19.5 6.6 M11 15.5 L15.5 20 L26 7.5" fill="none" stroke="var(--color-brand)" strokeWidth="3.2" strokeLinejoin="miter" />
    </svg>
  );
}
