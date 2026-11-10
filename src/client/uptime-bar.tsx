// Renders calm 30-day and 90-day coverage bars where only degraded or down buckets use color.
import { useState } from 'react';
import {
  classifyDailyBucketState,
  computeBucketUptimePct,
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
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
  const recent = props.buckets.slice(-30);
  const ninetyDayPct = computeTimeWeightedUptimePct(props.buckets);

  return (
    <div className="flex items-center gap-3">
      <div
        role="img"
        className="flex h-4 items-center gap-[2px]"
        aria-label="Last 30 days coverage bar"
      >
        {recent.map((bucket) => {
          const state = classifyDailyBucketState(bucket);
          const pct = computeBucketUptimePct(bucket.seconds);
          return (
            <span
              key={bucket.bucketStart}
              title={`${formatUtcDateShort(bucket.bucketStart)} · ${formatUptimePct(pct)}`}
              className={`h-3.5 w-[2.5px] rounded-[1px] transition-opacity ${BAR_COLOR_MAP[state]} hover:opacity-100`}
            />
          );
        })}
      </div>
      <span className="w-[62px] text-right font-mono-tabular text-[13px] text-[#8A8F98]">
        {formatUptimePct(ninetyDayPct)}
      </span>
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

      <div className="flex h-7 w-full items-center gap-[2px]">
        {props.buckets.map((bucket, idx) => {
          const state = classifyDailyBucketState(bucket);
          const isHovered = hoveredIndex === idx;
          return (
            <button
              key={bucket.bucketStart}
              type="button"
              onMouseEnter={() => setHoveredIndex(idx)}
              onMouseLeave={() => setHoveredIndex(null)}
              onFocus={() => setHoveredIndex(idx)}
              onBlur={() => setHoveredIndex(null)}
              aria-label={`${formatUtcDateShort(bucket.bucketStart)}: ${state}`}
              className={`h-6 flex-1 rounded-[1.5px] transition-opacity ${
                BAR_COLOR_MAP[state]
              } ${isHovered ? 'opacity-100 ring-1 ring-white/40' : 'hover:opacity-100'}`}
            />
          );
        })}
      </div>

      {hoveredBucket !== null ? (
        <div className="flex items-center justify-between text-[12.5px] text-[#8A8F98]">
          <span className="font-mono-tabular text-[#EDEDEF]">
            {formatUtcDateShort(hoveredBucket.bucketStart)}
          </span>
          <span className="font-mono-tabular">
            {formatUptimePct(computeBucketUptimePct(hoveredBucket.seconds))}
            {hoveredBucket.seconds.DOWN > 0
              ? ` · ${formatDurationSeconds(hoveredBucket.seconds.DOWN)} down`
              : hoveredBucket.seconds.DEGRADED > 0
                ? ` · ${formatDurationSeconds(hoveredBucket.seconds.DEGRADED)} degraded`
                : ''}
          </span>
        </div>
      ) : (
        <div className="flex items-center justify-between text-[12px] text-[#62666D]">
          <span>90 days ago</span>
          <span>Today</span>
        </div>
      )}
    </div>
  );
}
