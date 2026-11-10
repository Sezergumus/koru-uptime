// Renders a side-by-side monitor comparison modal with overlaid 24h sparklines and metrics.
import { Activity, ExternalLink, X } from 'lucide-react';
import { useMemo } from 'react';
import {
  computeTimeWeightedUptimePct,
  formatLatencyMs,
  formatMonitorTarget,
  formatUptimePct,
} from './formatters.ts';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

export function MonitorComparisonModal(props: {
  readonly monitorA: ClientMonitor;
  readonly monitorB: ClientMonitor;
  readonly onClose: () => void;
  readonly onInspect: (key: string) => void;
}) {
  const { monitorA, monitorB, onClose, onInspect } = props;

  const uptimeA = computeTimeWeightedUptimePct(monitorA.dailyRollups);
  const uptimeB = computeTimeWeightedUptimePct(monitorB.dailyRollups);

  const stateA = resolveVisualState(monitorA.health, monitorA.mode);
  const stateB = resolveVisualState(monitorB.health, monitorB.mode);

  // Compute 24h hourly points for overlay sparkline
  const sparklineData = useMemo(() => {
    const hoursA = monitorA.hourlyRollups.slice(-24);
    const hoursB = monitorB.hourlyRollups.slice(-24);
    const count = Math.max(hoursA.length, hoursB.length);
    if (count === 0) {
      return null;
    }

    const pointsA = hoursA.map(
      (h) => h.avgMs ?? monitorA.latestLatencyMs ?? 20,
    );
    const pointsB = hoursB.map(
      (h) => h.avgMs ?? monitorB.latestLatencyMs ?? 20,
    );

    const maxLatency = Math.max(10, ...pointsA, ...pointsB);

    const width = 560;
    const height = 90;
    const padding = 10;

    const buildPath = (pts: readonly number[]) => {
      if (pts.length === 0) {
        return '';
      }
      return pts
        .map((val, idx) => {
          const x =
            padding +
            (idx / Math.max(1, pts.length - 1)) * (width - 2 * padding);
          const y =
            height - padding - (val / maxLatency) * (height - 2 * padding);
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ');
    };

    return {
      width,
      height,
      maxLatency,
      pathA: buildPath(pointsA),
      pathB: buildPath(pointsB),
    };
  }, [monitorA, monitorB]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close comparison modal"
        onClick={onClose}
        className="fixed inset-0 bg-black/70 backdrop-blur-sm"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Monitor comparison"
        className="relative z-10 w-full max-w-[680px] rounded-[10px] border border-white/[0.1] bg-[#0F1012] p-5 text-[#EDEDEF] shadow-[0_20px_50px_rgba(0,0,0,0.8)]"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
              Side-by-Side Comparison
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Column Monitor Headers */}
        <div className="grid grid-cols-2 gap-4 border-b border-white/[0.06] py-3.5">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-cyan-400" />
              <StatusDot state={stateA} />
              <h3 className="truncate text-[13.5px] font-semibold text-[#EDEDEF]">
                {monitorA.name}
              </h3>
            </div>
            <div className="flex items-center gap-2 pl-4">
              <ProtocolBadge protocol={monitorA.config.type} />
              <span className="truncate font-mono-tabular text-[11px] text-[#8A8F98]">
                {formatMonitorTarget(monitorA.config)}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <StatusDot state={stateB} />
              <h3 className="truncate text-[13.5px] font-semibold text-[#EDEDEF]">
                {monitorB.name}
              </h3>
            </div>
            <div className="flex items-center gap-2 pl-4">
              <ProtocolBadge protocol={monitorB.config.type} />
              <span className="truncate font-mono-tabular text-[11px] text-[#8A8F98]">
                {formatMonitorTarget(monitorB.config)}
              </span>
            </div>
          </div>
        </div>

        {/* Superimposed 24h Latency Sparkline */}
        <div className="py-3.5 space-y-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-medium text-[#8A8F98]">
              24h Overlaid Response Time Curve
            </span>
            <div className="flex items-center gap-3 font-mono text-[11px]">
              <span className="flex items-center gap-1.5 text-cyan-400">
                <span className="h-2 w-2 rounded-full bg-cyan-400" />
                {monitorA.name}
              </span>
              <span className="flex items-center gap-1.5 text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                {monitorB.name}
              </span>
            </div>
          </div>

          {sparklineData ? (
            <div className="relative rounded-[6px] border border-white/[0.06] bg-[#08090A] p-2">
              <svg
                role="img"
                aria-label="Response time comparison curve"
                viewBox={`0 0 ${sparklineData.width} ${sparklineData.height}`}
                className="h-24 w-full overflow-visible"
              >
                <title>Response time comparison curve</title>
                <path
                  d={sparklineData.pathA}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={sparklineData.pathB}
                  fill="none"
                  stroke="#34D399"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="flex items-center justify-between px-1 text-[10px] font-mono-tabular text-[#62666D]">
                <span>24h ago</span>
                <span>Peak: {sparklineData.maxLatency.toFixed(0)}ms</span>
                <span>Now</span>
              </div>
            </div>
          ) : null}
        </div>

        {/* Metric Comparison Table */}
        <div className="divide-y divide-white/[0.05] rounded-[6px] border border-white/[0.06] bg-[#08090A] text-[12px]">
          <div className="grid grid-cols-3 px-3 py-2 text-[#8A8F98]">
            <span className="font-medium">Metric</span>
            <span className="text-cyan-400 font-medium">
              A ({monitorA.name})
            </span>
            <span className="text-emerald-400 font-medium">
              B ({monitorB.name})
            </span>
          </div>

          <div className="grid grid-cols-3 px-3 py-2 font-mono-tabular">
            <span className="text-[#8A8F98]">30d Availability</span>
            <span className="text-[#EDEDEF]">{formatUptimePct(uptimeA)}</span>
            <span className="text-[#EDEDEF]">{formatUptimePct(uptimeB)}</span>
          </div>

          <div className="grid grid-cols-3 px-3 py-2 font-mono-tabular">
            <span className="text-[#8A8F98]">Latest Latency</span>
            <span className="text-[#EDEDEF]">
              {formatLatencyMs(monitorA.latestLatencyMs)}
            </span>
            <span className="text-[#EDEDEF]">
              {formatLatencyMs(monitorB.latestLatencyMs)}
            </span>
          </div>

          <div className="grid grid-cols-3 px-3 py-2 font-mono-tabular">
            <span className="text-[#8A8F98]">Hourly p95</span>
            <span className="text-[#EDEDEF]">
              {formatLatencyMs(monitorA.hourlyP95Ms)}
            </span>
            <span className="text-[#EDEDEF]">
              {formatLatencyMs(monitorB.hourlyP95Ms)}
            </span>
          </div>

          <div className="grid grid-cols-3 px-3 py-2 font-mono-tabular">
            <span className="text-[#8A8F98]">Check Interval</span>
            <span className="text-[#EDEDEF]">{monitorA.intervalSeconds}s</span>
            <span className="text-[#EDEDEF]">{monitorB.intervalSeconds}s</span>
          </div>

          <div className="grid grid-cols-3 px-3 py-2 font-mono-tabular">
            <span className="text-[#8A8F98]">Failure Threshold</span>
            <span className="text-[#EDEDEF]">
              {monitorA.failureThreshold} checks
            </span>
            <span className="text-[#EDEDEF]">
              {monitorB.failureThreshold} checks
            </span>
          </div>
        </div>

        {/* Modal Footer Actions */}
        <div className="flex items-center justify-between border-t border-white/[0.06] pt-4 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[5px] border border-white/[0.08] bg-[#0F1012] px-3 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF]"
          >
            Close
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onInspect(monitorA.key);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-cyan-500/20 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-400 hover:bg-cyan-500/20"
            >
              <span>Inspect A</span>
              <ExternalLink className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onInspect(monitorB.key);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-emerald-500/20 bg-emerald-500/10 px-3 text-[12px] font-medium text-emerald-400 hover:bg-emerald-500/20"
            >
              <span>Inspect B</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
