// Renders 90-day micro and interactive coverage bars with time-weighted uptime tooltips.
import { useState } from 'react';
import {
  classifyDailyBucketState,
  computeBucketUptimePct,
  computeCoverageGapSeconds,
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatUptimePct,
  formatUtcDateShort,
} from './formatters.ts';
import type { DailySummaryBucket } from './types.ts';

const BAR_COLOR_MAP: Record<
  ReturnType<typeof classifyDailyBucketState>,
  string
> = {
  UP: 'bg-[#10B981]',
  DEGRADED: 'bg-[#F59E0B]',
  DOWN: 'bg-[#EF4444]',
  MAINTENANCE: 'bg-[#6366F1]',
  UNOBSERVED: 'bg-white/[0.08]',
};

export function MicroUptimeBar(props: {
  readonly buckets: readonly DailySummaryBucket[];
}) {
  // Show the most recent 45 days in the compact row bar for crisp 2px tick density.
  const recent = props.buckets.slice(-45);
  const ninetyDayPct = computeTimeWeightedUptimePct(props.buckets);

  return (
    <div className="flex items-center gap-2.5">
      <div
        role="img"
        className="flex h-3.5 items-center gap-[1.5px]"
        aria-label="Last 45 days coverage bar"
      >
        {recent.map((bucket) => {
          const state = classifyDailyBucketState(bucket);
          return (
            <span
              key={bucket.bucketStart}
              className={`h-3 w-[2px] rounded-[1px] ${BAR_COLOR_MAP[state]} opacity-85`}
            />
          );
        })}
      </div>
      <span className="w-[54px] text-right font-mono-tabular text-[11.5px] text-[#8A8F98]">
        {formatUptimePct(ninetyDayPct)}
      </span>
    </div>
  );
}

export function DetailedUptimeBar(props: {
  readonly buckets: readonly DailySummaryBucket[];
  readonly compact?: boolean;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const overallUptime = computeTimeWeightedUptimePct(props.buckets);
  const totalGapSeconds = computeCoverageGapSeconds(props.buckets);
  const hoveredBucket =
    hoveredIndex !== null ? (props.buckets[hoveredIndex] ?? null) : null;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#8A8F98]">90-day time-weighted coverage</span>
        <span className="font-mono-tabular font-medium text-[#EDEDEF]">
          {formatUptimePct(overallUptime)}
        </span>
      </div>

      <div className="relative">
        <div className="flex h-6 w-full items-center gap-[1.5px]">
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
                className={`h-5 flex-1 rounded-[1px] transition-opacity ${
                  BAR_COLOR_MAP[state]
                } ${isHovered ? 'opacity-100 ring-1 ring-white/40' : 'opacity-80 hover:opacity-100'}`}
              />
            );
          })}
        </div>

        {hoveredBucket !== null ? (
          <div className="mt-1.5 flex items-center justify-between rounded-[4px] border border-white/[0.08] bg-[#08090A] px-2.5 py-1.5 text-[11px]">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  BAR_COLOR_MAP[classifyDailyBucketState(hoveredBucket)]
                }`}
              />
              <span className="font-mono-tabular font-medium text-[#EDEDEF]">
                {formatUtcDateShort(hoveredBucket.bucketStart)}
              </span>
              <span className="text-[#8A8F98]">
                {classifyDailyBucketState(hoveredBucket)}
              </span>
            </div>
            <div className="flex items-center gap-3 font-mono-tabular text-[#8A8F98]">
              <span>
                uptime{' '}
                <strong className="font-normal text-[#EDEDEF]">
                  {formatUptimePct(
                    computeBucketUptimePct(hoveredBucket.seconds),
                  )}
                </strong>
              </span>
              {hoveredBucket.seconds.DOWN > 0 ? (
                <span className="text-[#EF4444]">
                  down {formatDurationSeconds(hoveredBucket.seconds.DOWN)}
                </span>
              ) : null}
              {hoveredBucket.seconds.DEGRADED > 0 ? (
                <span className="text-[#F59E0B]">
                  deg {formatDurationSeconds(hoveredBucket.seconds.DEGRADED)}
                </span>
              ) : null}
              {hoveredBucket.p95 !== null ? (
                <span>
                  ~p95{' '}
                  <strong className="font-normal text-[#EDEDEF]">
                    {formatLatencyMs(hoveredBucket.p95)}
                  </strong>
                </span>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between text-[10.5px] text-[#62666D]">
            <span>90d ago</span>
            {totalGapSeconds > 0 ? (
              <span className="font-mono-tabular">
                Excludes {formatDurationSeconds(totalGapSeconds)}{' '}
                unobserved/inactive gap
              </span>
            ) : (
              <span>100% observed UTC buckets</span>
            )}
            <span>Today (UTC)</span>
          </div>
        )}
      </div>
    </div>
  );
}
