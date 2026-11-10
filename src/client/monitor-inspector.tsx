// Renders the 420px right-side monitor inspector drawer with metrics, checks, incidents, and YAML/CLI snippets.
import {
  AlertCircle,
  Edit3,
  Globe,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import {
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatMonitorAssertion,
  formatMonitorTarget,
  formatRelativeTime,
  formatUptimePct,
  formatUtcTimestamp,
  toHeartbeatCurlSnippet,
  toKoruCheckCommand,
  toKoruYamlSnippet,
} from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { resolveVisualState, StatusBadge, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { DetailedUptimeBar } from './uptime-bar.tsx';

type InspectorTab = 'overview' | 'incidents' | 'yaml';

export function MonitorInspector(props: {
  readonly monitor: ClientMonitor;
  readonly onClose: () => void;
}) {
  const {
    incidents,
    nowEpoch,
    runCheckNow,
    togglePauseMonitor,
    toggleMaintenanceMonitor,
    togglePublishMonitor,
    simulateOutageTransition,
    openEditMonitorForm,
    archiveMonitor,
  } = useMonitorStore();

  const [activeTab, setActiveTab] = useState<InspectorTab>('overview');
  const [confirmingArchive, setConfirmingArchive] = useState<boolean>(false);

  const { monitor } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const monitorIncidents = incidents.filter(
    (inc) => inc.monitorKey === monitor.key,
  );
  const twentyFourHourUptime = computeTimeWeightedUptimePct(
    monitor.hourlyRollups,
  );
  const ninetyDayUptime = computeTimeWeightedUptimePct(monitor.dailyRollups);
  const yamlSnippet = toKoruYamlSnippet(monitor);
  const cliCheckCommand = toKoruCheckCommand(monitor);
  const heartbeatCurl = toHeartbeatCurlSnippet(monitor);

  const maxHourlyP95 = Math.max(
    10,
    ...monitor.hourlyRollups.map((h) => h.p95 ?? 0),
  );

  return (
    <aside
      aria-label="Monitor inspector"
      className="flex h-full w-[420px] shrink-0 flex-col border-l border-white/[0.06] bg-[#0F1012] text-[#EDEDEF]"
    >
      {/* Inspector Header */}
      <div className="border-b border-white/[0.06] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <StatusBadge state={visualState} />
            <span className="inline-flex items-center gap-1 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
              {monitor.source === 'yaml' ? (
                <>
                  <Lock className="h-2.5 w-2.5 text-[#62666D]" />
                  <span>koru.yml</span>
                </>
              ) : (
                <span>ui-owned</span>
              )}
            </span>
            <CopyButton
              value={monitor.key}
              label={monitor.key}
              title="Copy monitor key"
            />
          </div>
          <button
            type="button"
            onClick={props.onClose}
            title="Close inspector (Esc)"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
            {monitor.name}
          </h2>
          <p className="mt-0.5 truncate font-mono-tabular text-[12px] text-[#8A8F98]">
            {monitor.config.type} · {formatMonitorTarget(monitor.config)}
          </p>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => runCheckNow(monitor.key)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.1] bg-[#141518] px-2.5 text-[11.5px] font-medium text-[#EDEDEF] transition-colors hover:border-white/[0.18] hover:bg-white/[0.08]"
          >
            <Play className="h-3 w-3 text-[#10B981]" />
            <span>Run check</span>
            <kbd className="rounded bg-white/[0.06] px-1 font-mono-tabular text-[10px] text-[#8A8F98]">
              R
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => togglePauseMonitor(monitor.key)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-2.5 text-[11.5px] font-medium text-[#8A8F98] transition-colors hover:border-white/[0.12] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            {monitor.mode === 'PAUSED' ? (
              <RotateCcw className="h-3 w-3" />
            ) : (
              <Pause className="h-3 w-3" />
            )}
            <span>{monitor.mode === 'PAUSED' ? 'Resume' : 'Pause'}</span>
            <kbd className="rounded bg-white/[0.05] px-1 font-mono-tabular text-[10px] text-[#62666D]">
              P
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => toggleMaintenanceMonitor(monitor.key)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-2 text-[11.5px] font-medium text-[#8A8F98] transition-colors hover:border-white/[0.12] hover:bg-[#141518] hover:text-[#EDEDEF]"
            title="Toggle maintenance window"
          >
            <Wrench className="h-3 w-3" />
            <span>
              {monitor.mode === 'MAINTENANCE' ? 'End maint' : 'Maint'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => openEditMonitorForm(monitor.key)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-2 text-[11.5px] font-medium text-[#8A8F98] transition-colors hover:border-white/[0.12] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            <Edit3 className="h-3 w-3" />
            <span>Edit</span>
            <kbd className="rounded bg-white/[0.05] px-1 font-mono-tabular text-[10px] text-[#62666D]">
              E
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => simulateOutageTransition(monitor.key)}
            title="Simulate anti-flapping transition (DOWN or recovery)"
            className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-white/[0.06] bg-white/[0.02] px-2 text-[11px] font-medium text-[#8A8F98] transition-colors hover:border-white/[0.12] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            <Zap className="h-3 w-3" />
            <span>
              {monitor.health === 'DOWN' ? 'Sim recovery' : 'Sim outage'}
            </span>
          </button>
        </div>

        {/* YAML Ownership Lock Callout */}
        {monitor.source === 'yaml' ? (
          <div className="flex items-start gap-2 rounded-[4px] border border-white/[0.06] bg-[#08090A] px-2.5 py-2 text-[11px] text-[#8A8F98]">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#62666D]" />
            <span>
              Owned by{' '}
              <code className="font-mono-tabular text-[#EDEDEF]">koru.yml</code>
              . Immediate probes are enabled; edit the YAML file to change
              schedule, assertions, or operating mode.
            </span>
          </div>
        ) : null}

        {/* Actionable Diagnostic Callout */}
        {monitor.lastDiagnostic !== null ? (
          <div
            className={`rounded-[4px] border p-2.5 text-[11.5px] ${
              visualState === 'DOWN'
                ? 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444]'
                : visualState === 'DEGRADED'
                  ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]'
                  : visualState === 'MAINTENANCE'
                    ? 'border-[#6366F1]/30 bg-[#6366F1]/10 text-[#6366F1]'
                    : 'border-white/[0.08] bg-[#08090A] text-[#8A8F98]'
            }`}
          >
            <div className="flex items-center justify-between font-mono-tabular text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5" />
                <span>{monitor.lastErrorCode ?? visualState}</span>
              </span>
              {visualState === 'DOWN' ? (
                <span>
                  streak {monitor.failureStreak}/{monitor.failureThreshold}{' '}
                  confirmed
                </span>
              ) : visualState === 'UNKNOWN' ? (
                <span>
                  recovery {monitor.recoveryStreak}/{monitor.recoveryThreshold}
                </span>
              ) : null}
            </div>
            <p className="mt-1 font-mono-tabular text-[11.5px] leading-relaxed">
              {monitor.lastDiagnostic}
            </p>
          </div>
        ) : null}
      </div>

      {/* Tabular Key Metrics Grid */}
      <div className="grid grid-cols-3 border-b border-white/[0.06] bg-[#08090A]/50">
        <div className="border-r border-b border-white/[0.06] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">24h Uptime</div>
          <div className="mt-0.5 font-mono-tabular text-[13px] font-medium text-[#EDEDEF]">
            {formatUptimePct(twentyFourHourUptime)}
          </div>
        </div>
        <div className="border-r border-b border-white/[0.06] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">90d Uptime</div>
          <div className="mt-0.5 font-mono-tabular text-[13px] font-medium text-[#EDEDEF]">
            {formatUptimePct(ninetyDayUptime)}
          </div>
        </div>
        <div className="border-b border-white/[0.06] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Last check</div>
          <div
            title={formatUtcTimestamp(monitor.lastCheckedAt)}
            className="mt-0.5 font-mono-tabular text-[13px] font-medium text-[#EDEDEF]"
          >
            {formatRelativeTime(monitor.lastCheckedAt, nowEpoch)}
          </div>
        </div>
        <div className="border-r border-white/[0.06] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Hourly p95 (exact)</div>
          <div className="mt-0.5 font-mono-tabular text-[13px] font-medium text-[#EDEDEF]">
            {formatLatencyMs(monitor.hourlyP95Ms)}
          </div>
        </div>
        <div className="border-r border-white/[0.06] p-2.5">
          <div className="text-[10.5px] text-[#62666D]">30d p95 (~merged)</div>
          <div className="mt-0.5 font-mono-tabular text-[13px] font-medium text-[#EDEDEF]">
            {monitor.thirtyDayP95Ms !== null
              ? `~${formatLatencyMs(monitor.thirtyDayP95Ms)}`
              : '—'}
          </div>
        </div>
        <div className="p-2.5">
          <div className="text-[10.5px] text-[#62666D]">Cadence / Streak</div>
          <div className="mt-0.5 font-mono-tabular text-[12px] font-medium text-[#EDEDEF]">
            {monitor.intervalSeconds}s · {monitor.failureThreshold}F/
            {monitor.recoveryThreshold}R
          </div>
        </div>
      </div>

      {/* Inspector Navigation Tabs */}
      <div className="flex h-9 shrink-0 items-center border-b border-white/[0.06] px-4 gap-4 text-[12px]">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`h-full border-b-2 font-medium transition-colors ${
            activeTab === 'overview'
              ? 'border-[#EDEDEF] text-[#EDEDEF]'
              : 'border-transparent text-[#8A8F98] hover:text-[#EDEDEF]'
          }`}
        >
          Overview &amp; Checks
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('incidents')}
          className={`inline-flex h-full items-center gap-1.5 border-b-2 font-medium transition-colors ${
            activeTab === 'incidents'
              ? 'border-[#EDEDEF] text-[#EDEDEF]'
              : 'border-transparent text-[#8A8F98] hover:text-[#EDEDEF]'
          }`}
        >
          <span>Incidents</span>
          <span className="rounded bg-white/[0.06] px-1.5 py-0.2 font-mono-tabular text-[10.5px] text-[#8A8F98]">
            {monitorIncidents.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('yaml')}
          className={`h-full border-b-2 font-medium transition-colors ${
            activeTab === 'yaml'
              ? 'border-[#EDEDEF] text-[#EDEDEF]'
              : 'border-transparent text-[#8A8F98] hover:text-[#EDEDEF]'
          }`}
        >
          YAML &amp; CLI
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {activeTab === 'overview' ? (
          <>
            {/* 90-day Coverage Bar */}
            <DetailedUptimeBar buckets={monitor.dailyRollups} />

            {/* Assertion Contract */}
            <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-[#8A8F98]">
                <span>Configured assertion</span>
                {monitor.daysRemaining !== undefined ? (
                  <span
                    className={`font-mono-tabular ${
                      monitor.daysRemaining <= 14
                        ? 'text-[#F59E0B]'
                        : 'text-[#10B981]'
                    }`}
                  >
                    TLS expires in {monitor.daysRemaining}d
                  </span>
                ) : null}
              </div>
              <div className="font-mono-tabular text-[11.5px] text-[#EDEDEF]">
                {formatMonitorAssertion(monitor.config)}
              </div>
            </div>

            {/* 24-hour Exact Hourly p95 Sparkline */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#8A8F98]">
                  24h hourly exact p95 latency (nearest-rank)
                </span>
                <span className="font-mono-tabular text-[#EDEDEF]">
                  {formatLatencyMs(monitor.hourlyP95Ms)}
                </span>
              </div>
              <div className="flex h-14 items-end gap-[2px] rounded-[6px] border border-white/[0.06] bg-[#08090A] p-2">
                {monitor.hourlyRollups.map((hour) => {
                  const ratio =
                    hour.p95 !== null
                      ? Math.max(0.12, Math.min(1, hour.p95 / maxHourlyP95))
                      : 0.08;
                  const barColor =
                    hour.seconds.DOWN > 0
                      ? 'bg-[#EF4444]'
                      : hour.seconds.DEGRADED > 0
                        ? 'bg-[#F59E0B]'
                        : hour.p95 === null
                          ? 'bg-white/[0.08]'
                          : 'bg-[#10B981]/80';
                  return (
                    <div
                      key={hour.bucketStart}
                      title={`${formatUtcTimestamp(hour.bucketStart)} · exact p95: ${formatLatencyMs(hour.p95)}`}
                      style={{ height: `${Math.round(ratio * 100)}%` }}
                      className={`flex-1 rounded-[1px] ${barColor}`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Timing Breakdown (if available) */}
            {monitor.timingBreakdown !== undefined ? (
              <div className="space-y-1.5">
                <div className="text-[11px] text-[#8A8F98]">
                  Latest probe phase timings
                </div>
                <div className="grid grid-cols-5 gap-1.5 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-2.5 font-mono-tabular text-[11px]">
                  <div>
                    <div className="text-[10px] text-[#62666D]">DNS</div>
                    <div className="text-[#EDEDEF]">
                      {monitor.timingBreakdown.dnsMs}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666D]">TCP</div>
                    <div className="text-[#EDEDEF]">
                      {monitor.timingBreakdown.tcpMs}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666D]">TLS</div>
                    <div className="text-[#EDEDEF]">
                      {monitor.timingBreakdown.tlsMs}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666D]">TTFB</div>
                    <div className="text-[#EDEDEF]">
                      {monitor.timingBreakdown.ttfbMs}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#62666D]">Transfer</div>
                    <div className="text-[#EDEDEF]">
                      {monitor.timingBreakdown.transferMs}ms
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Recent Raw Check Samples */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-[#8A8F98]">
                <span>Recent raw check observations (24h retention)</span>
                <span className="font-mono-tabular text-[10.5px] text-[#62666D]">
                  {monitor.recentChecks.length} samples
                </span>
              </div>

              {monitor.recentChecks.length === 0 ? (
                <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-4 text-center text-[12px] text-[#62666D]">
                  No check observations recorded yet. Press{' '}
                  <kbd className="rounded bg-white/[0.06] px-1 font-mono-tabular">
                    R
                  </kbd>{' '}
                  to run a check now.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#08090A]">
                  {monitor.recentChecks.slice(0, 12).map((sample) => (
                    <div
                      key={sample.id}
                      className="flex items-center justify-between px-3 py-1.5 text-[11.5px]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <StatusDot state={sample.status} />
                        <span
                          title={formatUtcTimestamp(sample.checkedAt)}
                          className="w-[58px] shrink-0 font-mono-tabular text-[#8A8F98]"
                        >
                          {formatRelativeTime(sample.checkedAt, nowEpoch)}
                        </span>
                        <span className="truncate font-mono-tabular text-[#EDEDEF]">
                          {sample.errorCode !== undefined
                            ? sample.errorCode
                            : sample.statusCode !== undefined
                              ? `HTTP ${sample.statusCode}`
                              : sample.daysRemaining !== undefined
                                ? `TLS ${sample.daysRemaining}d left`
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
        ) : null}

        {activeTab === 'incidents' ? (
          <div className="space-y-3">
            {monitorIncidents.length === 0 ? (
              <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-6 text-center space-y-1">
                <div className="text-[12.5px] font-medium text-[#EDEDEF]">
                  No incidents recorded for {monitor.name}
                </div>
                <p className="text-[11.5px] text-[#62666D]">
                  Incidents open only after {monitor.failureThreshold}{' '}
                  consecutive DOWN checks confirm an outage.
                </p>
              </div>
            ) : (
              monitorIncidents.map((inc) => {
                const isOpen = inc.resolvedAt === null;
                const duration = (inc.resolvedAt ?? nowEpoch) - inc.confirmedAt;
                return (
                  <div
                    key={inc.id}
                    className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-medium">
                        <StatusDot
                          state={isOpen ? 'DOWN' : 'UP'}
                          pulse={isOpen}
                        />
                        <span
                          className={
                            isOpen ? 'text-[#EF4444]' : 'text-[#10B981]'
                          }
                        >
                          {isOpen
                            ? 'OPEN INCIDENT'
                            : `RESOLVED (${inc.resolutionReason ?? 'recovered'})`}
                        </span>
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#8A8F98]">
                        #{inc.id} · {formatDurationSeconds(duration)}
                      </span>
                    </div>

                    <div>
                      <div className="text-[12.5px] font-medium text-[#EDEDEF]">
                        {inc.summary}
                      </div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
                        {inc.errorCode} · {inc.failedAssertion}
                      </div>
                    </div>

                    <div className="border-t border-white/[0.06] pt-2 space-y-1.5">
                      {inc.events.map((ev) => (
                        <div
                          key={ev.id}
                          className="flex items-start justify-between gap-2 text-[11px]"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[#EDEDEF]">
                              {ev.title}:
                            </span>{' '}
                            <span className="text-[#8A8F98]">{ev.detail}</span>
                          </div>
                          <span
                            title={formatUtcTimestamp(ev.timestamp)}
                            className="shrink-0 font-mono-tabular text-[10.5px] text-[#62666D]"
                          >
                            {formatRelativeTime(ev.timestamp, nowEpoch)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : null}

        {activeTab === 'yaml' ? (
          <div className="space-y-4">
            {/* koru.yml snippet */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[#8A8F98]">
                  Equivalent{' '}
                  <code className="font-mono-tabular text-[#EDEDEF]">
                    koru.yml
                  </code>{' '}
                  definition
                </span>
                <CopyButton value={yamlSnippet} label="Copy YAML" />
              </div>
              <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11.5px] leading-relaxed text-[#EDEDEF]">
                {yamlSnippet}
              </pre>
            </div>

            {/* One-shot koru check CLI command */}
            {cliCheckCommand !== null ? (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#8A8F98]">
                    One-shot CLI probe command
                  </span>
                  <CopyButton value={cliCheckCommand} label="Copy command" />
                </div>
                <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11.5px] text-[#EDEDEF]">
                  {cliCheckCommand}
                </pre>
              </div>
            ) : null}

            {/* Heartbeat curl commands */}
            {heartbeatCurl !== null ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#8A8F98]">
                      Heartbeat check-in (POST only)
                    </span>
                    <CopyButton
                      value={heartbeatCurl.pingCommand}
                      label="Copy curl"
                    />
                  </div>
                  <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11px] text-[#EDEDEF]">
                    {heartbeatCurl.pingCommand}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[#8A8F98]">
                      Explicit job failure signal
                    </span>
                    <CopyButton
                      value={heartbeatCurl.failCommand}
                      label="Copy /fail"
                    />
                  </div>
                  <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11px] text-[#EDEDEF]">
                    {heartbeatCurl.failCommand}
                  </pre>
                </div>
              </div>
            ) : null}

            {/* Public status page toggle */}
            <div className="flex items-center justify-between rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#EDEDEF]">
                  <Globe className="h-3.5 w-3.5 text-[#8A8F98]" />
                  <span>Publish on sanitized /status page</span>
                </div>
                <p className="text-[11px] text-[#62666D]">
                  Exposes only monitor name, protocol, and uptime buckets—never
                  targets or errors.
                </p>
              </div>
              <button
                type="button"
                onClick={() => togglePublishMonitor(monitor.key)}
                className={`h-6 rounded-[4px] border px-2.5 font-mono-tabular text-[11px] font-medium transition-colors ${
                  monitor.publishedOnStatusPage
                    ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]'
                    : 'border-white/[0.08] bg-white/[0.03] text-[#8A8F98]'
                }`}
              >
                {monitor.publishedOnStatusPage ? 'PUBLISHED' : 'PRIVATE'}
              </button>
            </div>

            {/* Archive Monitor (UI-owned only) */}
            {monitor.source === 'ui' ? (
              <div className="rounded-[6px] border border-[#EF4444]/20 bg-[#EF4444]/[0.04] p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-medium text-[#EDEDEF]">
                      Archive monitor
                    </div>
                    <div className="text-[11px] text-[#8A8F98]">
                      Stops scheduling and closes open incidents while
                      preserving roll-up history.
                    </div>
                  </div>
                  {!confirmingArchive ? (
                    <button
                      type="button"
                      onClick={() => setConfirmingArchive(true)}
                      className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-2.5 text-[11.5px] font-medium text-[#EF4444] hover:bg-[#EF4444]/20"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Archive</span>
                    </button>
                  ) : null}
                </div>
                {confirmingArchive ? (
                  <div className="flex items-center justify-end gap-2 border-t border-[#EF4444]/20 pt-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingArchive(false)}
                      className="h-6 rounded-[4px] border border-white/[0.08] px-2 text-[11px] text-[#8A8F98] hover:text-[#EDEDEF]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => archiveMonitor(monitor.key)}
                      className="h-6 rounded-[4px] bg-[#EF4444] px-2.5 text-[11px] font-medium text-white hover:opacity-90"
                    >
                      Confirm archive
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
