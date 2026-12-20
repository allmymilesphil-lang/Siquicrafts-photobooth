/** Official SiquiCrafts Photo Booth logo (supplied by SiquiCrafts). */
export function Logo({ size = 120, className, variant = 'full' }: { size?: number; className?: string; variant?: 'full' | 'mark' }) {
  return (
    <img
      src={variant === 'mark' ? './brand/mark.png' : './brand/logo.png'}
      width={size}
      height={size}
      alt="SiquiCrafts Photo Booth"
      className={className}
      draggable={false}
    />
  );
}

/** Original decorative wave line used as a quiet brand accent. */
export function WaveAccent({ className, color = 'var(--sqc-teal)' }: { className?: string; color?: string }) {
  return (
    <svg className={className} viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden fill="none">
      <path d="M0 24 C 75 4, 150 4, 225 22 S 375 40, 450 20 S 560 6, 600 16" stroke={color} strokeWidth="3" strokeLinecap="round" />
      <path d="M0 32 C 90 18, 170 18, 250 30 S 400 40, 480 28 S 570 20, 600 26" stroke="var(--sqc-sunset)" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
    </svg>
  );
}
