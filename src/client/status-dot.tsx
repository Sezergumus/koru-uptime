// Renders semantic health status dots and quiet status labels.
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

const STATE_LABEL_MAP: Record<
  VisualState,
  { readonly text: string; readonly label: string }
> = {
  UP: {
    text: 'text-[#8A8F98]',
    label: 'Operational',
  },
  DEGRADED: {
    text: 'text-[#F59E0B]',
    label: 'Degraded',
  },
  DOWN: {
    text: 'text-[#EF4444]',
    label: 'Down',
  },
  MAINTENANCE: {
    text: 'text-[#8A8F98]',
    label: 'Maintenance',
  },
  PAUSED: {
    text: 'text-[#62666D]',
    label: 'Paused',
  },
  UNKNOWN: {
    text: 'text-[#62666D]',
    label: 'Pending',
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
      {props.pulse && props.state === 'DOWN' ? (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${dotColor}`}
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
  const info = STATE_LABEL_MAP[props.state];
  return (
    <span
      className={`inline-flex items-center gap-2 text-[13px] font-medium ${info.text}`}
    >
      <StatusDot
        state={props.state}
        pulse={props.pulse ?? props.state === 'DOWN'}
      />
      <span>{info.label}</span>
    </span>
  );
}
