// Renders semantic health status dots and badges strictly reserved for monitor state.
import type { MonitorHealth, MonitorMode } from '../shared/storageTypes.ts';

export type VisualState =
  | 'UP'
  | 'DEGRADED'
  | 'DOWN'
  | 'MAINTENANCE'
  | 'PAUSED'
  | 'UNKNOWN';

export function resolveVisualState(
  health: MonitorHealth,
  mode: MonitorMode,
): VisualState {
  if (mode === 'MAINTENANCE') {
    return 'MAINTENANCE';
  }
  if (mode === 'PAUSED' || mode === 'ARCHIVED') {
    return 'PAUSED';
  }
  return health;
}

const DOT_COLOR_MAP: Record<VisualState, string> = {
  UP: 'bg-[#10B981]',
  DEGRADED: 'bg-[#F59E0B]',
  DOWN: 'bg-[#EF4444]',
  MAINTENANCE: 'bg-[#6366F1]',
  PAUSED: 'bg-[#62666D]',
  UNKNOWN: 'bg-[#62666D]',
};

const BADGE_STYLE_MAP: Record<
  VisualState,
  {
    readonly text: string;
    readonly border: string;
    readonly bg: string;
    readonly label: string;
  }
> = {
  UP: {
    text: 'text-[#10B981]',
    border: 'border-[#10B981]/25',
    bg: 'bg-[#10B981]/10',
    label: 'UP',
  },
  DEGRADED: {
    text: 'text-[#F59E0B]',
    border: 'border-[#F59E0B]/25',
    bg: 'bg-[#F59E0B]/10',
    label: 'DEGRADED',
  },
  DOWN: {
    text: 'text-[#EF4444]',
    border: 'border-[#EF4444]/30',
    bg: 'bg-[#EF4444]/10',
    label: 'DOWN',
  },
  MAINTENANCE: {
    text: 'text-[#6366F1]',
    border: 'border-[#6366F1]/30',
    bg: 'bg-[#6366F1]/10',
    label: 'MAINTENANCE',
  },
  PAUSED: {
    text: 'text-[#8A8F98]',
    border: 'border-white/[0.08]',
    bg: 'bg-white/[0.03]',
    label: 'PAUSED',
  },
  UNKNOWN: {
    text: 'text-[#8A8F98]',
    border: 'border-white/[0.08]',
    bg: 'bg-white/[0.03]',
    label: 'UNKNOWN',
  },
};

export function StatusDot(props: {
  readonly state: VisualState;
  readonly pulse?: boolean;
  readonly size?: 'sm' | 'md';
}) {
  const sizeClass = props.size === 'md' ? 'h-2.5 w-2.5' : 'h-2 w-2';
  const dotColor = DOT_COLOR_MAP[props.state];

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center ${sizeClass}`}
    >
      {props.pulse && (props.state === 'DOWN' || props.state === 'DEGRADED') ? (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-55 ${dotColor}`}
        />
      ) : null}
      <span
        className={`relative inline-flex rounded-full ${sizeClass} ${dotColor}`}
      />
    </span>
  );
}

export function StatusBadge(props: {
  readonly state: VisualState;
  readonly pulse?: boolean;
}) {
  const style = BADGE_STYLE_MAP[props.state];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[4px] border px-1.5 py-0.5 font-mono-tabular text-[11px] font-medium tracking-wide ${style.border} ${style.bg} ${style.text}`}
    >
      <StatusDot
        state={props.state}
        pulse={props.pulse ?? props.state === 'DOWN'}
      />
      <span>{style.label}</span>
    </span>
  );
}
