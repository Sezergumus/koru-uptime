// Renders a dense 38px single-line monitor row with status dot, protocol badge, micro bar, and tabular latency.
import { Lock, Play } from 'lucide-react';
import {
  formatLatencyMs,
  formatMonitorTarget,
  formatRelativeTime,
  formatUtcTimestamp,
} from './formatters.ts';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorRow(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isFlashed: boolean;
  readonly nowEpoch: number;
  readonly onSelect: (key: string) => void;
  readonly onRunCheck: (key: string) => void;
}) {
  const { monitor } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const targetText = formatMonitorTarget(monitor.config);

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={props.isSelected}
      onClick={() => props.onSelect(monitor.key)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.onSelect(monitor.key);
        }
      }}
      className={`group flex h-[38px] cursor-pointer items-center justify-between border-b border-white/[0.06] px-4 transition-colors duration-150 select-none ${
        props.isSelected
          ? 'bg-[#141518] text-[#EDEDEF]'
          : 'bg-transparent hover:bg-[#141518]/75'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {/* Left: Status Dot + Name + Ownership/Mode Tags + Protocol + Target */}
      <div className="flex min-w-0 flex-1 items-center gap-3 pr-4">
        <StatusDot state={visualState} pulse={visualState === 'DOWN'} />

        <div className="flex min-w-[190px] max-w-[230px] shrink-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-[#EDEDEF]">
            {monitor.name}
          </span>
          {monitor.source === 'yaml' ? (
            <span
              title="Managed by koru.yml (read-only configuration in UI)"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-[3px] border border-white/[0.06] bg-white/[0.02] px-1 py-0.2 font-mono-tabular text-[10px] text-[#62666D]"
            >
              <Lock className="h-2.5 w-2.5" />
              <span>yaml</span>
            </span>
          ) : null}
        </div>

        <span className="w-[74px] shrink-0">
          <span className="inline-block rounded-[4px] border border-white/[0.06] bg-[#0F1012] px-1.5 py-0.5 font-mono-tabular text-[10.5px] font-medium text-[#8A8F98]">
            {monitor.config.type}
          </span>
        </span>

        <div className="min-w-0 flex-1 truncate font-mono-tabular text-[12px] text-[#8A8F98]">
          {visualState === 'DOWN' && monitor.lastErrorCode !== null ? (
            <span className="text-[#EF4444]">
              {monitor.lastErrorCode} · {monitor.lastDiagnostic ?? targetText}
            </span>
          ) : visualState === 'DEGRADED' && monitor.lastErrorCode !== null ? (
            <span className="text-[#F59E0B]">
              {monitor.lastErrorCode} · {monitor.lastDiagnostic ?? targetText}
            </span>
          ) : visualState === 'MAINTENANCE' ? (
            <span className="text-[#6366F1]">MAINTENANCE · {targetText}</span>
          ) : visualState === 'PAUSED' ? (
            <span className="text-[#62666D]">PAUSED · {targetText}</span>
          ) : (
            <span className="text-[#8A8F98]">{targetText}</span>
          )}
        </div>
      </div>

      {/* Right: 90-day micro bar + last check + tabular latency + quick probe button */}
      <div className="flex shrink-0 items-center gap-4">
        <div className="hidden md:block">
          <MicroUptimeBar buckets={monitor.dailyRollups} />
        </div>

        <span
          title={formatUtcTimestamp(monitor.lastCheckedAt)}
          className="hidden w-[62px] text-right font-mono-tabular text-[11.5px] text-[#62666D] lg:inline-block"
        >
          {formatRelativeTime(monitor.lastCheckedAt, props.nowEpoch)}
        </span>

        <div className="flex w-[64px] items-center justify-end font-mono-tabular text-[12px]">
          <span
            className={
              visualState === 'DOWN'
                ? 'text-[#EF4444]'
                : visualState === 'DEGRADED'
                  ? 'text-[#F59E0B]'
                  : 'text-[#EDEDEF]'
            }
          >
            {formatLatencyMs(monitor.latestLatencyMs)}
          </span>
        </div>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            props.onRunCheck(monitor.key);
          }}
          title="Run check now (R)"
          className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-transparent text-[#62666D] opacity-0 transition-all group-hover:border-white/[0.08] group-hover:bg-[#0F1012] group-hover:text-[#EDEDEF] group-hover:opacity-100 focus:opacity-100"
        >
          <Play className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}
