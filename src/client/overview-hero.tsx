// Renders the Overview header: the engraved koru, the current state in words, and key figures.
import { ArrowRight, Maximize2, Play } from 'lucide-react';
import { useMemo } from 'react';
import { startOfUtcDay } from './daily-health.ts';
import { FirstMonitor } from './first-monitor.tsx';
import {
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatUptimePct,
  formatUtcTimestamp,
} from './formatters.ts';
import {
  affectedOn,
  type KoruState,
  rowsFromMonitors,
  stateOn,
} from './koru-history.ts';
import { KoruSpiral } from './koru-spiral.tsx';
import { PastDay } from './past-day.tsx';
import { StatusDot } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.floor((sorted.length - 1) / 2)];
  return upper === undefined || lower === undefined
    ? null
    : (upper + lower) / 2;
}

function isRedirect(monitor: ClientMonitor): boolean {
  return /status 3\d\d/.test(monitor.lastDiagnostic ?? '');
}

export function OverviewHero(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly nowEpoch: number;
  readonly selectedDay: number | null;
  readonly onSelectDay: (day: number | null) => void;
  readonly highlight: ReadonlySet<string> | null;
  readonly connectionLost: boolean;
  readonly isWall: boolean;
  readonly onOpenWall: () => void;
  readonly onInspect: (key: string) => void;
  readonly onEdit: (key: string) => void;
  readonly onRunCheck: (key: string) => void;
  readonly onShowIssues: () => void;
}) {
  const { monitors } = props;
  const active = monitors.filter((m) => m.mode === 'ACTIVE');
  const down = active.filter((m) => m.health === 'DOWN');
  const degraded = active.filter((m) => m.health === 'DEGRADED');
  const upCount = active.filter((m) => m.health === 'UP').length;
  const issues = [...down, ...degraded];
  const lead = issues[0];
  const liveState: KoruState =
    down.length > 0
      ? 'down'
      : degraded.length > 0
        ? 'degraded'
        : upCount > 0
          ? 'up'
          : 'idle';

  const today = startOfUtcDay(props.nowEpoch);
  const day = props.selectedDay;
  const rows = useMemo(
    () => rowsFromMonitors(monitors, today),
    [monitors, today],
  );
  // Without a connection the health is unknown, so the mark goes dim instead of staying green.
  const state =
    day !== null
      ? stateOn(rows, day, today)
      : props.connectionLost
        ? 'idle'
        : liveState;
  const buckets = useMemo(
    () =>
      monitors.flatMap((m) =>
        day === null
          ? m.dailyRollups
          : m.dailyRollups.filter((b) => b.bucketStart === day),
      ),
    [day, monitors],
  );
  const uptime = computeTimeWeightedUptimePct(buckets);
  const affected = useMemo(() => {
    if (day === null) return [];
    const byKey = new Map(monitors.map((m) => [m.key, m]));
    return affectedOn(rows, day, today).map((entry) => {
      const bucket = byKey
        .get(entry.key)
        ?.dailyRollups.find((b) => b.bucketStart === day);
      return bucket
        ? {
            ...entry,
            detail: `${formatDurationSeconds(bucket.seconds[entry.state])} ${entry.state.toLowerCase()}`,
          }
        : entry;
    });
  }, [day, monitors, rows, today]);
  const medianLatency = median(
    day === null
      ? active.flatMap((m) =>
          m.latestLatencyMs === null ? [] : [m.latestLatencyMs],
        )
      : buckets.flatMap((b) => (b.latencyAvg === null ? [] : [b.latencyAvg])),
  );

  // Three failures confirm an outage, so a first check that fails is shown before that.
  const unanswered =
    liveState === 'idle'
      ? active.find((m) => m.recentChecks[0]?.status === 'DOWN')
      : undefined;

  const leadGroup = down.length > 0 ? down : degraded;
  const headline =
    lead === undefined
      ? monitors.length === 0
        ? 'What should Koru\u00a0watch?'
        : liveState === 'up'
          ? 'Everything is\u00a0up'
          : unanswered
            ? 'The first check failed'
            : 'Waiting for the first check'
      : leadGroup.length === 1
        ? `${lead.name.replace(/\s*\([^)]*\)$/, '')} is\u00a0${liveState}`
        : `${leadGroup.length} monitors are\u00a0${liveState}`;

  return (
    <section
      aria-label="Current status"
      className="overview-hero"
      data-state={state}
      data-wall={props.isWall || undefined}
    >
      <KoruSpiral
        rows={rows}
        state={state}
        today={today}
        selectedDay={day}
        highlight={props.highlight}
        onSelectDay={props.onSelectDay}
      />
      <div className="overview-copy">
        {day !== null ? (
          <PastDay
            day={day}
            today={today}
            state={state}
            affected={affected}
            onSelectDay={props.onSelectDay}
            onInspect={props.onInspect}
          />
        ) : props.connectionLost ? (
          <>
            <h1>Connection{'\u00a0'}lost</h1>
            <p>
              Koru is not responding. Last update{' '}
              {formatUtcTimestamp(props.nowEpoch)}.
            </p>
          </>
        ) : (
          <>
            <h1>{headline}</h1>
            {lead !== undefined ? (
              <>
                <p>
                  {lead.lastDiagnostic ?? lead.lastErrorCode ?? lead.health}
                  {lead.lastTransitionAt !== null ? (
                    <span
                      title={`Since ${formatUtcTimestamp(lead.lastTransitionAt)}`}
                      className="ml-2 whitespace-nowrap tabular-nums text-white"
                    >
                      {formatDurationSeconds(
                        props.nowEpoch - lead.lastTransitionAt,
                      )}
                    </span>
                  ) : null}
                </p>
                {props.isWall ? null : (
                  <div className="mt-6 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => props.onInspect(lead.key)}
                      className="btn-tactile inline-flex h-9 items-center gap-1.5 rounded-[6px] bg-[#EDEDEF] px-3.5 text-[13px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                    >
                      Inspect
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => props.onRunCheck(lead.key)}
                      className="btn-tactile inline-flex h-9 items-center gap-1.5 rounded-[6px] border border-white/20 bg-white/[0.06] px-3.5 text-[13px] font-medium text-[#EDEDEF] hover:border-white/35 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                    >
                      <Play className="h-3 w-3" />
                      Run check
                    </button>
                    {issues.length > 1 ? (
                      <button
                        type="button"
                        onClick={props.onShowIssues}
                        className="pressable h-9 rounded-[6px] px-2 text-[13px] text-[#B4B8BF] hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                      >
                        {issues.length - 1} more{' '}
                        {issues.length === 2 ? 'issue' : 'issues'}
                      </button>
                    ) : null}
                  </div>
                )}
              </>
            ) : monitors.length === 0 ? (
              <>
                <p>
                  {props.isWall
                    ? 'The koru wakes up with your first monitor.'
                    : 'Paste an address and press Enter. The koru wakes up with the first successful check.'}
                </p>
                {props.isWall ? null : <FirstMonitor />}
              </>
            ) : (
              <>
                <p>
                  {liveState === 'up'
                    ? `${upCount} of ${monitors.length} monitors are up.`
                    : unanswered
                      ? `${unanswered.name}: ${unanswered.lastDiagnostic ?? unanswered.lastErrorCode ?? 'no answer'}. ${
                          isRedirect(unanswered)
                            ? 'This address leads to another one, so use the final address.'
                            : 'Koru checks again before it calls this an outage.'
                        }`
                      : active.some((m) => m.recentChecks.length > 0)
                        ? 'The first check passed. One more confirms it.'
                        : 'The result appears here in a moment.'}
                </p>
                {unanswered?.source === 'ui' && !props.isWall ? (
                  <button
                    type="button"
                    onClick={() => props.onEdit(unanswered.key)}
                    className="btn-tactile mt-6 inline-flex h-9 items-center rounded-[6px] bg-[#EDEDEF] px-3.5 text-[13px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                  >
                    Edit monitor
                  </button>
                ) : null}
              </>
            )}
          </>
        )}
        {monitors.length === 0 ||
        (props.connectionLost && day === null) ? null : (
          <dl className="overview-figures">
            <div>
              <dt>{day === null ? '90d uptime' : 'Uptime that day'}</dt>
              <dd>{formatUptimePct(uptime)}</dd>
            </div>
            <div>
              <dt>{day === null ? 'Up now' : 'Affected'}</dt>
              <dd>
                {day === null ? upCount : affected.length}
                <small> / {monitors.length}</small>
              </dd>
            </div>
            <div>
              <dt>Median latency</dt>
              <dd>{formatLatencyMs(medianLatency)}</dd>
            </div>
          </dl>
        )}
      </div>
      {props.isWall ? (
        issues.length > 1 && day === null && !props.connectionLost ? (
          <ul className="wall-issues">
            {issues.slice(1, 6).map((m) => (
              <li key={m.key}>
                <StatusDot state={m.health} />
                <span className="truncate">{m.name}</span>
                <span className="text-[#8A8F98] tabular-nums">
                  {m.lastTransitionAt === null
                    ? ''
                    : formatDurationSeconds(
                        props.nowEpoch - m.lastTransitionAt,
                      )}
                </span>
              </li>
            ))}
          </ul>
        ) : null
      ) : (
        <button
          type="button"
          aria-label="Open wall display"
          title="Wall display (F)"
          onClick={props.onOpenWall}
          className="koru-wall-button pressable"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      )}
    </section>
  );
}
