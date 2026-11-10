// Renders a monitor endpoint row with left accent indicator, protocol monogram, and density options.
import { Check, ChevronRight } from 'lucide-react';
import { formatCleanTarget, formatLatencyMs } from './formatters.ts';
import { ProtocolBadge } from './protocol-badge.tsx';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorRow(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isFlashed: boolean;
  readonly isChecked?: boolean;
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
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const cleanTarget = formatCleanTarget(monitor.config);

  const isCompact = density === 'compact';
  const rowHeightClass = isCompact ? 'h-[36px]' : 'h-[46px]';
  const nameSizeClass = isCompact ? 'text-[13px]' : 'text-[14px]';
  const targetSizeClass = isCompact ? 'text-[12px]' : 'text-[13px]';

  return (
    <div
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
      className={`group relative flex ${rowHeightClass} cursor-pointer items-center justify-between border-b border-white/[0.05] px-6 transition-colors duration-150 select-none ${
        props.isSelected
          ? 'before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-[2px] before:bg-white bg-[#141518] text-[#EDEDEF]'
          : props.isChecked
            ? 'bg-emerald-500/[0.06] hover:bg-emerald-500/[0.1]'
            : 'bg-transparent hover:bg-[#141518]/65'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {/* Left: Checkbox + Status Dot + Endpoint Name + Monogram Protocol + Clean Path */}
      <div className="flex min-w-0 flex-1 items-center gap-3 pr-6">
        {props.onToggleCheck !== undefined ? (
          <button
            type="button"
            title="Select monitor (or Ctrl/Shift+Click row)"
            aria-label={`Select ${monitor.name}`}
            onClick={(e) => {
              e.stopPropagation();
              props.onToggleCheck?.(monitor.key, e.shiftKey);
            }}
            className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border transition-all ${
              props.isChecked
                ? 'border-emerald-400 bg-emerald-400 text-[#08090A] shadow-[0_0_8px_rgba(52,211,153,0.35)]'
                : 'border-white/35 bg-white/[0.05] text-transparent group-hover:border-white/60 group-hover:bg-white/[0.09] hover:!border-emerald-400 hover:!bg-emerald-400/15'
            }`}
          >
            <Check className="h-3.5 w-3.5 stroke-[3]" />
          </button>
        ) : null}

        <StatusDot state={visualState} pulse={visualState === 'DOWN'} />

        <div className="flex w-[230px] shrink-0 items-center gap-2">
          <span
            className={`truncate ${nameSizeClass} font-medium text-[#EDEDEF]`}
          >
            {monitor.name}
          </span>
        </div>

        <div className="w-[68px] shrink-0">
          <ProtocolBadge protocol={monitor.config.type} />
        </div>

        <div
          className={`min-w-0 flex-1 truncate font-mono-tabular ${targetSizeClass} text-[#8A8F98]`}
        >
          <span>{cleanTarget}</span>
          {props.showProjectBadge ? (
            <span className="ml-2.5 font-sans text-[11.5px] text-[#62666D]">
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

        <span
          className={`w-[60px] text-right font-mono-tabular ${targetSizeClass} text-[#8A8F98]`}
        >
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
