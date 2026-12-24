// Renders the monitors overview: current state in words, key figures, and the 90-day spiral.
import { ArrowRight, Play } from 'lucide-react';
import { useMemo } from 'react';
import {
  computeTimeWeightedUptimePct,
  formatDurationSeconds,
  formatLatencyMs,
  formatUptimePct,
  formatUtcTimestamp,
} from './formatters.ts';
import { KoruSpiral, startOfUtcDay } from './koru-spiral.tsx';
import type { ClientMonitor } from './types.ts';

function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const upper = sorted[Math.floor(sorted.length / 2)];
  const lower = sorted[Math.floor((sorted.length - 1) / 2)];
  return upper === undefined || lower === undefined
    ? null
    : (upper + lower) / 2;
}

export function OverviewHero(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly nowEpoch: number;
  readonly selectedDay: number | null;
  readonly onSelectDay: (bucketStart: number) => void;
  readonly onInspect: (key: string) => void;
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
  const state =
    down.length > 0
      ? 'down'
      : degraded.length > 0
        ? 'degraded'
        : upCount > 0
          ? 'up'
          : 'idle';

  const uptime = useMemo(
    () => computeTimeWeightedUptimePct(monitors.flatMap((m) => m.dailyRollups)),
    [monitors],
  );
  const medianLatency = median(
    active.flatMap((m) =>
      m.latestLatencyMs === null ? [] : [m.latestLatencyMs],
    ),
  );

  const leadGroup = down.length > 0 ? down : degraded;
  const headline =
    lead === undefined
      ? state === 'up'
        ? 'Everything is up'
        : 'Waiting for the first checks'
      : leadGroup.length === 1
        ? `${lead.name.replace(/\s*\([^)]*\)$/, '')} is ${state}`
        : `${leadGroup.length} monitors are ${state}`;

  return (
    <section
      aria-label="Current status"
      className="overview-hero"
      data-state={state}
    >
      <div className="overview-copy">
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
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => props.onInspect(lead.key)}
                className="btn-tactile inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-[#EDEDEF] px-3 text-[13px] font-medium text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
              >
                Inspect
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => props.onRunCheck(lead.key)}
                className="btn-tactile inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/20 bg-white/[0.06] px-3 text-[13px] font-medium text-[#EDEDEF] hover:border-white/35 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
              >
                <Play className="h-3 w-3" />
                Run check
              </button>
              {issues.length > 1 ? (
                <button
                  type="button"
                  onClick={props.onShowIssues}
                  className="pressable h-8 rounded-[5px] px-2 text-[13px] text-[#B4B8BF] hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-white/60"
                >
                  {issues.length - 1} more{' '}
                  {issues.length === 2 ? 'issue' : 'issues'}
                </button>
              ) : null}
            </div>
          </>
        ) : (
          <p>
            {state === 'up'
              ? `${upCount} of ${monitors.length} monitors are up.`
              : 'Results appear here as soon as a check completes.'}
          </p>
        )}

        <dl className="overview-figures">
          <div>
            <dt>90d uptime</dt>
            <dd>{formatUptimePct(uptime)}</dd>
          </div>
          <div>
            <dt>Up now</dt>
            <dd>
              {upCount}
              <small> / {monitors.length}</small>
            </dd>
          </div>
          <div>
            <dt>Median latency</dt>
            <dd>{formatLatencyMs(medianLatency)}</dd>
          </div>
        </dl>
      </div>
      <KoruSpiral
        monitors={monitors}
        today={startOfUtcDay(props.nowEpoch)}
        selectedDay={props.selectedDay}
        onSelectDay={props.onSelectDay}
      />
    </section>
  );
}
