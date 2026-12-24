// Lists projects with their last 30 days; each day opens in the koru.
import { memo, useMemo } from 'react';
import { collectDays, DAY_SECONDS, describeDay } from './daily-health.ts';
import {
  computeTimeWeightedUptimePct,
  formatUptimePct,
  formatUtcDateShort,
} from './formatters.ts';
import { StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

const SEVERITY = { DOWN: 0, DEGRADED: 1, UP: 2, UNKNOWN: 3 } as const;

function worstState(monitors: readonly ClientMonitor[]) {
  const active = monitors.filter((m) => m.mode === 'ACTIVE');
  if (active.some((m) => m.health === 'DOWN')) return 'DOWN' as const;
  if (active.some((m) => m.health === 'DEGRADED')) return 'DEGRADED' as const;
  if (active.some((m) => m.health === 'UP')) return 'UP' as const;
  return 'UNKNOWN' as const;
}

export const OverviewProjects = memo(function OverviewProjects(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly today: number;
  readonly selectedDay: number | null;
  readonly onSelectDay: (day: number) => void;
  readonly onOpen: (project: string) => void;
  readonly onPoint: (keys: readonly string[] | null) => void;
}) {
  const { monitors, selectedDay, today } = props;
  const projects = useMemo(() => {
    const groups = new Map<string, ClientMonitor[]>();
    for (const monitor of monitors) {
      groups.set(monitor.project, [
        ...(groups.get(monitor.project) ?? []),
        monitor,
      ]);
    }
    return [...groups]
      .map(([name, items]) => ({
        name,
        keys: items.map((m) => m.key),
        count: items.length,
        state: worstState(items),
        uptime: computeTimeWeightedUptimePct(
          items.flatMap((m) =>
            m.dailyRollups.filter(
              (b) => b.bucketStart > today - 30 * DAY_SECONDS,
            ),
          ),
        ),
        days: collectDays(items, today, 30),
      }))
      .sort((a, b) => SEVERITY[a.state] - SEVERITY[b.state]);
  }, [monitors, today]);

  return (
    <section aria-label="Projects">
      <div className="overview-section-title">
        <h2>Projects</h2>
        <span>Last 30 days</span>
      </div>
      <ul className="overview-list">
        {projects.map((project) => (
          <li
            key={project.name}
            className="overview-project"
            onPointerEnter={() => props.onPoint(project.keys)}
            onPointerLeave={() => props.onPoint(null)}
            onFocus={() => props.onPoint(project.keys)}
            onBlur={() => props.onPoint(null)}
          >
            <span className="flex h-[1lh] shrink-0 items-center self-start">
              <StatusDot state={project.state} />
            </span>
            <button
              type="button"
              className="overview-project-link"
              onClick={() => props.onOpen(project.name)}
            >
              <span className="block truncate font-medium">{project.name}</span>
              <span className="block text-[12px] text-[#8A8F98]">
                {project.count} {project.count === 1 ? 'monitor' : 'monitors'}
              </span>
            </button>
            {/* A pointer shortcut; the koru slider offers the same days to the keyboard. */}
            <span
              className="overview-project-days"
              data-picking={selectedDay === null ? undefined : ''}
            >
              {project.days.map((day) => (
                <button
                  key={day.bucketStart}
                  type="button"
                  tabIndex={-1}
                  title={`${formatUtcDateShort(day.bucketStart)}: ${describeDay(day)}`}
                  aria-label={`Show ${formatUtcDateShort(day.bucketStart)}`}
                  data-selected={
                    day.bucketStart === selectedDay ? '' : undefined
                  }
                  data-day={
                    day.down > 0
                      ? 'down'
                      : day.degraded > 0
                        ? 'degraded'
                        : day.observed > 0
                          ? 'up'
                          : 'none'
                  }
                  onClick={() => props.onSelectDay(day.bucketStart)}
                />
              ))}
            </span>
            <span className="text-right text-[15px] font-medium tabular-nums">
              {formatUptimePct(project.uptime)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
});
