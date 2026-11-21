// Renders a monitor endpoint row with left accent indicator, protocol badge, and density options.
import { Check, ChevronRight } from 'lucide-react';
import { useEffect, useRef } from 'react';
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
  const rowRef = useRef<HTMLDivElement | null>(null);
  const visualState = resolveVisualState(monitor.health, monitor.mode);
  const cleanTarget = formatCleanTarget(monitor.config);

  useEffect(() => {
    if (props.isSelected) {
      rowRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [props.isSelected]);

  const isCompact = density === 'compact';
  const rowHeightClass = isCompact ? 'h-[36px]' : 'h-[46px]';
  const nameSizeClass = isCompact ? 'text-[13px]' : 'text-[14px]';
  const targetSizeClass = isCompact ? 'text-[12px]' : 'text-[13px]';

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
      className={`group relative flex ${rowHeightClass} cursor-pointer items-center justify-between border-b border-white/[0.05] px-6 transition-colors duration-150 select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/30 ${
        props.isSelected
          ? 'before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-r-[2px] before:bg-white bg-[#141518] text-[#EDEDEF]'
          : props.isChecked
            ? 'bg-white/[0.04] hover:bg-white/[0.07]'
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
            aria-pressed={props.isChecked}
            onClick={(e) => {
              e.stopPropagation();
              props.onToggleCheck?.(monitor.key, e.shiftKey);
            }}
            className={`pressable inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40 ${
              props.isChecked
                ? 'border-[#EDEDEF] bg-[#EDEDEF] text-[#08090A]'
                : 'border-white/25 bg-white/[0.03] text-transparent group-hover:border-white/50 group-hover:bg-white/[0.07] hover:!border-white/75'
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
            <span className="ml-2.5 font-sans text-[11.5px] text-[#7A8089]">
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
          className={`h-4 w-4 transition-opacity duration-150 ${
            props.isSelected
              ? 'opacity-100 text-[#EDEDEF]'
              : 'hover-reveal text-[#7A8089]'
          }`}
        />
      </div>
    </div>
  );
}
