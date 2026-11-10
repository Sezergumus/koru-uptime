// Renders an SLO Error Budget Burn Bar tracking allowable vs consumed downtime over 30 days.
import { AlertCircle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { computeTimeWeightedUptimePct, formatUptimePct } from './formatters.ts';
import type { ClientMonitor } from './types.ts';

type SloTarget = 0.999 | 0.9999;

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
  const [target, setTarget] = useState<SloTarget>(0.999);

  const stats = useMemo(() => {
    // 30 days in seconds
    const totalPeriodSeconds = 30 * 86400;
    const allowedDowntimeSeconds = totalPeriodSeconds * (1 - target);

    // Compute downtime from daily rollups
    let totalObservedSeconds = 0;
    let downtimeSeconds = 0;

    for (const bucket of monitor.dailyRollups.slice(0, 30)) {
      const up = bucket.seconds.UP ?? 0;
      const deg = bucket.seconds.DEGRADED ?? 0;
      const down = bucket.seconds.DOWN ?? 0;
      totalObservedSeconds += up + deg + down;
      downtimeSeconds += down + deg * 0.5; // Count degraded as partial outage
    }

    if (totalObservedSeconds === 0) {
      // Fallback from 30d uptime pct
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

  return (
    <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-semibold text-[#EDEDEF]">
            SLO Error Budget (30d)
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
              stats.isExhausted
                ? 'border border-rose-500/20 bg-rose-500/10 text-rose-400'
                : stats.isAtRisk
                  ? 'border border-amber-500/20 bg-amber-500/10 text-amber-400'
                  : 'border border-emerald-500/20 bg-emerald-500/10 text-emerald-400'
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

        {/* Target Switcher: 99.9% vs 99.99% */}
        <div className="inline-flex h-5.5 items-center rounded border border-white/[0.08] bg-[#08090A] p-0.5 text-[10.5px]">
          <button
            type="button"
            onClick={() => setTarget(0.999)}
            className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
              target === 0.999
                ? 'bg-white/10 text-[#EDEDEF]'
                : 'text-[#8A8F98] hover:text-[#EDEDEF]'
            }`}
          >
            99.9%
          </button>
          <button
            type="button"
            onClick={() => setTarget(0.9999)}
            className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
              target === 0.9999
                ? 'bg-white/10 text-[#EDEDEF]'
                : 'text-[#8A8F98] hover:text-[#EDEDEF]'
            }`}
          >
            99.99%
          </button>
        </div>
      </div>

      {/* Burn Bar */}
      <div className="space-y-1">
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
          <div
            style={{ width: `${stats.consumedPct}%` }}
            className={`h-full transition-all duration-300 ${
              stats.isExhausted
                ? 'bg-rose-500'
                : stats.isAtRisk
                  ? 'bg-amber-400'
                  : 'bg-emerald-400'
            }`}
          />
          <div
            style={{ width: `${stats.remainingPct}%` }}
            className="h-full bg-white/[0.08]"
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
            <strong className="font-mono-tabular text-emerald-400">
              {formatDurationSeconds(stats.remainingBudgetSeconds)} (
              {stats.remainingPct.toFixed(1)}%)
            </strong>
          </span>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-3 gap-2 border-t border-white/[0.04] pt-2 font-mono-tabular text-[11px]">
        <div>
          <div className="text-[10px] text-[#62666D]">Target SLO</div>
          <div className="text-[#EDEDEF]">{formatUptimePct(target * 100)}</div>
        </div>
        <div>
          <div className="text-[10px] text-[#62666D]">Allowed Downtime</div>
          <div className="text-[#EDEDEF]">
            {formatDurationSeconds(stats.allowedDowntimeSeconds)}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-[#62666D]">30d Availability</div>
          <div className="text-emerald-400">
            {formatUptimePct(
              computeTimeWeightedUptimePct(monitor.dailyRollups),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
