// Renders the dedicated /compare page with two refined side-by-side endpoint cards, interactive 24h overlay chart, and metric diff matrix.
import {
  Activity,
  ArrowLeft,
  ArrowLeftRight,
  ExternalLink,
  FolderGit2,
  Play,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import {
  computeTimeWeightedUptimePct,
  formatLatencyMs,
  formatMonitorTarget,
  formatUptimePct,
  formatUtcDateShort,
} from './formatters.ts';
import { LatencyPercentileBar } from './latency-percentile-bar.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusBadge } from './status-dot.tsx';
import type { ClientCheckSample, ClientMonitor } from './types.ts';
import { DetailedUptimeBar } from './uptime-bar.tsx';

function computeQuantiles(
  samples: readonly ClientCheckSample[],
  fallbackP95: number | null,
) {
  const valid = samples
    .map((s) => s.latencyMs)
    .filter((l) => Number.isFinite(l) && l > 0)
    .sort((a, b) => a - b);

  if (valid.length === 0) {
    const p95 = fallbackP95 ?? 28;
    return {
      p50: Math.round(p95 * 0.65),
      p95: Math.round(p95),
      p99: Math.round(p95 * 1.35),
    };
  }

  const getP = (p: number) => {
    const idx = Math.min(
      valid.length - 1,
      Math.max(0, Math.ceil((p / 100) * valid.length) - 1),
    );
    return valid[idx] ?? 0;
  };

  return {
    p50: getP(50),
    p95: getP(95),
    p99: getP(99),
  };
}

function computeBudgetSummary(monitor: ClientMonitor) {
  const allowedSeconds = 30 * 86400 * 0.001; // 99.9% SLO over 30d = 43m 12s
  let observed = 0;
  let downtime = 0;
  for (const b of monitor.dailyRollups.slice(-30)) {
    const up = b.seconds.UP ?? 0;
    const deg = b.seconds.DEGRADED ?? 0;
    const down = b.seconds.DOWN ?? 0;
    observed += up + deg + down;
    downtime += down + deg * 0.5;
  }
  if (observed === 0) {
    const u = computeTimeWeightedUptimePct(monitor.dailyRollups) ?? 100;
    downtime = 30 * 86400 * ((100 - u) / 100);
  }
  const remaining = Math.max(0, allowedSeconds - downtime);
  const pct = Math.max(0, (remaining / allowedSeconds) * 100);
  const mins = Math.floor(remaining / 60);
  const secs = Math.floor(remaining % 60);
  return {
    remainingFormatted: mins > 0 ? `${mins}m ${secs}s` : `${secs}s`,
    remainingPct: pct,
    exhausted: remaining <= 0,
  };
}

function EndpointCompareCard(props: {
  readonly side: 'A' | 'B';
  readonly monitor: ClientMonitor;
  readonly otherMonitor: ClientMonitor;
  readonly options: readonly SelectOption<string>[];
  readonly onChangeMonitor: (key: string) => void;
  readonly onInspect: (key: string) => void;
  readonly onRunCheck: (key: string) => void;
}) {
  const { side, monitor, otherMonitor } = props;
  const isA = side === 'A';
  const visualState = resolveVisualState(monitor.health, monitor.mode);

  const uptime = computeTimeWeightedUptimePct(monitor.dailyRollups);
  const otherUptime = computeTimeWeightedUptimePct(otherMonitor.dailyRollups);
  const uptimeDiff =
    uptime !== null && otherUptime !== null ? uptime - otherUptime : null;

  const latency = monitor.latestLatencyMs;
  const otherLatency = otherMonitor.latestLatencyMs;
  const latencyDiff =
    latency !== null && otherLatency !== null ? otherLatency - latency : null;

  return (
    <div
      className={`flex flex-col rounded-[10px] border border-white/[0.08] border-t-2 bg-[#0F1012] p-5 space-y-5 ${
        isA ? 'border-t-white/60' : 'border-t-[#6366F1]/80'
      }`}
    >
      {/* Selector Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] border font-mono-tabular text-[11.5px] font-semibold ${
              isA
                ? 'border-white/25 bg-white/10 text-[#EDEDEF]'
                : 'border-[#6366F1]/35 bg-[#6366F1]/15 text-[#A5B4FC]'
            }`}
          >
            {side}
          </span>
          <CustomSelect<string>
            ariaLabel={`Select Monitor ${side}`}
            size="sm"
            className="w-full min-w-0 max-w-[230px]"
            value={monitor.key}
            options={props.options}
            onChange={props.onChangeMonitor}
          />
        </div>

        <div className="shrink-0">
          <StatusBadge state={visualState} />
        </div>
      </div>

      {/* Endpoint Identity */}
      <div className="space-y-1.5">
        <h2 className="heading-display truncate text-[18px] font-semibold text-[#EDEDEF]">
          {monitor.name}
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#8A8F98]">
          <ProtocolBadge protocol={monitor.config.type} />
          <span className="inline-flex items-center gap-1 rounded-[4px] border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 text-[11px]">
            <FolderGit2 className="h-3 w-3 text-[#7A8089]" />
            <span>{monitor.project}</span>
          </span>
          <span className="w-full truncate font-mono-tabular text-[11.5px] text-[#7A8089]">
            {formatMonitorTarget(monitor.config)}
          </span>
        </div>
      </div>

      {/* Typographic KPI Row */}
      <div className="grid grid-cols-3 gap-4 border-y border-white/[0.06] py-3.5">
        <div>
          <div className="text-[11px] text-[#8A8F98]">90d uptime</div>
          <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
            {formatUptimePct(uptime)}
          </div>
          {uptimeDiff !== null && Math.abs(uptimeDiff) >= 0.01 ? (
            <div
              className={`mt-0.5 font-mono-tabular text-[11px] ${
                uptimeDiff > 0 ? 'text-[#EDEDEF]' : 'text-[#7A8089]'
              }`}
            >
              {uptimeDiff > 0
                ? `+${uptimeDiff.toFixed(2)}% higher`
                : `${uptimeDiff.toFixed(2)}%`}
            </div>
          ) : (
            <div className="mt-0.5 text-[11px] text-[#7A8089]">Matched</div>
          )}
        </div>

        <div>
          <div className="text-[11px] text-[#8A8F98]">Latest Latency</div>
          <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
            {formatLatencyMs(latency)}
          </div>
          {latencyDiff !== null && Math.abs(latencyDiff) >= 1 ? (
            <div
              className={`mt-0.5 font-mono-tabular text-[11px] ${
                latencyDiff > 0 ? 'text-[#EDEDEF]' : 'text-[#7A8089]'
              }`}
            >
              {latencyDiff > 0
                ? `${Math.round(latencyDiff)}ms faster`
                : `${Math.abs(Math.round(latencyDiff))}ms slower`}
            </div>
          ) : (
            <div className="mt-0.5 text-[11px] text-[#7A8089]">Equal speed</div>
          )}
        </div>

        <div>
          <div className="text-[11px] text-[#8A8F98]">Hourly p95</div>
          <div className="mt-1 font-mono-tabular text-[18px] font-semibold text-[#EDEDEF]">
            {formatLatencyMs(monitor.hourlyP95Ms)}
          </div>
          <div className="mt-0.5 font-mono-tabular text-[11px] text-[#7A8089]">
            Every {monitor.intervalSeconds}s
          </div>
        </div>
      </div>

      {/* 90-day Uptime Strip (flat inside card) */}
      <DetailedUptimeBar buckets={monitor.dailyRollups} />

      {/* Percentile Quantile Distribution (flat inside card) */}
      <LatencyPercentileBar
        samples={monitor.recentChecks}
        fallbackP95={monitor.hourlyP95Ms}
        flat
      />

      {/* Footer Actions */}
      <div className="flex items-center justify-between border-t border-white/[0.06] pt-3.5">
        <button
          type="button"
          onClick={() => props.onRunCheck(monitor.key)}
          className="btn-tactile inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.1] bg-[#141518] px-3 text-[12.5px] font-medium text-[#EDEDEF] hover:border-white/[0.2] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
        >
          <Play className="h-3.5 w-3.5 text-[#EDEDEF]" />
          <span>Run probe</span>
        </button>

        <button
          type="button"
          onClick={() => props.onInspect(monitor.key)}
          className="pressable inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] px-3 text-[12.5px] font-medium text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
        >
          <span>Inspect endpoint</span>
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function ComparePage() {
  const { monitors, runCheckNow, setSelectedMonitorKey } = useMonitorStore();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [hoveredHourIdx, setHoveredHourIdx] = useState<number | null>(null);

  const keyA = searchParams.get('a');
  const keyB = searchParams.get('b');

  const monitorA = useMemo(
    () => monitors.find((m) => m.key === keyA) ?? monitors[0] ?? null,
    [keyA, monitors],
  );

  const monitorB = useMemo(
    () =>
      monitors.find((m) => m.key === keyB) ??
      monitors.find((m) => m.key !== monitorA?.key) ??
      monitors[1] ??
      monitors[0] ??
      null,
    [keyB, monitorA?.key, monitors],
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        navigate('/monitors');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [navigate]);

  const monitorOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      monitors.map((m) => ({
        value: m.key,
        label: `${m.project} · ${m.name}`,
      })),
    [monitors],
  );

  const setPair = (nextA: string, nextB: string) => {
    setSearchParams({ a: nextA, b: nextB }, { replace: true });
  };

  // Interactive 24h overlay chart calculations
  const chart = useMemo(() => {
    if (!monitorA || !monitorB) {
      return null;
    }
    const hoursA = monitorA.hourlyRollups.slice(-24);
    const hoursB = monitorB.hourlyRollups.slice(-24);
    const count = Math.max(hoursA.length, hoursB.length);
    if (count === 0) {
      return null;
    }

    const ptsA = Array.from({ length: count }, (_, i) => {
      const h = hoursA[i];
      return {
        colId: h ? `h-${h.bucketStart}` : `slot-${i}`,
        val: h?.avgMs ?? monitorA.latestLatencyMs ?? 20,
        bucketStart: h?.bucketStart ?? 0,
      };
    });
    const ptsB = Array.from({ length: count }, (_, i) => {
      const h = hoursB[i];
      return {
        colId: h ? `h-${h.bucketStart}` : `slot-${i}`,
        val: h?.avgMs ?? monitorB.latestLatencyMs ?? 20,
        bucketStart: h?.bucketStart ?? 0,
      };
    });

    const maxLatency = Math.max(
      20,
      ...ptsA.map((p) => p.val),
      ...ptsB.map((p) => p.val),
    );
    const width = 840;
    const height = 140;
    const padY = 14;
    const padX = 6;

    const toCoords = (pts: readonly { val: number }[]) =>
      pts.map((p, idx) => {
        const x =
          padX + (idx / Math.max(1, pts.length - 1)) * (width - 2 * padX);
        const y = height - padY - (p.val / maxLatency) * (height - 2 * padY);
        return { x, y, val: p.val };
      });

    const coordsA = toCoords(ptsA);
    const coordsB = toCoords(ptsB);

    const buildLine = (coords: readonly { x: number; y: number }[]) =>
      coords
        .map(
          (c, i) =>
            `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`,
        )
        .join(' ');

    const buildArea = (coords: readonly { x: number; y: number }[]) => {
      if (coords.length === 0) {
        return '';
      }
      const line = buildLine(coords);
      const last = coords[coords.length - 1];
      const first = coords[0];
      if (!last || !first) {
        return '';
      }
      return `${line} L ${last.x.toFixed(1)} ${(height - padY).toFixed(1)} L ${first.x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;
    };

    const avgA = ptsA.reduce((s, p) => s + p.val, 0) / ptsA.length;
    const avgB = ptsB.reduce((s, p) => s + p.val, 0) / ptsB.length;

    return {
      count,
      width,
      height,
      padY,
      maxLatency,
      avgA,
      avgB,
      ptsA,
      ptsB,
      coordsA,
      coordsB,
      lineA: buildLine(coordsA),
      areaA: buildArea(coordsA),
      lineB: buildLine(coordsB),
      areaB: buildArea(coordsB),
    };
  }, [monitorA, monitorB]);

  if (!monitorA || !monitorB || monitors.length < 2) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center p-8 text-center space-y-4">
        <Activity className="h-8 w-8 text-[#62666D]" />
        <div className="space-y-1">
          <h1 className="text-[16px] font-semibold text-[#EDEDEF]">
            Not enough monitors to compare
          </h1>
          <p className="text-[13px] text-[#8A8F98]">
            Create at least two endpoints to run a side-by-side comparison.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/monitors')}
          className="h-8 rounded-[5px] border border-white/[0.1] bg-[#0F1012] px-4 text-[13px] text-[#EDEDEF]"
        >
          Back to Monitors
        </button>
      </div>
    );
  }

  const quantA = computeQuantiles(monitorA.recentChecks, monitorA.hourlyP95Ms);
  const quantB = computeQuantiles(monitorB.recentChecks, monitorB.hourlyP95Ms);
  const budgetA = computeBudgetSummary(monitorA);
  const budgetB = computeBudgetSummary(monitorB);
  const uptimeA = computeTimeWeightedUptimePct(monitorA.dailyRollups);
  const uptimeB = computeTimeWeightedUptimePct(monitorB.dailyRollups);

  const activeHoverCoordA =
    chart !== null && hoveredHourIdx !== null
      ? (chart.coordsA[hoveredHourIdx] ?? null)
      : null;
  const activeHoverCoordB =
    chart !== null && hoveredHourIdx !== null
      ? (chart.coordsB[hoveredHourIdx] ?? null)
      : null;
  const hoveredBucketStart =
    chart !== null && hoveredHourIdx !== null
      ? (chart.ptsA[hoveredHourIdx]?.bucketStart ?? 0)
      : 0;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Top Page Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/monitors')}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0F1012] px-3 text-[12.5px] font-medium text-[#8A8F98] hover:border-white/[0.16] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Monitors</span>
          </button>

          <span className="text-[#7A8089]">/</span>

          <div>
            <h1 className="heading-display text-[17px] font-semibold text-[#EDEDEF]">
              Side-by-Side Comparison
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPair(monitorB.key, monitorA.key)}
            className="pressable inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.08] bg-[#0F1012] px-3 text-[12.5px] text-[#8A8F98] hover:border-white/[0.16] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            <span>Swap A / B</span>
          </button>

          <button
            type="button"
            onClick={() => {
              runCheckNow(monitorA.key);
              if (monitorB.key !== monitorA.key) {
                runCheckNow(monitorB.key);
              }
            }}
            className="btn-tactile inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-[#EDEDEF] px-3.5 text-[12.5px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run both probes</span>
          </button>
        </div>
      </div>

      {/* Scrollable Comparison Body */}
      <div className="flex-1 overflow-y-auto px-6 py-6 space-y-6">
        <div className="mx-auto max-w-6xl space-y-6">
          {/* Two Clean Side-by-Side Endpoint Cards */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <EndpointCompareCard
              side="A"
              monitor={monitorA}
              otherMonitor={monitorB}
              options={monitorOptions}
              onChangeMonitor={(k) => setPair(k, monitorB.key)}
              onInspect={(k) => {
                setSelectedMonitorKey(k);
                navigate('/monitors');
              }}
              onRunCheck={runCheckNow}
            />

            <EndpointCompareCard
              side="B"
              monitor={monitorB}
              otherMonitor={monitorA}
              options={monitorOptions}
              onChangeMonitor={(k) => setPair(monitorA.key, k)}
              onInspect={(k) => {
                setSelectedMonitorKey(k);
                navigate('/monitors');
              }}
              onRunCheck={runCheckNow}
            />
          </div>

          {/* Interactive 24-Hour Overlaid Chart */}
          {chart !== null ? (
            <div className="rounded-[10px] border border-white/[0.08] bg-[#0F1012] p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#EDEDEF]">
                    24-Hour Overlaid Latency Curve
                  </h2>
                  <p className="mt-0.5 font-mono-tabular text-[12px] text-[#8A8F98]">
                    {hoveredHourIdx !== null &&
                    activeHoverCoordA !== null &&
                    activeHoverCoordB !== null ? (
                      <span>
                        {hoveredBucketStart > 0
                          ? `${formatUtcDateShort(hoveredBucketStart)} · `
                          : ''}
                        Hour {hoveredHourIdx + 1}/{chart.count}:{' '}
                        <span className="text-[#EDEDEF]">
                          A {formatLatencyMs(activeHoverCoordA.val)}
                        </span>{' '}
                        vs{' '}
                        <span className="text-[#A5B4FC]">
                          B {formatLatencyMs(activeHoverCoordB.val)}
                        </span>{' '}
                        · Δ{' '}
                        {Math.abs(
                          activeHoverCoordA.val - activeHoverCoordB.val,
                        ).toFixed(1)}
                        ms
                      </span>
                    ) : (
                      <span>
                        24h avg: A {formatLatencyMs(chart.avgA)} vs B{' '}
                        {formatLatencyMs(chart.avgB)} · Hover chart for exact
                        hourly delta
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-4 text-[12px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#EDEDEF]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#EDEDEF]" />A
                    · {monitorA.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#A5B4FC]">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#818CF8]" />B
                    · {monitorB.name}
                  </span>
                </div>
              </div>

              <div className="relative rounded-[6px] border border-white/[0.06] bg-[#08090A] px-3 pt-3 pb-2">
                <div className="relative h-36 w-full">
                  <svg
                    role="img"
                    aria-label="24-hour overlaid latency comparison chart"
                    viewBox={`0 0 ${chart.width} ${chart.height}`}
                    preserveAspectRatio="none"
                    className="h-full w-full overflow-visible"
                  >
                    <title>24-hour overlaid latency comparison chart</title>
                    <defs>
                      <linearGradient id="cmpGradA" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor="#EDEDEF"
                          stopOpacity="0.14"
                        />
                        <stop
                          offset="100%"
                          stopColor="#EDEDEF"
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                      <linearGradient id="cmpGradB" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor="#818CF8"
                          stopOpacity="0.16"
                        />
                        <stop
                          offset="100%"
                          stopColor="#818CF8"
                          stopOpacity="0.0"
                        />
                      </linearGradient>
                    </defs>

                    {/* Horizontal Reference Gridlines */}
                    <line
                      x1="0"
                      y1={chart.padY}
                      x2={chart.width}
                      y2={chart.padY}
                      stroke="rgba(255,255,255,0.05)"
                      strokeDasharray="3 3"
                    />
                    <line
                      x1="0"
                      y1={chart.height / 2}
                      x2={chart.width}
                      y2={chart.height / 2}
                      stroke="rgba(255,255,255,0.05)"
                      strokeDasharray="3 3"
                    />
                    <line
                      x1="0"
                      y1={chart.height - chart.padY}
                      x2={chart.width}
                      y2={chart.height - chart.padY}
                      stroke="rgba(255,255,255,0.08)"
                    />

                    {/* Area & Curve A */}
                    <path d={chart.areaA} fill="url(#cmpGradA)" />
                    <path
                      d={chart.lineA}
                      fill="none"
                      stroke="#EDEDEF"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Area & Curve B */}
                    <path d={chart.areaB} fill="url(#cmpGradB)" />
                    <path
                      d={chart.lineB}
                      fill="none"
                      stroke="#818CF8"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />

                    {/* Hover Crosshair */}
                    {activeHoverCoordA !== null &&
                    activeHoverCoordB !== null ? (
                      <>
                        <line
                          x1={activeHoverCoordA.x}
                          y1={chart.padY}
                          x2={activeHoverCoordA.x}
                          y2={chart.height - chart.padY}
                          stroke="rgba(255,255,255,0.22)"
                          strokeWidth="1"
                          strokeDasharray="2 2"
                        />
                        <circle
                          cx={activeHoverCoordA.x}
                          cy={activeHoverCoordA.y}
                          r="4"
                          fill="#EDEDEF"
                          stroke="#08090A"
                          strokeWidth="1.5"
                        />
                        <circle
                          cx={activeHoverCoordB.x}
                          cy={activeHoverCoordB.y}
                          r="4"
                          fill="#818CF8"
                          stroke="#08090A"
                          strokeWidth="1.5"
                        />
                      </>
                    ) : null}
                  </svg>

                  {/* Continuous 1:1 pointer scrubbing + keyboard column targets */}
                  <div
                    className="absolute inset-0 grid"
                    style={{
                      gridTemplateColumns: `repeat(${chart.count}, minmax(0, 1fr))`,
                    }}
                    onPointerMove={(event) => {
                      if (
                        event.pointerType === 'touch' &&
                        event.buttons === 0
                      ) {
                        return;
                      }
                      const rect = event.currentTarget.getBoundingClientRect();
                      if (rect.width <= 0 || chart.count === 0) {
                        return;
                      }
                      const ratio = Math.min(
                        1,
                        Math.max(0, (event.clientX - rect.left) / rect.width),
                      );
                      const idx = Math.min(
                        chart.count - 1,
                        Math.round(ratio * (chart.count - 1)),
                      );
                      setHoveredHourIdx(idx);
                    }}
                    onPointerLeave={() => setHoveredHourIdx(null)}
                  >
                    {chart.ptsA.map((pt, idx) => (
                      <button
                        key={pt.colId}
                        type="button"
                        onFocus={() => setHoveredHourIdx(idx)}
                        onBlur={() => setHoveredHourIdx(null)}
                        aria-label={`Compare hour ${idx + 1}`}
                        className="h-full w-full bg-transparent focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/30"
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-1 flex items-center justify-between font-mono-tabular text-[11px] text-[#7A8089]">
                  <span>24h ago</span>
                  <span>Shared Y Peak: {Math.round(chart.maxLatency)}ms</span>
                  <span>Now</span>
                </div>
              </div>
            </div>
          ) : null}

          {/* Clean Side-by-Side Metric Breakdown Matrix */}
          <div className="overflow-hidden rounded-[10px] border border-white/[0.08] bg-[#0F1012]">
            <div className="border-b border-white/[0.06] px-5 py-3">
              <h2 className="text-[13.5px] font-semibold text-[#EDEDEF]">
                Metric &amp; Configuration Diff Matrix
              </h2>
            </div>

            <div className="divide-y divide-white/[0.05] text-[12.5px]">
              <div className="grid grid-cols-12 gap-x-2 bg-[#08090A]/60 px-5 py-2.5 text-[11.5px] font-medium text-[#8A8F98]">
                <span className="col-span-4">Metric</span>
                <span className="col-span-3 truncate text-[#EDEDEF]">
                  A · {monitorA.name}
                </span>
                <span className="col-span-2 text-center">Delta</span>
                <span className="col-span-3 truncate text-right text-[#A5B4FC]">
                  B · {monitorB.name}
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-x-2 px-5 max-sm:text-[11.5px] py-2.5 font-mono-tabular">
                <span className="col-span-4 font-sans text-[#8A8F98]">
                  90d uptime
                </span>
                <span className="col-span-3 min-w-0 text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatUptimePct(uptimeA)}
                </span>
                <span className="col-span-2 text-center text-[11.5px] text-[#62666D]">
                  {uptimeA !== null && uptimeB !== null
                    ? `${(uptimeA - uptimeB).toFixed(2)}%`
                    : '-'}
                </span>
                <span className="col-span-3 min-w-0 text-right text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatUptimePct(uptimeB)}
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-x-2 px-5 max-sm:text-[11.5px] py-2.5 font-mono-tabular">
                <span className="col-span-4 font-sans text-[#8A8F98]">
                  30d Error Budget Remaining (99.9%)
                </span>
                <span
                  className={`col-span-3 ${budgetA.exhausted ? 'text-rose-400' : 'text-[#EDEDEF]'}`}
                >
                  {budgetA.remainingFormatted} (
                  {budgetA.remainingPct.toFixed(0)}%)
                </span>
                <span className="col-span-2 text-center text-[11.5px] text-[#62666D]">
                  {(budgetA.remainingPct - budgetB.remainingPct).toFixed(0)}%
                </span>
                <span
                  className={`col-span-3 text-right ${budgetB.exhausted ? 'text-rose-400' : 'text-[#EDEDEF]'}`}
                >
                  {budgetB.remainingFormatted} (
                  {budgetB.remainingPct.toFixed(0)}%)
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-x-2 px-5 max-sm:text-[11.5px] py-2.5 font-mono-tabular">
                <span className="col-span-4 font-sans text-[#8A8F98]">
                  p50 (Median Latency)
                </span>
                <span className="col-span-3 min-w-0 text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatLatencyMs(quantA.p50)}
                </span>
                <span className="col-span-2 text-center text-[11.5px] text-[#62666D]">
                  {quantA.p50 - quantB.p50 > 0
                    ? `+${Math.round(quantA.p50 - quantB.p50)}ms`
                    : `${Math.round(quantA.p50 - quantB.p50)}ms`}
                </span>
                <span className="col-span-3 min-w-0 text-right text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatLatencyMs(quantB.p50)}
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-x-2 px-5 max-sm:text-[11.5px] py-2.5 font-mono-tabular">
                <span className="col-span-4 font-sans text-[#8A8F98]">
                  p95 / p99 Tail Latency
                </span>
                <span className="col-span-3 min-w-0 text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatLatencyMs(quantA.p95)} / {formatLatencyMs(quantA.p99)}
                </span>
                <span className="col-span-2 text-center text-[11.5px] text-[#62666D]">
                  {Math.round(quantA.p99 - quantB.p99)}ms tail
                </span>
                <span className="col-span-3 min-w-0 text-right text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {formatLatencyMs(quantB.p95)} / {formatLatencyMs(quantB.p99)}
                </span>
              </div>

              <div className="grid grid-cols-12 items-center gap-x-2 px-5 max-sm:text-[11.5px] py-2.5 font-mono-tabular">
                <span className="col-span-4 font-sans text-[#8A8F98]">
                  Anti-Flapping Thresholds
                </span>
                <span className="col-span-3 min-w-0 text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {monitorA.failureThreshold} fail /{' '}
                  {monitorA.recoveryThreshold} ok
                </span>
                <span className="col-span-2 text-center text-[11.5px] text-[#62666D]">
                  {monitorA.intervalSeconds}s vs {monitorB.intervalSeconds}s
                </span>
                <span className="col-span-3 min-w-0 text-right text-[#EDEDEF] [overflow-wrap:anywhere]">
                  {monitorB.failureThreshold} fail /{' '}
                  {monitorB.recoveryThreshold} ok
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
