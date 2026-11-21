// Renders the Koru geometric spiral mark with optional emerald status dot.
type KoruMarkProps = {
  size?: number;
  dotColor?: string;
  className?: string;
};

export function KoruMark({
  size = 24,
  dotColor = '#10B981',
  className = '',
}: KoruMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M 4.8 25 Q 5.5 20.5 5.5 16 A 10.5 10.5 0 1 1 16 26.5 A 6 6 0 1 1 20.24 16.26"
        stroke="#EDEDEF"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="16" cy="20.5" r="2.4" fill={dotColor} />
    </svg>
  );
}
