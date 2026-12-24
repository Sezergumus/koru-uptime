// Renders the right-side monitor inspector drawer with 24h latency sparkline and segmented views.
import {
  ChevronDown,
  ChevronUp,
  Edit3,
  FolderGit2,
  Globe,
  Pause,
  Play,
  RotateCcw,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import { ErrorBudgetBar } from './error-budget-bar.tsx';
import {
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatMonitorTarget,
  formatRelativeTime,
  formatUptimePct,
  formatUtcTimestamp,
  toHeartbeatCurlSnippet,
  toKoruCheckCommand,
  toKoruYamlSnippet,
} from './formatters.ts';
import { LatencyPercentileBar } from './latency-percentile-bar.tsx';
import { LatencySparkline } from './latency-sparkline.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import {
  SegmentedControl,
  type SegmentedOption,
} from './segmented-control.tsx';
import { resolveVisualState, StatusBadge, StatusDot } from './status-dot.tsx';
import { TerminalProbeConsole } from './terminal-probe-console.tsx';
import type { ClientMonitor } from './types.ts';
import { DetailedUptimeBar } from './uptime-bar.tsx';

export type InspectorSection = 'overview' | 'terminal' | 'config';

const INSPECTOR_TABS: readonly SegmentedOption<InspectorSection>[] = [
  { value: 'overview', label: 'Overview' },
  {
    value: 'terminal',
    label: (
      <>
        <Terminal className="h-3.5 w-3.5" />
        <span>CLI</span>
      </>
    ),
  },
  { value: 'config', label: 'Config' },
];

