// Renders an SLO Error Budget Burn Bar tracking allowable vs consumed downtime over 30 days.
import { useMemo, useState } from 'react';
import { computeTimeWeightedUptimePct } from './formatters.ts';
import {
  SegmentedControl,
  type SegmentedOption,
} from './segmented-control.tsx';
import type { ClientMonitor } from './types.ts';

type SloTarget = '0.999' | '0.9999';

const SLO_OPTIONS: readonly SegmentedOption<SloTarget>[] = [
  { value: '0.999', label: '99.9%' },
  { value: '0.9999', label: '99.99%' },
];

function formatDurationSeconds(seconds: number): string {
  if (seconds <= 0) {
    return '0s';
  }
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const h = Math.floor(m / 60);
  const remainingM = m % 60;

  if (h > 0) {
    return `${h}h ${remainingM}m`;
  }
  if (m > 0) {
    return `${m}m ${s}s`;
  }
  return `${s}s`;
}

export function ErrorBudgetBar(props: { readonly monitor: ClientMonitor }) {
  const { monitor } = props;
  const [targetKey, setTargetKey] = useState<SloTarget>('0.999');
  const target = targetKey === '0.9999' ? 0.9999 : 0.999;

  const stats = useMemo(() => {
    const totalPeriodSeconds = 30 * 86400;
    const allowedDowntimeSeconds = totalPeriodSeconds * (1 - target);

    let totalObservedSeconds = 0;
    let downtimeSeconds = 0;

    for (const bucket of monitor.dailyRollups.slice(-30)) {
      const up = bucket.seconds.UP ?? 0;
      const deg = bucket.seconds.DEGRADED ?? 0;
      const down = bucket.seconds.DOWN ?? 0;
      totalObservedSeconds += up + deg + down;
      downtimeSeconds += down + deg * 0.5;
    }

    if (totalObservedSeconds === 0) {
      const uptime = computeTimeWeightedUptimePct(monitor.dailyRollups) ?? 100;
      downtimeSeconds = totalPeriodSeconds * ((100 - uptime) / 100);
    }

    const remainingBudgetSeconds = Math.max(
      0,
      allowedDowntimeSeconds - downtimeSeconds,
    );
    const consumedPct = Math.min(
      100,
      (downtimeSeconds / allowedDowntimeSeconds) * 100,
    );
    const remainingPct = Math.max(0, 100 - consumedPct);
    const isExhausted = remainingBudgetSeconds <= 0;
    const isAtRisk = !isExhausted && remainingPct < 25;

    return {
      allowedDowntimeSeconds,
      downtimeSeconds,
      remainingBudgetSeconds,
      consumedPct,
      remainingPct,
      isExhausted,
      isAtRisk,
    };
  }, [monitor.dailyRollups, target]);

  const budgetTextColor = stats.isExhausted
    ? 'text-[#EF4444]'
    : stats.isAtRisk
      ? 'text-[#F59E0B]'
      : 'text-[#8A8F98]';

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-[#EDEDEF]">
          Error budget
          <span className="ml-2 text-[12px] font-normal text-[#7A8089]">
            30 days
          </span>
        </span>
        <SegmentedControl<SloTarget>
          ariaLabel="SLO target"
          size="xs"
          value={targetKey}
          options={SLO_OPTIONS}
          onChange={setTargetKey}
        />
      </div>

      {/* Burn bar (compositor scaleX) stays neutral until the budget is at risk */}
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
        <div
          style={{ transform: `scaleX(${stats.consumedPct / 100})` }}
          className={`h-full w-full origin-left transition-transform duration-200 ease-[var(--ease-out)] ${
            stats.isExhausted
              ? 'bg-[#EF4444]'
              : stats.isAtRisk
                ? 'bg-[#F59E0B]'
                : 'bg-white/50'
          }`}
        />
      </div>
      <div className="flex items-center justify-between font-mono-tabular text-[12px] text-[#8A8F98]">
        <span>
          {formatDurationSeconds(stats.downtimeSeconds)} of{' '}
          {formatDurationSeconds(stats.allowedDowntimeSeconds)} used
        </span>
        <span className={budgetTextColor}>
          {stats.isExhausted
            ? 'exhausted'
            : `${stats.remainingPct.toFixed(1)}% left`}
        </span>
      </div>
    </div>
  );
}
