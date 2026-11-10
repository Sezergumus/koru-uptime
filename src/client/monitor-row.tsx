// Renders a clean 46px monitor endpoint row with aligned columns and clean path formatting.
import { ChevronRight } from 'lucide-react';
import { formatCleanTarget, formatLatencyMs } from './formatters.ts';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorRow(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isFlashed: boolean;
  readonly showProjectBadge?: boolean;
  readonly onSelect: (key: string) => void;
  readonly onContextMenu?: (
    event: React.MouseEvent<HTMLDivElement>,
    monitor: ClientMonitor,
  ) => void;
}) {
  const { monitor } = props;
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const cleanTarget = formatCleanTarget(monitor.config);
  const protocolLabel =
    monitor.config.type === 'HEARTBEAT' ? 'CRON' : monitor.config.type;

  return (
    <div
      role="option"
      tabIndex={0}
      aria-selected={props.isSelected}
      onClick={() => props.onSelect(monitor.key)}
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
      className={`group flex h-[46px] cursor-pointer items-center justify-between border-b border-white/[0.05] px-6 transition-colors duration-150 select-none ${
        props.isSelected
          ? 'bg-[#141518] text-[#EDEDEF]'
          : 'bg-transparent hover:bg-[#141518]/65'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {/* Left: Status Dot + Endpoint Name + Aligned Protocol + Clean Path */}
      <div className="flex min-w-0 flex-1 items-center gap-3.5 pr-6">
        <StatusDot state={visualState} pulse={visualState === 'DOWN'} />

        <div className="flex w-[250px] shrink-0 items-center gap-2">
          <span className="truncate text-[14px] font-medium text-[#EDEDEF]">
            {monitor.name}
          </span>
        </div>

        <span className="w-[46px] shrink-0 font-mono-tabular text-[11.5px] font-medium text-[#62666D]">
          {protocolLabel}
        </span>

        <div className="min-w-0 flex-1 truncate font-mono-tabular text-[13px] text-[#8A8F98]">
          <span>{cleanTarget}</span>
          {props.showProjectBadge ? (
            <span className="ml-2.5 font-sans text-[12px] text-[#62666D]">
              · {monitor.project}
            </span>
          ) : null}
        </div>
      </div>

      {/* Right: Calm 30d Bar + Tabular Latency + Hover Chevron */}
      <div className="flex shrink-0 items-center gap-5">
        <div className="hidden md:block">
          <MicroUptimeBar buckets={monitor.dailyRollups} />
        </div>

        <span className="w-[60px] text-right font-mono-tabular text-[13px] text-[#8A8F98]">
          {formatLatencyMs(monitor.latestLatencyMs)}
        </span>

        <ChevronRight
          className={`h-4 w-4 text-[#62666D] transition-opacity ${
            props.isSelected
              ? 'opacity-100 text-[#EDEDEF]'
              : 'opacity-0 group-hover:opacity-100'
          }`}
        />
      </div>
    </div>
  );
}
