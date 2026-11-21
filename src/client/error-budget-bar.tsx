// Renders an SLO Error Budget Burn Bar tracking allowable vs consumed downtime over 30 days.
import { AlertCircle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { computeTimeWeightedUptimePct, formatUptimePct } from './formatters.ts';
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

    for (const bucket of monitor.dailyRollups.slice(0, 30)) {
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
      : 'text-[#10B981]';

  return (
    <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-semibold text-[#EDEDEF]">
            SLO Error Budget (30d)
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              stats.isExhausted
                ? 'border border-[#EF4444]/25 bg-[#EF4444]/10 text-[#EF4444]'
                : stats.isAtRisk
                  ? 'border border-[#F59E0B]/25 bg-[#F59E0B]/10 text-[#F59E0B]'
                  : 'border border-[#10B981]/25 bg-[#10B981]/10 text-[#10B981]'
            }`}
          >
            {stats.isExhausted ? (
              <>
                <ShieldAlert className="h-3 w-3" />
                <span>Budget Exhausted</span>
              </>
            ) : stats.isAtRisk ? (
              <>
                <AlertCircle className="h-3 w-3" />
                <span>At Risk</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3 w-3" />
                <span>Healthy</span>
              </>
            )}
          </span>
        </div>

        <SegmentedControl<SloTarget>
          ariaLabel="SLO Target"
          size="xs"
          value={targetKey}
          options={SLO_OPTIONS}
          onChange={setTargetKey}
        />
      </div>

      {/* Burn Bar (compositor scaleX) */}
      <div className="space-y-1">
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div
            style={{ transform: `scaleX(${stats.consumedPct / 100})` }}
            className={`h-full w-full origin-left transition-transform duration-200 ease-[var(--ease-out)] ${
              stats.isExhausted
                ? 'bg-[#EF4444]'
                : stats.isAtRisk
                  ? 'bg-[#F59E0B]'
                  : 'bg-[#10B981]'
            }`}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-[#8A8F98]">
          <span>
            Consumed:{' '}
            <strong className="font-mono-tabular text-[#EDEDEF]">
              {formatDurationSeconds(stats.downtimeSeconds)}
            </strong>
          </span>
          <span>
            Remaining:{' '}
            <strong className={`font-mono-tabular ${budgetTextColor}`}>
              {formatDurationSeconds(stats.remainingBudgetSeconds)} (
              {stats.remainingPct.toFixed(1)}%)
            </strong>
          </span>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-3 gap-2 border-t border-white/[0.04] pt-2 font-mono-tabular text-[11px]">
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">
            Target SLO
          </div>
          <div className="text-[#EDEDEF]">{formatUptimePct(target * 100)}</div>
        </div>
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">
            Allowed Downtime
          </div>
          <div className="text-[#EDEDEF]">
            {formatDurationSeconds(stats.allowedDowntimeSeconds)}
          </div>
        </div>
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">
            30d Availability
          </div>
          <div className="text-[#EDEDEF]">
            {formatUptimePct(
              computeTimeWeightedUptimePct(monitor.dailyRollups),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
