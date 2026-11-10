// Renders the simplified right-side monitor inspector drawer in a single scannable flow.
import { Edit3, Pause, Play, RotateCcw, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import {
  computeTimeWeightedUptimePct,
  formatLatencyMs,
  formatMonitorTarget,
  formatRelativeTime,
  formatUptimePct,
  formatUtcTimestamp,
  toKoruYamlSnippet,
} from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { resolveVisualState, StatusBadge, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { DetailedUptimeBar } from './uptime-bar.tsx';

export function MonitorInspector(props: {
  readonly monitor: ClientMonitor;
  readonly onClose: () => void;
}) {
  const {
    nowEpoch,
    runCheckNow,
    togglePauseMonitor,
    openEditMonitorForm,
    archiveMonitor,
  } = useMonitorStore();

  const [confirmingArchive, setConfirmingArchive] = useState(false);

  const { monitor } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const ninetyDayUptime = computeTimeWeightedUptimePct(monitor.dailyRollups);
  const yamlSnippet = toKoruYamlSnippet(monitor);

  return (
    <aside
      aria-label="Monitor inspector"
      className="flex h-full w-[440px] shrink-0 flex-col border-l border-white/[0.06] bg-[#0F1012] text-[#EDEDEF]"
    >
      {/* Header */}
      <div className="border-b border-white/[0.06] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <StatusBadge state={visualState} />
          <button
            type="button"
            onClick={props.onClose}
            title="Close inspector (Esc)"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div>
          <h2 className="text-[17px] font-semibold tracking-tight text-[#EDEDEF]">
            {monitor.name}
          </h2>
          <p className="mt-1 truncate font-mono-tabular text-[13px] text-[#8A8F98]">
            {monitor.config.type} · {formatMonitorTarget(monitor.config)}
          </p>
        </div>

        {/* Clean 3-button action bar */}
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => runCheckNow(monitor.key)}
            className="inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.1] bg-[#141518] px-3 text-[13px] font-medium text-[#EDEDEF] transition-colors hover:border-white/[0.18]"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run check</span>
          </button>

          <button
            type="button"
            onClick={() => togglePauseMonitor(monitor.key)}
            className="inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] bg-white/[0.02] px-3 text-[13px] font-medium text-[#8A8F98] transition-colors hover:bg-[#141518] hover:text-[#EDEDEF]"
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
              className="inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] bg-white/[0.02] px-3 text-[13px] font-medium text-[#8A8F98] transition-colors hover:bg-[#141518] hover:text-[#EDEDEF]"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
          ) : (
            <span className="ml-auto font-mono-tabular text-[12px] text-[#62666D]">
              Managed in koru.yml
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {/* Issue box: only shown when unhealthy */}
        {(visualState === 'DOWN' || visualState === 'DEGRADED') &&
        monitor.lastDiagnostic !== null ? (
          <div className="rounded-[6px] border border-white/[0.08] bg-[#08090A] p-3.5 space-y-1">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
              <StatusDot state={visualState} />
              <span>{monitor.lastErrorCode ?? visualState}</span>
            </div>
            <p className="text-[13px] text-[#8A8F98]">
              {monitor.lastDiagnostic}
            </p>
          </div>
        ) : null}

        {/* 3 Clean Summary Metrics */}
        <div className="grid grid-cols-3 gap-4 border-b border-white/[0.06] pb-5">
          <div>
            <div className="text-[12px] text-[#8A8F98]">90d uptime</div>
            <div className="mt-1 font-mono-tabular text-[16px] font-semibold text-[#EDEDEF]">
              {formatUptimePct(ninetyDayUptime)}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[#8A8F98]">Latency (p95)</div>
            <div className="mt-1 font-mono-tabular text-[16px] font-semibold text-[#EDEDEF]">
              {formatLatencyMs(monitor.hourlyP95Ms)}
            </div>
          </div>
          <div>
            <div className="text-[12px] text-[#8A8F98]">Checked</div>
            <div
              title={formatUtcTimestamp(monitor.lastCheckedAt)}
              className="mt-1 font-mono-tabular text-[16px] font-semibold text-[#EDEDEF]"
            >
              {formatRelativeTime(monitor.lastCheckedAt, nowEpoch)}
            </div>
          </div>
        </div>

        {/* 90-day Uptime Bar */}
        <DetailedUptimeBar buckets={monitor.dailyRollups} />

        {/* Recent Checks */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="font-medium text-[#EDEDEF]">Recent checks</span>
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

        {/* Configuration YAML */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-[#EDEDEF]">
              Configuration (koru.yml)
            </span>
            <CopyButton value={yamlSnippet} label="Copy" />
          </div>
          <pre className="overflow-x-auto rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 font-mono-tabular text-[12px] leading-relaxed text-[#8A8F98]">
            {yamlSnippet}
          </pre>
        </div>

        {/* Archive (UI-owned only) */}
        {monitor.source === 'ui' ? (
          <div className="border-t border-white/[0.06] pt-4">
            {!confirmingArchive ? (
              <button
                type="button"
                onClick={() => setConfirmingArchive(true)}
                className="inline-flex h-8 items-center gap-2 rounded-[5px] border border-white/[0.08] px-3 text-[13px] text-[#8A8F98] hover:border-[#EF4444]/40 hover:text-[#EF4444]"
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
                    onClick={() => setConfirmingArchive(false)}
                    className="h-7 rounded-[4px] px-2.5 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => archiveMonitor(monitor.key)}
                    className="h-7 rounded-[4px] bg-[#EF4444] px-3 text-[12.5px] font-medium text-white"
                  >
                    Confirm
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
