// Renders an inline side-by-side two-card comparison view with overlaid 24h response curves.
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  ExternalLink,
  FolderGit2,
  Play,
  X,
} from 'lucide-react';
import { useMemo } from 'react';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import { ErrorBudgetBar } from './error-budget-bar.tsx';
import {
  computeTimeWeightedUptimePct,
  formatLatencyMs,
  formatMonitorTarget,
  formatUptimePct,
} from './formatters.ts';
import { LatencyPercentileBar } from './latency-percentile-bar.tsx';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusBadge } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { DetailedUptimeBar } from './uptime-bar.tsx';

function CompareMonitorCard(props: {
  readonly label: 'A' | 'B';
  readonly accentClass: string;
  readonly dotClass: string;
  readonly monitor: ClientMonitor;
  readonly options: readonly SelectOption<string>[];
  readonly onChangeMonitor: (key: string) => void;
  readonly onInspect: (key: string) => void;
  readonly onRunCheck: (key: string) => void;
}) {
  const { monitor, label } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const uptime30d = computeTimeWeightedUptimePct(monitor.dailyRollups);

  return (
    <div
      className={`flex flex-col rounded-[8px] border bg-[#0F1012] p-4 space-y-4 ${props.accentClass}`}
    >
      {/* Top Card Selector & Label */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${props.dotClass}`} />
          <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-[#8A8F98]">
            Monitor {label}
          </span>
        </div>

        <CustomSelect<string>
          ariaLabel={`Select Monitor ${label}`}
          size="sm"
          className="w-[220px]"
          value={monitor.key}
          options={props.options}
          onChange={props.onChangeMonitor}
        />
      </div>

      {/* Identity Header */}
      <div className="space-y-1.5 border-b border-white/[0.06] pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[16px] font-semibold tracking-tight text-[#EDEDEF]">
            {monitor.name}
          </h3>
          <StatusBadge state={visualState} />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8A8F98]">
          <ProtocolBadge protocol={monitor.config.type} />
          <span className="inline-flex items-center gap-1 rounded bg-white/[0.04] px-1.5 py-0.5 text-[11px]">
            <FolderGit2 className="h-3 w-3 text-[#62666D]" />
            <span>{monitor.project}</span>
          </span>
          <span className="truncate font-mono-tabular text-[11.5px] text-[#62666D]">
            {formatMonitorTarget(monitor.config)}
          </span>
        </div>
      </div>

      {/* KPI Metrics Grid */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-[5px] border border-white/[0.05] bg-[#08090A] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">30d Uptime</div>
          <div className="mt-0.5 font-mono-tabular text-[14px] font-semibold text-emerald-400">
            {formatUptimePct(uptime30d)}
          </div>
        </div>
        <div className="rounded-[5px] border border-white/[0.05] bg-[#08090A] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Latency</div>
          <div className="mt-0.5 font-mono-tabular text-[14px] font-semibold text-[#EDEDEF]">
            {formatLatencyMs(monitor.latestLatencyMs)}
          </div>
        </div>
        <div className="rounded-[5px] border border-white/[0.05] bg-[#08090A] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Hourly p95</div>
          <div className="mt-0.5 font-mono-tabular text-[14px] font-semibold text-[#EDEDEF]">
            {formatLatencyMs(monitor.hourlyP95Ms)}
          </div>
        </div>
        <div className="rounded-[5px] border border-white/[0.05] bg-[#08090A] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Cadence</div>
          <div className="mt-0.5 font-mono-tabular text-[14px] font-semibold text-[#EDEDEF]">
            {monitor.intervalSeconds}s · {monitor.failureThreshold}f
          </div>
        </div>
      </div>

      {/* 90-day Coverage */}
      <DetailedUptimeBar buckets={monitor.dailyRollups} />

      {/* Percentile Bar */}
      <LatencyPercentileBar
        samples={monitor.recentChecks}
        fallbackP95={monitor.hourlyP95Ms}
      />

      {/* SLO Error Budget */}
      <ErrorBudgetBar monitor={monitor} />

      {/* Card Footer Actions */}
      <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
        <button
          type="button"
          onClick={() => props.onRunCheck(monitor.key)}
          className="inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#141518] px-3 text-[12px] font-medium text-[#EDEDEF] hover:border-white/[0.18]"
        >
          <Play className="h-3 w-3 text-emerald-400" />
          <span>Run check</span>
        </button>

        <button
          type="button"
          onClick={() => props.onInspect(monitor.key)}
          className="inline-flex h-7.5 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#08090A] px-3 text-[12px] font-medium text-[#8A8F98] hover:text-[#EDEDEF]"
        >
          <span>Inspect full details</span>
          <ExternalLink className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

export function MonitorComparisonView(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly monitorA: ClientMonitor;
  readonly monitorB: ClientMonitor;
  readonly onChangePair: (pair: [string, string]) => void;
  readonly onClose: () => void;
  readonly onInspect: (key: string) => void;
  readonly onRunCheck: (key: string) => void;
}) {
  const { monitors, monitorA, monitorB, onChangePair, onClose, onInspect } =
    props;

  const monitorOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      monitors.map((m) => ({
        value: m.key,
        label: `${m.project} · ${m.name}`,
      })),
    [monitors],
  );

  // Overlaid 24h hourly curve calculation
  const chartData = useMemo(() => {
    const hoursA = monitorA.hourlyRollups.slice(-24);
    const hoursB = monitorB.hourlyRollups.slice(-24);
    const count = Math.max(hoursA.length, hoursB.length);
    if (count === 0) {
      return null;
    }

    const ptsA = hoursA.map((h) => h.avgMs ?? monitorA.latestLatencyMs ?? 20);
    const ptsB = hoursB.map((h) => h.avgMs ?? monitorB.latestLatencyMs ?? 20);

    const avgA =
      ptsA.length > 0 ? ptsA.reduce((s, v) => s + v, 0) / ptsA.length : 0;
    const avgB =
      ptsB.length > 0 ? ptsB.reduce((s, v) => s + v, 0) / ptsB.length : 0;

    const maxLatency = Math.max(10, ...ptsA, ...ptsB);
    const width = 800;
    const height = 110;
    const pad = 10;

    const buildPath = (pts: readonly number[]) =>
      pts
        .map((val, idx) => {
          const x =
            pad + (idx / Math.max(1, pts.length - 1)) * (width - 2 * pad);
          const y = height - pad - (val / maxLatency) * (height - 2 * pad);
          return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        })
        .join(' ');

    return {
      width,
      height,
      maxLatency,
      avgA,
      avgB,
      pathA: buildPath(ptsA),
      pathB: buildPath(ptsB),
    };
  }, [monitorA, monitorB]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Top Bar */}
      <div className="flex shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/60 px-6 py-3.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-2.5 text-[12.5px] font-medium text-[#8A8F98] hover:text-[#EDEDEF]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to list</span>
          </button>

          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-cyan-400" />
            <h1 className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
              Side-by-Side Comparison
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onChangePair([monitorB.key, monitorA.key])}
            className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-3 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF]"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Swap A / B</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            title="Close comparison (Esc)"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[5px] text-[#8A8F98] hover:bg-white/[0.05] hover:text-[#EDEDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable Comparison Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Two Side-by-Side Cards */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <CompareMonitorCard
            label="A"
            accentClass="border-cyan-500/25"
            dotClass="bg-cyan-400"
            monitor={monitorA}
            options={monitorOptions}
            onChangeMonitor={(k) => onChangePair([k, monitorB.key])}
            onInspect={onInspect}
            onRunCheck={props.onRunCheck}
          />

          <CompareMonitorCard
            label="B"
            accentClass="border-emerald-500/25"
            dotClass="bg-emerald-400"
            monitor={monitorB}
            options={monitorOptions}
            onChangeMonitor={(k) => onChangePair([monitorA.key, k])}
            onInspect={onInspect}
            onRunCheck={props.onRunCheck}
          />
        </div>

        {/* Shared Overlaid 24h Curve */}
        {chartData ? (
          <div className="rounded-[8px] border border-white/[0.08] bg-[#0F1012] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-[13.5px] font-semibold text-[#EDEDEF]">
                  24-Hour Overlaid Latency Curve
                </h3>
                <p className="text-[12px] text-[#8A8F98]">
                  24h Avg: Monitor A ({chartData.avgA.toFixed(1)}ms) vs Monitor
                  B ({chartData.avgB.toFixed(1)}ms)
                </p>
              </div>

              <div className="flex items-center gap-4 font-mono text-[11.5px]">
                <span className="flex items-center gap-1.5 text-cyan-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-cyan-400" />A ·{' '}
                  {monitorA.name}
                </span>
                <span className="flex items-center gap-1.5 text-emerald-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />B
                  · {monitorB.name}
                </span>
              </div>
            </div>

            <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3">
              <svg
                role="img"
                aria-label="24-Hour Overlaid Latency Comparison Chart"
                viewBox={`0 0 ${chartData.width} ${chartData.height}`}
                className="h-28 w-full overflow-visible"
              >
                <title>24-Hour Overlaid Latency Comparison Chart</title>
                <path
                  d={chartData.pathA}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d={chartData.pathB}
                  fill="none"
                  stroke="#34D399"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="mt-1 flex items-center justify-between px-1 font-mono-tabular text-[10.5px] text-[#62666D]">
                <span>24h ago</span>
                <span>
                  Shared Scale Peak: {chartData.maxLatency.toFixed(0)}ms
                </span>
                <span>Now</span>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
