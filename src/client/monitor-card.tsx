// Renders a monitor endpoint as a high-density tactile grid tile with sparkline and quick actions.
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
  readonly onSelect: (key: string) => void;
  readonly onToggleCheck?: (key: string) => void;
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

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={props.isSelected}
      onClick={() => props.onSelect(monitor.key)}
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
      className={`spotlight-card group relative flex flex-col justify-between rounded-[8px] border p-3.5 transition-all cursor-pointer select-none ${
        props.isSelected
          ? 'border-white/30 bg-[#141518] shadow-lg'
          : 'border-white/[0.07] bg-[#0F1012] hover:border-white/[0.14] hover:bg-[#141518]/60'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {/* Top Header: Checkbox + Status Dot + Project + Protocol */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {props.onToggleCheck !== undefined ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleCheck?.(monitor.key);
              }}
              aria-label={`Select ${monitor.name}`}
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border transition-colors ${
                props.isChecked
                  ? 'border-white/80 bg-white text-black'
                  : 'border-white/20 bg-transparent text-transparent hover:border-white/40'
              }`}
            >
              <Check className="h-3 w-3 stroke-[2.5]" />
            </button>
          ) : null}

          <StatusDot state={visualState} />

          <span className="truncate text-[11px] font-medium text-[#8A8F98]">
            {monitor.project}
          </span>
        </div>

        <ProtocolBadge protocol={monitor.config.type} />
      </div>

      {/* Endpoint Name & Target URL */}
      <div className="my-2.5 space-y-0.5">
        <h3 className="truncate text-[13.5px] font-semibold text-[#EDEDEF] group-hover:text-white">
          {monitor.name}
        </h3>
        <p className="truncate font-mono-tabular text-[11.5px] text-[#62666D]">
          {cleanTarget}
        </p>
      </div>

      {/* 30d Uptime Bar */}
      <div className="my-1">
        <MicroUptimeBar buckets={monitor.dailyRollups} />
      </div>

      {/* Bottom Footer: Latency + Uptime % + Quick Probe Action */}
      <div className="flex items-center justify-between border-t border-white/[0.04] pt-2 text-[11.5px] font-mono-tabular">
        <div className="flex items-center gap-2 text-[#8A8F98]">
          <span className="text-[#EDEDEF]">
            {formatLatencyMs(monitor.latestLatencyMs)}
          </span>
          <span className="text-[#62666D]">·</span>
          <span className="text-emerald-400">{formatUptimePct(uptime)}</span>
        </div>

        {props.onRunCheck !== undefined ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              props.onRunCheck?.(monitor.key);
            }}
            title="Run probe now"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#8A8F98] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/[0.06] hover:text-[#EDEDEF]"
          >
            <Play className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
