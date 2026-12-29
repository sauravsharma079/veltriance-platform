/** The Veltriance mark: a V whose right arm runs on, like a tick. Works on dark and light surfaces. */
export function BrandMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="var(--color-celadon)" />
      <path d="M7.5 11.5 L14 23 L24.5 8.5" fill="none" stroke="var(--color-brand)" strokeWidth="4" strokeLinejoin="miter" />
    </svg>
  );
}
