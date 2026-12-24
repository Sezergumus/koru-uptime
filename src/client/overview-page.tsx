// Renders the Overview home page: current state, issues, project health, and recent activity.
import { ArrowUpRight, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  collectDays,
  DAY_SECONDS,
  dayStateOf,
  describeDay,
  startOfUtcDay,
} from './daily-health.ts';
import {
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatRelativeTime,
  formatUptimePct,
  formatUtcDateShort,
  formatUtcTimestamp,
} from './formatters.ts';
import { MiniLatency } from './mini-latency.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { OverviewHero } from './overview-hero.tsx';
import { StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

function worstState(monitors: readonly ClientMonitor[]) {
  const active = monitors.filter((m) => m.mode === 'ACTIVE');
  if (active.some((m) => m.health === 'DOWN')) return 'DOWN' as const;
  if (active.some((m) => m.health === 'DEGRADED')) return 'DEGRADED' as const;
  if (active.some((m) => m.health === 'UP')) return 'UP' as const;
  return 'UNKNOWN' as const;
}

export function OverviewPage() {
  const {
    datasetPreset,
    monitors,
    incidents,
    nowEpoch,
    runCheckNow,
    openNewMonitorForm,
    setSelectedMonitorKey,
    setSelectedProjectFilter,
  } = useMonitorStore();
  const navigate = useNavigate();
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  const today = startOfUtcDay(nowEpoch);

  const issues = useMemo(() => {
    const active = monitors.filter((m) => m.mode === 'ACTIVE');
    return [
      ...active.filter((m) => m.health === 'DOWN'),
      ...active.filter((m) => m.health === 'DEGRADED'),
    ];
  }, [monitors]);

  const projects = useMemo(() => {
    const groups = new Map<string, ClientMonitor[]>();
    for (const monitor of monitors) {
      groups.set(monitor.project, [
        ...(groups.get(monitor.project) ?? []),
        monitor,
      ]);
    }
    return [...groups].map(([name, items]) => ({
      name,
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
    }));
  }, [monitors, today]);

  const activity = useMemo(() => {
    const names = new Map(monitors.map((m) => [m.key, m.name]));
    return incidents
      .flatMap((incident) => {
        const base = {
          monitorKey: incident.monitorKey,
          name: names.get(incident.monitorKey) ?? incident.monitorName,
          sent: incident.notificationsSent,
        };
        return [
          {
            ...base,
            id: `${incident.id}-down`,
            at: incident.confirmedAt,
            state: 'DOWN' as const,
            text: 'went down',
          },
          ...(incident.resolvedAt === null
            ? []
            : [
                {
                  ...base,
                  id: `${incident.id}-end`,
                  at: incident.resolvedAt,
                  state:
                    incident.resolutionReason === 'recovered'
                      ? ('UP' as const)
                      : ('UNKNOWN' as const),
                  text:
                    incident.resolutionReason === 'recovered'
                      ? `recovered after ${formatDurationSeconds(incident.resolvedAt - incident.firstFailureAt)}`
                      : 'incident closed',
                },
              ]),
        ];
      })
      .sort((a, b) => b.at - a.at)
      .slice(0, 5);
  }, [incidents, monitors]);

  const dayDetails = useMemo(
    () =>
      selectedDay === null
        ? []
        : monitors.flatMap((monitor) => {
            const state = dayStateOf(monitor, selectedDay, today);
            if (state !== 'DOWN' && state !== 'DEGRADED') {
              return [];
            }
            const bucket = monitor.dailyRollups.find(
              (b) => b.bucketStart === selectedDay,
            );
            const seconds = bucket
              ? bucket.seconds[state]
              : nowEpoch - Math.max(monitor.lastTransitionAt ?? today, today);
            return [{ monitor, state, seconds }];
          }),
    [monitors, nowEpoch, selectedDay, today],
  );

  const inspect = (key: string) => {
    setSelectedProjectFilter(null);
    setSelectedMonitorKey(key);
    navigate('/monitors');
  };

  if (datasetPreset === 'loading') {
    return (
      <div className="flex-1 space-y-4 p-8" aria-busy="true">
        <div className="h-[300px] animate-pulse rounded-[8px] bg-white/[0.04]" />
        <div className="h-[160px] animate-pulse rounded-[8px] bg-white/[0.03]" />
      </div>
    );
  }

  if (monitors.length === 0) {
    return (
      <div className="m-auto max-w-md space-y-3 p-6 text-center">
        <h1 className="text-[18px] font-semibold">Nothing to watch yet</h1>
        <p className="text-[13px] text-[#8A8F98]">
          Add a monitor here, or define one in koru.yml and restart Koru.
        </p>
        <button
          type="button"
          onClick={() => openNewMonitorForm()}
          className="btn-tactile h-8 rounded-[5px] bg-[#EDEDEF] px-3 text-[13px] font-medium text-[#08090A]"
        >
          New monitor
        </button>
      </div>
    );
  }

  return (
    <div className="monitor-pane min-w-0 flex-1 overflow-y-auto">
      <OverviewHero
        monitors={monitors}
        nowEpoch={nowEpoch}
        selectedDay={selectedDay}
        onSelectDay={(day) =>
          setSelectedDay((prev) => (prev === day ? null : day))
        }
        onInspect={inspect}
        onRunCheck={runCheckNow}
        onShowIssues={() =>
          document
            .getElementById('needs-attention')
            ?.scrollIntoView({ block: 'start' })
        }
      >
        {selectedDay !== null ? (
          <section
            aria-label="Selected day"
            aria-live="polite"
            className="overview-day"
          >
            <div className="overview-section-title">
              <h2>{formatUtcDateShort(selectedDay)}</h2>
              <button
                type="button"
                aria-label="Close day"
                onClick={() => setSelectedDay(null)}
                className="pressable inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {dayDetails.length === 0 ? (
              <p className="text-[13px] text-[#8A8F98]">
                No outage or degradation recorded.
              </p>
            ) : (
              <ul className="overview-list">
                {dayDetails.map(({ monitor, state, seconds }) => (
                  <li key={monitor.key}>
                    <button
                      type="button"
                      onClick={() => inspect(monitor.key)}
                      className="overview-event"
                    >
                      <StatusDot state={state} />
                      <span className="min-w-0 truncate">{monitor.name}</span>
                      <span className="ml-auto shrink-0 text-[12px] text-[#8A8F98] tabular-nums">
                        {formatDurationSeconds(seconds)} {state.toLowerCase()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}
      </OverviewHero>

      <div className="overview-body">
        {issues.length > 0 ? (
          <section id="needs-attention" aria-label="Needs attention">
            <div className="overview-section-title">
              <h2>Needs attention</h2>
            </div>
            <div className="overview-issues">
              {issues.map((monitor) => (
                <button
                  key={monitor.key}
                  type="button"
                  data-state={monitor.health.toLowerCase()}
                  onClick={() => inspect(monitor.key)}
                  className="overview-issue"
                >
                  <span className="flex items-center gap-2.5">
                    <StatusDot
                      state={monitor.health}
                      pulse={monitor.health === 'DOWN'}
                    />
                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
                      {monitor.name}
                    </span>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-[#B4B8BF]" />
                  </span>
                  {monitor.lastTransitionAt !== null ? (
                    <span
                      title={`Since ${formatUtcTimestamp(monitor.lastTransitionAt)}`}
                      className="overview-issue-time"
                    >
                      {formatDurationSeconds(
                        nowEpoch - monitor.lastTransitionAt,
                      )}
                    </span>
                  ) : null}
                  <span className="block text-[13px] text-[#B4B8BF]">
                    {monitor.lastDiagnostic ??
                      monitor.lastErrorCode ??
                      monitor.health}
                  </span>
                  <MiniLatency
                    buckets={monitor.hourlyRollups}
                    state={monitor.health}
                    className="overview-issue-chart"
                  />
                </button>
              ))}
            </div>
          </section>
        ) : null}
        <div className="overview-columns">
          <div className="space-y-8">
            <section aria-label="Projects">
              <div className="overview-section-title">
                <h2>Projects</h2>
                <span>Last 30 days</span>
              </div>
              <ul className="overview-list">
                {projects.map((project) => (
                  <li key={project.name}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProjectFilter(project.name);
                        navigate('/monitors');
                      }}
                      className="overview-project"
                    >
                      <StatusDot state={project.state} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">
                          {project.name}
                        </span>
                        <span className="block text-[12px] text-[#8A8F98]">
                          {project.count}{' '}
                          {project.count === 1 ? 'monitor' : 'monitors'}
                        </span>
                      </span>
                      <span
                        className="overview-project-days"
                        aria-hidden="true"
                      >
                        {project.days.map((day) => (
                          <i
                            key={day.bucketStart}
                            title={`${formatUtcDateShort(day.bucketStart)}: ${describeDay(day)}`}
                            data-day={
                              day.down > 0
                                ? 'down'
                                : day.degraded > 0
                                  ? 'degraded'
                                  : day.observed > 0
                                    ? 'up'
                                    : 'none'
                            }
                          />
                        ))}
                      </span>
                      <span className="text-right text-[15px] font-medium tabular-nums">
                        {formatUptimePct(project.uptime)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </div>

          <div className="space-y-8">
            <section aria-label="Recent activity">
              <div className="overview-section-title">
                <h2>Recent activity</h2>
                <button
                  type="button"
                  onClick={() => navigate('/incidents')}
                  className="pressable rounded-[4px] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                >
                  All incidents
                </button>
              </div>
              {activity.length === 0 ? (
                <p className="text-[13px] text-[#8A8F98]">
                  No incidents recorded.
                </p>
              ) : (
                <ul className="overview-list">
                  {activity.map((event) => (
                    <li key={event.id}>
                      <button
                        type="button"
                        onClick={() => inspect(event.monitorKey)}
                        className="overview-event"
                      >
                        <StatusDot state={event.state} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">
                            {event.name}
                          </span>
                          <span className="block text-[12px] text-[#8A8F98]">
                            {event.text}
                            {event.state === 'DOWN' && event.sent > 0
                              ? `, ${event.sent} ${event.sent === 1 ? 'notification' : 'notifications'} sent`
                              : ''}
                          </span>
                        </span>
                        <span
                          title={formatUtcTimestamp(event.at)}
                          className="ml-auto shrink-0 text-[12px] text-[#8A8F98] tabular-nums"
                        >
                          {formatRelativeTime(event.at, nowEpoch)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
