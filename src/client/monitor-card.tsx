// Renders a monitor endpoint as a high-density tactile grid tile with quick actions.
import { Check, Play } from 'lucide-react';
import {
  computeTimeWeightedUptimePct,
  formatCleanTarget,
  formatLatencyMs,
  formatUptimePct,
} from './formatters.ts';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorCard(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isChecked?: boolean;
  readonly isFlashed?: boolean;
  readonly isSelectionActive?: boolean;
  readonly showProject?: boolean;
  readonly onSelect: (key: string) => void;
  readonly onToggleCheck?: (key: string, shiftKey?: boolean) => void;
  readonly onRunCheck?: (key: string) => void;
  readonly onContextMenu?: (
    event: React.MouseEvent<HTMLDivElement>,
    monitor: ClientMonitor,
  ) => void;
}) {
  const { monitor } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const cleanTarget = formatCleanTarget(monitor.config);
  const uptime = computeTimeWeightedUptimePct(monitor.dailyRollups);

  const hasIssue = visualState === 'DOWN' || visualState === 'DEGRADED';

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={props.isSelected}
      onClick={(e) => {
        if (
          (e.ctrlKey || e.metaKey || e.shiftKey) &&
          props.onToggleCheck !== undefined
        ) {
          e.preventDefault();
          props.onToggleCheck(monitor.key, e.shiftKey);
          return;
        }
        props.onSelect(monitor.key);
      }}
      onContextMenu={(e) => {
        if (props.onContextMenu) {
          e.preventDefault();
          props.onContextMenu(e, monitor);
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          props.onSelect(monitor.key);
        }
      }}
      className={`group relative flex flex-col justify-between rounded-[6px] border p-3 transition-[border-color,background-color] duration-150 cursor-pointer select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
        props.isSelected
          ? 'border-white/30 bg-[#141518]'
          : props.isChecked
            ? 'border-white/25 bg-white/[0.04]'
            : 'border-white/[0.07] bg-[#0F1012] hover:border-white/[0.14] hover:bg-[#141518]/60'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      <div className="flex items-center gap-2">
        <StatusDot state={visualState} pulse={visualState === 'DOWN'} />
        <h3
          title={monitor.name}
          className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#EDEDEF]"
        >
          {monitor.name}
        </h3>
        {props.onToggleCheck !== undefined ? (
          <button
            type="button"
            title="Select monitor (or Ctrl/Shift+Click card)"
            aria-pressed={props.isChecked}
            onClick={(e) => {
              e.stopPropagation();
              props.onToggleCheck?.(monitor.key, e.shiftKey);
            }}
            aria-label={`Select ${monitor.name}`}
            className={`pressable flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${
              props.isChecked
                ? 'border-[#EDEDEF] bg-[#EDEDEF] text-[#08090A]'
                : `border-white/30 text-transparent hover:border-white/70 ${
                    props.isSelectionActive ? '' : 'hover-reveal'
                  }`
            }`}
          >
            <Check className="h-3 w-3 stroke-[3]" />
          </button>
        ) : null}
        <ProtocolBadge protocol={monitor.config.type} plain />
      </div>

      <p
        title={hasIssue ? (monitor.lastDiagnostic ?? undefined) : undefined}
        className={`mt-1 truncate pl-4 text-[12px] ${
          visualState === 'DOWN'
            ? 'text-[#EF4444]'
            : visualState === 'DEGRADED'
              ? 'text-[#F59E0B]'
              : 'font-mono-tabular text-[#7A8089]'
        }`}
      >
        {hasIssue
          ? (monitor.lastDiagnostic ?? monitor.lastErrorCode ?? visualState)
          : cleanTarget}
      </p>

      <div className="mt-3">
        <MicroUptimeBar buckets={monitor.dailyRollups} fluid />
      </div>

      <div className="mt-1.5 flex h-6 items-center gap-3 font-mono-tabular text-[12px]">
        <span title="90-day uptime" className="text-[#8A8F98]">
          {formatUptimePct(uptime)}
        </span>
        {props.showProject ? (
          <span className="min-w-0 truncate font-sans text-[#7A8089]">
            {monitor.project}
          </span>
        ) : null}
        {props.onRunCheck !== undefined ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              props.onRunCheck?.(monitor.key);
            }}
            title="Run check"
            aria-label={`Run check for ${monitor.name}`}
            className="hover-reveal pressable ml-auto inline-flex h-6 w-6 items-center justify-center rounded text-[#8A8F98] hover:bg-white/[0.06] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <Play className="h-3 w-3" />
          </button>
        ) : null}
        <span
          title="Latest latency"
          className={`text-[#EDEDEF] ${props.onRunCheck === undefined ? 'ml-auto' : ''}`}
        >
          {formatLatencyMs(monitor.latestLatencyMs)}
        </span>
      </div>
    </div>
  );
}
