// Renders a clean 46px single-line monitor row with quiet grayscale typography and a single semantic status dot.
import { formatLatencyMs, formatMonitorTarget } from './formatters.ts';
import { resolveVisualState, StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';
import { MicroUptimeBar } from './uptime-bar.tsx';

export function MonitorRow(props: {
  readonly monitor: ClientMonitor;
  readonly isSelected: boolean;
  readonly isFlashed: boolean;
  readonly onSelect: (key: string) => void;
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
      className={`flex h-[46px] cursor-pointer items-center justify-between border-b border-white/[0.06] px-6 transition-colors duration-150 select-none ${
        props.isSelected
          ? 'bg-[#141518] text-[#EDEDEF]'
          : 'bg-transparent hover:bg-[#141518]/65'
      } ${props.isFlashed ? 'animate-check-flash' : ''}`}
    >
      {/* Left: Status Dot + Monitor Name + Quiet Target */}
      <div className="flex min-w-0 flex-1 items-center gap-3.5 pr-6">
        <StatusDot state={visualState} pulse={visualState === 'DOWN'} />

        <span className="w-[230px] shrink-0 truncate text-[14px] font-medium text-[#EDEDEF]">
          {monitor.name}
        </span>

        <div className="min-w-0 flex-1 truncate text-[13px] text-[#8A8F98]">
          <span className="font-mono-tabular text-[12px] text-[#62666D]">
            {monitor.config.type}
          </span>
          <span className="mx-2 text-[#62666D]">·</span>
          <span className="font-mono-tabular">{targetText}</span>
        </div>
      </div>

      {/* Right: Calm 30d Bar + Tabular Latency */}
      <div className="flex shrink-0 items-center gap-6">
        <div className="hidden md:block">
          <MicroUptimeBar buckets={monitor.dailyRollups} />
        </div>

        <span className="w-[64px] text-right font-mono-tabular text-[13px] text-[#8A8F98]">
          {formatLatencyMs(monitor.latestLatencyMs)}
        </span>
      </div>
    </div>
  );
}
