// Renders a compact 24-hour p95 latency area chart for rows, tiles, and state-tinted surfaces.
import { useId } from 'react';
import type { VisualState } from './brand.ts';
import type { HourlySummaryBucket } from './types.ts';

const STROKE: Record<VisualState, string> = {
  UP: '#10B981',
  DEGRADED: '#F59E0B',
  DOWN: '#EF4444',
  MAINTENANCE: '#6366F1',
  PAUSED: '#62666D',
  UNKNOWN: '#62666D',
};

export function MiniLatency(props: {
  readonly buckets: readonly HourlySummaryBucket[];
  readonly state: VisualState;
  readonly className: string;
  // The usual level, drawn as a dashed line to compare against.
  readonly reference?: number | null;
}) {
  const gradientId = useId();
  const values = props.buckets
    .slice(-24)
    .flatMap((b) => (b.p95 === null ? [] : [b.p95]));
  if (values.length < 2) {
    return <span className={`block ${props.className}`} />;
  }
  const reference = props.reference ?? null;
  const shown = reference === null ? values : [...values, reference];
  const min = Math.min(...shown);
  // A floor on the range keeps millisecond noise from looking like a spike.
  const range = Math.max(Math.max(...shown) - min, min * 0.5, 1);
  const toY = (v: number) => (27 - ((v - min) / range) * 22).toFixed(1);
  const line = values
    .map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(1)},${toY(v)}`)
    .join(' ');
  const color = STROKE[props.state];
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`block ${props.className}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,30 ${line} 100,30`} fill={`url(#${gradientId})`} />
      <polyline
        points={line}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {reference === null ? null : (
        <line
          x1="0"
          x2="100"
          y1={toY(reference)}
          y2={toY(reference)}
          stroke="rgba(255,255,255,0.55)"
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
