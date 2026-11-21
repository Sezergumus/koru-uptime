// Renders calm 30-day and 90-day coverage bars with seamless hover scrubbing and edge-aware cards.
import { useRef, useState } from 'react';
import {
  classifyDailyBucketState,
  computeBucketUptimePct,
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatUptimePct,
  formatUtcDateShort,
} from './formatters.ts';
import type { DailySummaryBucket } from './types.ts';

// Healthy days stay quiet neutral gray; color is reserved strictly for anomalies.
const BAR_COLOR_MAP: Record<
  ReturnType<typeof classifyDailyBucketState>,
  string
> = {
  UP: 'bg-white/[0.15]',
  DEGRADED: 'bg-[#F59E0B]',
  DOWN: 'bg-[#EF4444]',
  MAINTENANCE: 'bg-[#6366F1]/70',
  UNOBSERVED: 'bg-white/[0.05]',
};

export function MicroUptimeBar(props: {
  readonly buckets: readonly DailySummaryBucket[];
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [placeBelow, setPlaceBelow] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const recent = props.buckets.slice(-30);
  const ninetyDayPct = computeTimeWeightedUptimePct(props.buckets);
  const hoveredBucket =
    hoveredIndex !== null ? (recent[hoveredIndex] ?? null) : null;

  const handleEnter = (idx: number) => {
    setHoveredIndex(idx);
    const rect = containerRef.current?.getBoundingClientRect();
    setPlaceBelow(rect !== undefined && rect.top < 170);
  };

  const tooltipLeftPct =
    hoveredIndex !== null && recent.length > 1
      ? Math.min(82, Math.max(18, (hoveredIndex / (recent.length - 1)) * 100))
      : 50;

  return (
    <div ref={containerRef} className="relative flex items-center gap-3">
      <div
        role="img"
        className="flex h-5 items-center"
        aria-label="Last 30 days coverage bar"
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {recent.map((bucket, idx) => {
          const state = classifyDailyBucketState(bucket);
          const pct = computeBucketUptimePct(bucket.seconds);
          const isHovered = hoveredIndex === idx;
          const barClass = BAR_COLOR_MAP[state];

          return (
            <button
              key={bucket.bucketStart}
              type="button"
              tabIndex={-1}
              aria-label={`${formatUtcDateShort(bucket.bucketStart)}: ${state} (${formatUptimePct(pct)})`}
              onMouseEnter={() => handleEnter(idx)}
              className="relative flex h-full items-center px-[1px] focus:outline-none"
            >
              <span
                className={`h-3.5 w-[2.5px] rounded-[1px] transition-[transform,opacity] duration-150 ease-[var(--ease-out)] ${barClass} ${
                  isHovered
                    ? 'scale-y-125 opacity-100 ring-1 ring-white/50'
                    : 'hover:opacity-100'
                }`}
              />
            </button>
          );
        })}
      </div>

      <span className="w-[62px] text-right font-mono-tabular text-[13px] text-[#8A8F98]">
        {formatUptimePct(ninetyDayPct)}
      </span>

      {/* Edge-aware Floating Hover Tooltip Card */}
      {hoveredBucket !== null ? (
        <div
          style={{ left: `${tooltipLeftPct}%` }}
          className={`surface-popover surface-elevated-glass pointer-events-none absolute z-30 min-w-[178px] -translate-x-1/2 rounded-[5px] border border-white/[0.1] px-2.5 py-1.5 ${
            placeBelow ? 'top-6' : '-top-12'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-mono-tabular font-medium text-[#EDEDEF]">
              {formatUtcDateShort(hoveredBucket.bucketStart)}
            </span>
            <span className="font-mono-tabular font-semibold text-[#EDEDEF]">
              {formatUptimePct(computeBucketUptimePct(hoveredBucket.seconds))}
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between font-mono-tabular text-[10px] text-[#8A8F98]">
            <span>
              {hoveredBucket.latencyAvg !== null
                ? `avg ${formatLatencyMs(hoveredBucket.latencyAvg)}`
                : 'no checks'}
            </span>
            {hoveredBucket.seconds.DOWN > 0 ? (
              <span className="font-medium text-[#EF4444]">
                {formatDurationSeconds(hoveredBucket.seconds.DOWN)} down
              </span>
            ) : hoveredBucket.seconds.DEGRADED > 0 ? (
              <span className="font-medium text-[#F59E0B]">
                {formatDurationSeconds(hoveredBucket.seconds.DEGRADED)} degraded
              </span>
            ) : (
              <span className="text-[#10B981]">100% operational</span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DetailedUptimeBar(props: {
  readonly buckets: readonly DailySummaryBucket[];
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const overallUptime = computeTimeWeightedUptimePct(props.buckets);
  const hoveredBucket =
    hoveredIndex !== null ? (props.buckets[hoveredIndex] ?? null) : null;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[13px]">
        <span className="text-[#8A8F98]">90-day availability</span>
        <span className="font-mono-tabular font-medium text-[#EDEDEF]">
          {formatUptimePct(overallUptime)}
        </span>
      </div>

      <div
        role="img"
        aria-label="90-day coverage bar"
        className="flex h-7 w-full items-center"
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {props.buckets.map((bucket, idx) => {
          const state = classifyDailyBucketState(bucket);
          const isHovered = hoveredIndex === idx;
          const barClass = BAR_COLOR_MAP[state];
          return (
            <button
              key={bucket.bucketStart}
              type="button"
              onMouseEnter={() => setHoveredIndex(idx)}
              onFocus={() => setHoveredIndex(idx)}
              onBlur={() => setHoveredIndex(null)}
              aria-label={`${formatUtcDateShort(bucket.bucketStart)}: ${state}`}
              className="flex h-full flex-1 items-center px-[1px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <span
                className={`h-6 w-full rounded-[1.5px] transition-[transform,opacity] duration-150 ease-[var(--ease-out)] ${barClass} ${
                  isHovered
                    ? 'scale-y-110 opacity-100 ring-1 ring-white/50'
                    : 'hover:opacity-100'
                }`}
              />
            </button>
          );
        })}
      </div>

      {hoveredBucket !== null ? (
        <div className="rounded-[6px] border border-white/[0.08] bg-[#08090A] p-2.5 space-y-1 text-[12px]">
          <div className="flex items-center justify-between font-mono-tabular">
            <span className="font-medium text-[#EDEDEF]">
              {formatUtcDateShort(hoveredBucket.bucketStart)}
            </span>
            <span className="font-semibold text-[#EDEDEF]">
              {formatUptimePct(computeBucketUptimePct(hoveredBucket.seconds))}{' '}
              availability
            </span>
          </div>

          <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#8A8F98]">
            <span>
              {hoveredBucket.latencyAvg !== null
                ? `avg ${formatLatencyMs(hoveredBucket.latencyAvg)} · min ${formatLatencyMs(hoveredBucket.latencyMin)} · max ${formatLatencyMs(hoveredBucket.latencyMax)}`
                : 'No latency samples'}
            </span>
            {hoveredBucket.seconds.DOWN > 0 ? (
              <span className="font-medium text-[#EF4444]">
                {formatDurationSeconds(hoveredBucket.seconds.DOWN)} outage
              </span>
            ) : hoveredBucket.seconds.DEGRADED > 0 ? (
              <span className="font-medium text-[#F59E0B]">
                {formatDurationSeconds(hoveredBucket.seconds.DEGRADED)} degraded
              </span>
            ) : (
              <span className="text-[#10B981]">Zero downtime</span>
            )}
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between text-[12px] text-[#7A8089]">
          <span>90 days ago</span>
          <span>Today</span>
        </div>
      )}
    </div>
  );
}
