// Renders a monitor endpoint row on the shared column grid, with the failure reason inline.
import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  computeTimeWeightedUptimePct,
  formatCleanTarget,
  formatDurationSeconds,
  formatLatencyMs,
  formatUptimePct,
  formatUtcTimestamp,
} from './formatters.ts';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorRow(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isFlashed: boolean;
  readonly isChecked?: boolean;
  readonly isSelectionActive?: boolean;
  readonly nowEpoch: number;
  readonly density?: 'comfortable' | 'compact';
  readonly showProjectBadge?: boolean;
  readonly onSelect: (key: string) => void;
  readonly onToggleCheck?: (key: string, shiftKey?: boolean) => void;
  readonly onContextMenu?: (
    event: React.MouseEvent<HTMLDivElement>,
    monitor: ClientMonitor,
  ) => void;
}) {
  const { monitor, density = 'comfortable' } = props;
  const rowRef = useRef<HTMLDivElement | null>(null);
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const cleanTarget = formatCleanTarget(monitor.config);

  useEffect(() => {
    if (props.isSelected) {
      rowRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [props.isSelected]);

  const rowHeightClass = density === 'compact' ? 'h-[32px]' : 'h-[38px]';
  const hasIssue = visualState === 'DOWN' || visualState === 'DEGRADED';
  const issueColorClass =
    visualState === 'DOWN' ? 'text-[#EF4444]' : 'text-[#F59E0B]';
  const isInactive = visualState === 'PAUSED' || visualState === 'MAINTENANCE';

  return (
    <div
      ref={rowRef}
      role="option"
      tabIndex={0}
      aria-selected={props.isSelected}
      onClick={(event) => {
        if (
          (event.ctrlKey || event.metaKey || event.shiftKey) &&
          props.onToggleCheck !== undefined
        ) {
          event.preventDefault();
          props.onToggleCheck(monitor.key, event.shiftKey);
          return;
        }
        props.onSelect(monitor.key);
      }}
      onContextMenu={(event) => {
        if (props.onContextMenu) {
          event.preventDefault();
          props.onContextMenu(event, monitor);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          props.onSelect(monitor.key);
        }
      }}
      className={`group monitor-columns relative ${rowHeightClass} cursor-pointer border-b border-white/[0.04] px-5 text-[13px] transition-colors duration-150 select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/30 ${
        props.isSelected
          ? 'bg-[#1A1C20]'
          : props.isChecked
            ? 'bg-white/[0.04] hover:bg-white/[0.07]'
            : 'bg-transparent hover:bg-[#141518]/65'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {props.onToggleCheck !== undefined ? (
        <button
          type="button"
          title="Select monitor (or Ctrl/Shift+Click row)"
          aria-label={`Select ${monitor.name}`}
          aria-pressed={props.isChecked}
          onClick={(e) => {
            e.stopPropagation();
            props.onToggleCheck?.(monitor.key, e.shiftKey);
          }}
          className={`pressable inline-flex h-4 w-4 items-center justify-center rounded-[4px] border focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${
            props.isChecked
              ? 'border-[#EDEDEF] bg-[#EDEDEF] text-[#08090A]'
              : `border-white/30 text-transparent hover:border-white/70 ${
                  props.isSelectionActive ? '' : 'hover-reveal'
                }`
          }`}
        >
          <Check className="h-3 w-3 stroke-[3]" />
        </button>
      ) : (
        <span />
      )}

      <StatusDot state={visualState} pulse={visualState === 'DOWN'} />

      <span
        title={monitor.name}
        className={`truncate font-medium ${
          isInactive ? 'text-[#8A8F98]' : 'text-[#EDEDEF]'
        }`}
      >
        {monitor.name}
        {props.showProjectBadge ? (
          <span className="ml-2 text-[12px] font-normal text-[#7A8089]">
            {monitor.project}
          </span>
        ) : null}
      </span>

      <span className="monitor-col-type">
        <ProtocolBadge protocol={monitor.config.type} plain />
      </span>

      {/* An unhealthy row explains itself here instead of repeating its target. */}
      <span className="monitor-col-target flex min-w-0 items-center gap-2 text-[12px]">
        {hasIssue ? (
          <>
            <span
              title={monitor.lastDiagnostic ?? undefined}
              className={`truncate ${issueColorClass}`}
            >
              {monitor.lastDiagnostic ?? monitor.lastErrorCode ?? visualState}
            </span>
            {monitor.lastTransitionAt !== null ? (
              <span
                title={`Since ${formatUtcTimestamp(monitor.lastTransitionAt)}`}
                className="shrink-0 font-mono-tabular text-[#7A8089]"
              >
                {formatDurationSeconds(
                  props.nowEpoch - monitor.lastTransitionAt,
                )}
              </span>
            ) : null}
          </>
        ) : (
          <span className="truncate font-mono-tabular text-[#7A8089]">
            {isInactive
              ? `${visualState === 'PAUSED' ? 'paused' : 'maintenance'} · ${cleanTarget}`
              : cleanTarget}
          </span>
        )}
      </span>

      <span className="monitor-col-history">
        <MicroUptimeBar buckets={monitor.dailyRollups} />
      </span>

      <span className="text-right font-mono-tabular text-[12px] text-[#8A8F98]">
        {formatUptimePct(computeTimeWeightedUptimePct(monitor.dailyRollups))}
      </span>

      <span
        className={`text-right font-mono-tabular text-[12px] ${
          isInactive ? 'text-[#7A8089]' : 'text-[#EDEDEF]'
        }`}
      >
        {formatLatencyMs(monitor.latestLatencyMs)}
      </span>
    </div>
  );
}