export function MonitorInspector(props: {
  readonly monitor: ClientMonitor;
  readonly activeSection?: InspectorSection;
  readonly onSectionChange?: (section: InspectorSection) => void;
  readonly onClose: () => void;
}) {
  const {
    nowEpoch,
    monitors,
    selectedProjectFilter,
    setSelectedMonitorKey,
    runCheckNow,
    togglePauseMonitor,
    togglePublishMonitor,
    openEditMonitorForm,
    archiveMonitor,
  } = useMonitorStore();

  const [localSection, setLocalSection] =
    useState<InspectorSection>('overview');
  const section = props.activeSection ?? localSection;
  const setSection = props.onSectionChange ?? setLocalSection;
  const [confirmingArchiveKey, setConfirmingArchiveKey] = useState<
    string | null
  >(null);

  const { monitor } = props;
  const confirmingArchive = confirmingArchiveKey === monitor.key;

  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const ninetyDayUptime = computeTimeWeightedUptimePct(monitor.dailyRollups);
  const yamlSnippet = toKoruYamlSnippet(monitor);
  const cliCommand = toKoruCheckCommand(monitor);
  const heartbeatSnippets = toHeartbeatCurlSnippet(monitor);

  const activeMonitors = monitors.filter(
    (m) =>
      m.mode !== 'ARCHIVED' &&
      (selectedProjectFilter === null || m.project === selectedProjectFilter),
  );
  const currentIdx = activeMonitors.findIndex((m) => m.key === monitor.key);
  const prevMonitor =
    currentIdx > 0 ? (activeMonitors[currentIdx - 1] ?? null) : null;
  const nextMonitor =
    currentIdx >= 0 && currentIdx < activeMonitors.length - 1
      ? (activeMonitors[currentIdx + 1] ?? null)
      : null;

  return (
    <aside
      aria-label="Monitor inspector"
      className="surface-drawer-right flex h-full w-[420px] max-w-full shrink-0 flex-col border-l border-white/[0.08] max-[1023px]:absolute max-[1023px]:inset-y-0 max-[1023px]:right-0 max-[1023px]:z-40 bg-[#0F1012] text-[#EDEDEF]"
    >
      {/* Header */}
      <div className="border-b border-white/[0.06] px-5 pt-3.5 pb-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <StatusBadge state={visualState} />
            <span className="inline-flex items-center gap-1 rounded-[4px] border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 text-[11.5px] text-[#8A8F98]">
              <FolderGit2 className="h-3 w-3 text-[#7A8089]" />
              <span>{monitor.project}</span>
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!prevMonitor}
              onClick={() => {
                if (prevMonitor) {
                  setSelectedMonitorKey(prevMonitor.key);
                }
              }}
              title="Previous monitor (K / ↑)"
              aria-label="Previous monitor"
              className="pressable inline-flex h-7 w-7 items-center justify-center rounded-[5px] border border-white/[0.06] bg-white/[0.02] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] disabled:opacity-35 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={!nextMonitor}
              onClick={() => {
                if (nextMonitor) {
                  setSelectedMonitorKey(nextMonitor.key);
                }
              }}
              title="Next monitor (J / ↓)"
              aria-label="Next monitor"
              className="pressable inline-flex h-7 w-7 items-center justify-center rounded-[5px] border border-white/[0.06] bg-white/[0.02] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] disabled:opacity-35 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={props.onClose}
              title="Close inspector (Esc)"
              aria-label="Close inspector"
              className="pressable ml-1 inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div>
          <h2 className="heading-display text-[17px] font-semibold text-[#EDEDEF]">
            {monitor.name}
          </h2>
          <p className="mt-1 truncate font-mono-tabular text-[12.5px] text-[#8A8F98]">
            {monitor.config.type} · {formatMonitorTarget(monitor.config)}
          </p>
        </div>

        {/* Clean Action Bar */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => runCheckNow(monitor.key)}
            className="btn-tactile inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.1] bg-[#141518] px-3 text-[12.5px] font-medium text-[#EDEDEF] hover:border-white/[0.18] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run check</span>
          </button>

          <button
            type="button"
            onClick={() => togglePauseMonitor(monitor.key)}
            className="pressable inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] bg-white/[0.02] px-3 text-[12.5px] font-medium text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            {monitor.mode === 'PAUSED' ? (
              <RotateCcw className="h-3.5 w-3.5" />
            ) : (
              <Pause className="h-3.5 w-3.5" />
            )}
            <span>{monitor.mode === 'PAUSED' ? 'Resume' : 'Pause'}</span>
          </button>

          {monitor.source === 'ui' ? (
            <button
              type="button"
              onClick={() => openEditMonitorForm(monitor.key)}
              className="pressable inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] bg-white/[0.02] px-3 text-[12.5px] font-medium text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
          ) : (
            <span className="ml-auto font-mono-tabular text-[11.5px] text-[#7A8089]">
              koru.yml
            </span>
          )}
        </div>

        {/* 3-Way Segmented Control */}
        <SegmentedControl<InspectorSection>
          ariaLabel="Inspector section"
          size="md"
          fullWidth
          value={section}
          options={INSPECTOR_TABS}
          onChange={setSection}
        />
      </div>

      {/* Scrollable Body */}
      <div className="scroll-edge-bottom flex-1 overflow-y-auto p-5 space-y-6">
        {section === 'overview' ? (
          <>
            {/* Issue box: only shown when unhealthy */}
            {(visualState === 'DOWN' || visualState === 'DEGRADED') &&
            monitor.lastDiagnostic !== null ? (
              <div className="space-y-1 rounded-[6px] border border-white/[0.08] bg-[#08090A] p-3">
                <p className="text-[13px] font-medium text-[#EDEDEF]">
                  {monitor.lastDiagnostic}
                </p>
                <div className="flex items-center justify-between gap-3 font-mono-tabular text-[12px] text-[#8A8F98]">
                  <span
                    className={
                      visualState === 'DOWN'
                        ? 'text-[#EF4444]'
                        : 'text-[#F59E0B]'
                    }
                  >
                    {monitor.lastErrorCode ?? visualState}
                  </span>
                  {monitor.lastTransitionAt !== null ? (
                    <span
                      title={`Since ${formatUtcTimestamp(monitor.lastTransitionAt)}`}
                    >
                      for{' '}
                      {formatDurationSeconds(
                        nowEpoch - monitor.lastTransitionAt,
                      )}
                    </span>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* 3 Clean Summary Metrics */}
            <div className="grid grid-cols-3 gap-4">
              <div>
                <div className="text-[12px] text-[#8A8F98]">90d uptime</div>
                <div className="mt-1 font-mono-tabular text-[16px] font-medium text-[#EDEDEF]">
                  {formatUptimePct(ninetyDayUptime)}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[#8A8F98]">p95 latency</div>
                <div className="mt-1 font-mono-tabular text-[16px] font-medium text-[#EDEDEF]">
                  {formatLatencyMs(monitor.hourlyP95Ms)}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[#8A8F98]">Checked</div>
                <div
                  title={formatUtcTimestamp(monitor.lastCheckedAt)}
                  className="mt-1 font-mono-tabular text-[16px] font-medium text-[#EDEDEF]"
                >
                  {formatRelativeTime(monitor.lastCheckedAt, nowEpoch)}
                </div>
              </div>
            </div>

            {/* 90-day Uptime Bar */}
            <DetailedUptimeBar buckets={monitor.dailyRollups} />

            {/* 24-hour SVG Latency Sparkline */}
            <LatencySparkline buckets={monitor.hourlyRollups} />

            {/* Latency Percentile Distribution (p50 / p90 / p95 / p99) */}
            {monitor.recentChecks.length > 0 ? (
              <LatencyPercentileBar samples={monitor.recentChecks} flat />
            ) : null}

            {/* SLO Error Budget Burn Bar */}
            <ErrorBudgetBar monitor={monitor} />

            {/* Recent Checks */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[13px]">
                <span className="font-medium text-[#EDEDEF]">
                  Recent checks
                </span>
                <span className="text-[12px] text-[#62666D]">
                  Every {monitor.intervalSeconds}s
                </span>
              </div>

              {monitor.recentChecks.length === 0 ? (
                <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4 text-center text-[13px] text-[#62666D]">
                  No checks recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#08090A]">
                  {monitor.recentChecks.slice(0, 6).map((sample) => (
                    <div
                      key={sample.id}
                      className="flex items-center justify-between px-3.5 py-2.5 text-[13px]"
                    >
                      <div className="flex items-center gap-2.5">
                        <StatusDot state={sample.status} />
                        <span
                          title={formatUtcTimestamp(sample.checkedAt)}
                          className="w-[70px] font-mono-tabular text-[#8A8F98]"
                        >
                          {formatRelativeTime(sample.checkedAt, nowEpoch)}
                        </span>
                        <span className="font-mono-tabular text-[#EDEDEF]">
                          {sample.errorCode !== undefined
                            ? sample.errorCode
                            : sample.statusCode !== undefined
                              ? `${sample.statusCode} OK`
                              : sample.daysRemaining !== undefined
                                ? `${sample.daysRemaining}d remaining`
                                : 'OK'}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[#8A8F98]">
                        {formatLatencyMs(sample.latencyMs)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : section === 'terminal' ? (
          <div className="space-y-4">
            <TerminalProbeConsole key={monitor.key} monitor={monitor} />
            <p className="text-[12px] leading-relaxed text-[#8A8F98]">
              This probe console simulates execution of the Koru CLI engine
              against this target. Probe outputs include low-level DNS
              resolution, TCP handshake, TLS ALPN negotiation, and HTTP response
              TTFB timings.
            </p>
          </div>
        ) : (
          <>
            {/* Metadata summary */}
            <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 space-y-2 text-[12.5px]">
              <div className="flex items-center justify-between">
                <span className="text-[#8A8F98]">Project</span>
                <span className="font-medium text-[#EDEDEF]">
                  {monitor.project}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8A8F98]">Layer</span>
                <span className="text-[#EDEDEF]">{monitor.group}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8A8F98]">Monitor key</span>
                <span className="font-mono-tabular text-[#EDEDEF]">
                  {monitor.key}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#8A8F98]">Public /status page</span>
                <button
                  type="button"
                  onClick={() => togglePublishMonitor(monitor.key)}
                  className="inline-flex items-center gap-1.5 rounded-[4px] border border-white/[0.08] bg-[#141518] px-2 py-0.5 text-[11.5px] font-medium text-[#EDEDEF] hover:border-white/[0.16]"
                >
                  <Globe className="h-3 w-3 text-[#8A8F98]" />
                  <span>
                    {monitor.publishedOnStatusPage ? 'Published' : 'Hidden'}
                  </span>
                </button>
              </div>
            </div>

            {/* Configuration YAML */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-[#EDEDEF]">
                  Declarative config (koru.yml)
                </span>
                <CopyButton value={yamlSnippet} label="Copy YAML" />
              </div>
              <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[#8A8F98]">
                {yamlSnippet}
              </pre>
            </div>

            {/* Ad-hoc CLI command */}
            {cliCommand !== null ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#EDEDEF]">
                    <Terminal className="h-3.5 w-3.5 text-[#8A8F98]" />
                    <span>Ad-hoc CLI probe</span>
                  </span>
                  <CopyButton value={cliCommand} label="Copy CLI" />
                </div>
                <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[12px] text-[#8A8F98]">
                  {cliCommand}
                </pre>
              </div>
            ) : null}

            {/* Heartbeat curl snippet if applicable */}
            {heartbeatSnippets !== null ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#EDEDEF]">
                    Heartbeat ingestion curl
                  </span>
                  <CopyButton
                    value={heartbeatSnippets.pingCommand}
                    label="Copy curl"
                  />
                </div>
                <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11.5px] leading-relaxed text-[#8A8F98]">
                  {`${heartbeatSnippets.pingCommand}\n# On failure:\n${heartbeatSnippets.failCommand}`}
                </pre>
              </div>
            ) : null}

            {/* Archive (UI-owned only) */}
            {monitor.source === 'ui' ? (
              <div className="border-t border-white/[0.06] pt-4">
                {!confirmingArchive ? (
                  <button
                    type="button"
                    onClick={() => setConfirmingArchiveKey(monitor.key)}
                    className="pressable inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] px-3 text-[13px] text-[#8A8F98] hover:border-[#EF4444]/40 hover:text-[#EF4444] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Archive monitor</span>
                  </button>
                ) : (
                  <div className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-[#08090A] p-3">
                    <span className="text-[13px] text-[#8A8F98]">
                      Archive this monitor?
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmingArchiveKey(null)}
                        className="pressable h-7 rounded-[4px] px-2.5 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => archiveMonitor(monitor.key)}
                        className="pressable h-7 rounded-[4px] bg-[#EF4444] px-3 text-[12.5px] font-medium text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </>
        )}
      </div>
    </aside>
  );
}
