export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false" className="flex-none">
      <rect width="32" height="32" rx="7" fill="var(--primary)" />
      <circle cx="12.5" cy="16" r="6.5" fill="none" stroke="var(--on-primary)" strokeOpacity="0.55" strokeWidth="1.8" />
      <circle cx="19.5" cy="16" r="6.5" fill="none" stroke="var(--on-primary)" strokeWidth="1.8" />
      <circle cx="16" cy="16" r="2.2" fill="var(--on-primary)" />
    </svg>
  );
}
