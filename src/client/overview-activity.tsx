// Lists recent incidents, one row each, with a line as long as the outage lasted.
import { memo } from 'react';
import { DAY_SECONDS, startOfUtcDay } from './daily-health.ts';
import { formatDurationSeconds, formatUtcTimestamp } from './formatters.ts';
import { StatusDot } from './status-dot.tsx';
import type { ClientIncident, ClientMonitor } from './types.ts';

const MAX_ROWS = 6;

function dayLabel(day: number, today: number): string {
  if (day === today) return 'Today';
  if (day === today - DAY_SECONDS) return 'Yesterday';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(day * 1000);
}

export const OverviewActivity = memo(function OverviewActivity(props: {
  readonly incidents: readonly ClientIncident[];
  readonly monitors: readonly ClientMonitor[];
  readonly nowEpoch: number;
  readonly onInspect: (key: string) => void;
  readonly onPoint: (keys: readonly string[] | null) => void;
}) {
  const { nowEpoch } = props;
  const today = startOfUtcDay(nowEpoch);
  const names = new Map(props.monitors.map((m) => [m.key, m.name]));
  const rows = [...props.incidents]
    .sort((a, b) => b.confirmedAt - a.confirmedAt)
    .slice(0, MAX_ROWS)
    .map((incident) => ({
      incident,
      day: startOfUtcDay(incident.confirmedAt),
      seconds: (incident.resolvedAt ?? nowEpoch) - incident.confirmedAt,
    }));
  if (rows.length === 0) {
    return <p className="text-[13px] text-[#8A8F98]">No incidents recorded.</p>;
  }
  const longest = Math.max(1, ...rows.map((r) => r.seconds));

  return (
    <ul className="overview-list">
      {rows.map(({ incident, day, seconds }) => {
        const isOpen = incident.resolvedAt === null;
        const hasRecovered = incident.resolutionReason === 'recovered';
        const duration = formatDurationSeconds(seconds);
        return (
          <li key={incident.id}>
            <button
              type="button"
              className="overview-event"
              onClick={() => props.onInspect(incident.monitorKey)}
              onPointerEnter={() => props.onPoint([incident.monitorKey])}
              onPointerLeave={() => props.onPoint(null)}
              onFocus={() => props.onPoint([incident.monitorKey])}
              onBlur={() => props.onPoint(null)}
            >
              <span className="flex h-[1lh] shrink-0 items-center self-start">
                <StatusDot
                  state={isOpen ? 'DOWN' : hasRecovered ? 'UP' : 'UNKNOWN'}
                  pulse={isOpen}
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {names.get(incident.monitorKey) ?? incident.monitorName}
                  </span>
                  <span
                    title={formatUtcTimestamp(incident.confirmedAt)}
                    className="shrink-0 text-[12px] text-[#8A8F98] tabular-nums"
                  >
                    {dayLabel(day, today)}
                  </span>
                </span>
                <span className="activity-outage">
                  <span className="activity-track">
                    <i
                      data-open={isOpen ? '' : undefined}
                      style={{ width: `${(seconds / longest) * 100}%` }}
                    />
                  </span>
                  <span>
                    {isOpen
                      ? `Down for ${duration}`
                      : hasRecovered
                        ? `Back after ${duration}`
                        : `Closed after ${duration}`}
                  </span>
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
});
