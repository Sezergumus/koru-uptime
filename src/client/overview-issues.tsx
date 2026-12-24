// Renders the monitors that need attention, sized by severity, and shows each recovery before it leaves.
import { ArrowUpRight } from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import {
  formatDurationSeconds,
  formatLatencyMs,
  formatRelativeTime,
  formatUtcTimestamp,
} from './formatters.ts';
import { MiniLatency } from './mini-latency.tsx';
import { StatusDot } from './status-dot.tsx';
import type { ClientIncident, ClientMonitor } from './types.ts';

const RECOVERED_MS = 6500;
const MAX_PER_COLUMN = 4;
const RUNWAY_DAYS = 30;

type IssueHealth = 'DOWN' | 'DEGRADED';
type Recovered = {
  readonly key: string;
  readonly was: IssueHealth;
  readonly afterSeconds: number | null;
  readonly endsAt: number;
};

const issueOf = (monitor: ClientMonitor | undefined): IssueHealth | null =>
  monitor?.mode === 'ACTIVE' &&
  (monitor.health === 'DOWN' || monitor.health === 'DEGRADED')
    ? monitor.health
    : null;

// Compares while rendering, so a recovering card keeps its element and can change color in place.
function useRecovered(monitors: readonly ClientMonitor[]) {
  const [previous, setPrevious] = useState(monitors);
  const [recovered, setRecovered] = useState<readonly Recovered[]>([]);

  if (previous !== monitors) {
    const before = new Map(previous.map((m) => [m.key, m]));
    const isUp = new Set(
      monitors
        .filter((m) => m.mode === 'ACTIVE' && m.health === 'UP')
        .map((m) => m.key),
    );
    const fresh = monitors.flatMap((m): Recovered[] => {
      const old = before.get(m.key);
      const was = issueOf(old);
      if (!was || !isUp.has(m.key)) return [];
      const since = old?.lastTransitionAt ?? null;
      return [
        {
          key: m.key,
          was,
          afterSeconds:
            since === null || m.lastTransitionAt === null
              ? null
              : m.lastTransitionAt - since,
          endsAt: Date.now() + RECOVERED_MS,
        },
      ];
    });
    setPrevious(monitors);
    if (fresh.length > 0 || recovered.some((r) => !isUp.has(r.key))) {
      setRecovered([...recovered.filter((r) => isUp.has(r.key)), ...fresh]);
    }
  }

  useEffect(() => {
    if (recovered.length === 0) return;
    const next = Math.min(...recovered.map((r) => r.endsAt));
    const timer = window.setTimeout(
      () => setRecovered((all) => all.filter((r) => r.endsAt > next)),
      Math.max(0, next - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [recovered]);

  return recovered;
}

function CheckStrip(props: { readonly monitor: ClientMonitor }) {
  const checks = props.monitor.recentChecks.slice(0, 30).reverse();
  if (checks.length === 0) return null;
  const failed = checks.filter((c) => c.status === 'DOWN').length;
  return (
    <span className="issue-evidence">
      <span className="issue-ticks">
        {checks.map((check) => (
          <i
            key={check.id}
            data-status={check.status.toLowerCase()}
            title={`${formatUtcTimestamp(check.checkedAt)}: ${check.status.toLowerCase()}`}
          />
        ))}
      </span>
      <span className="issue-caption">
        {failed} of the last {checks.length} checks failed
      </span>
    </span>
  );
}

function CertificateRunway(props: { readonly days: number }) {
  return (
    <span className="issue-evidence">
      <span className="issue-ticks" data-size="small">
        {Array.from({ length: RUNWAY_DAYS }, (_, day) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the ticks are a fixed scale of days.
            key={day}
            data-status={day < props.days ? 'degraded' : 'none'}
          />
        ))}
      </span>
    </span>
  );
}

function IssueCard(props: {
  readonly monitor: ClientMonitor;
  readonly recovered: Recovered | undefined;
  readonly nowEpoch: number;
  readonly onInspect: (key: string) => void;
  readonly onPoint: (keys: readonly string[] | null) => void;
}) {
  const { monitor, recovered } = props;
  const lasted =
    monitor.lastTransitionAt === null
      ? null
      : formatDurationSeconds(props.nowEpoch - monitor.lastTransitionAt);
  const days =
    monitor.health === 'DEGRADED' && monitor.config.type === 'SSL'
      ? monitor.daysRemaining
      : undefined;
  const usual = monitor.thirtyDayP95Ms;
  const isSlow =
    monitor.health === 'DEGRADED' &&
    days === undefined &&
    usual !== null &&
    monitor.latestLatencyMs !== null &&
    monitor.latestLatencyMs > usual;

  let headline = lasted ?? monitor.health.toLowerCase();
  let detail: string = monitor.lastDiagnostic ?? monitor.lastErrorCode ?? '';
  if (recovered) {
    headline = 'Recovered';
    detail =
      recovered.afterSeconds === null
        ? 'Back to normal'
        : `After ${formatDurationSeconds(recovered.afterSeconds)}`;
  } else if (days !== undefined) {
    headline =
      days < 1
        ? 'Less than a day left'
        : `${days} ${days === 1 ? 'day' : 'days'} left`;
    detail = 'until the TLS certificate expires';
  } else if (isSlow) {
    headline = formatLatencyMs(monitor.latestLatencyMs);
    detail = `Usually up to ${formatLatencyMs(usual)}${lasted ? `, slow for ${lasted}` : ''}`;
  }

  const state = recovered ? 'UP' : monitor.health;
  return (
    <button
      type="button"
      data-state={state.toLowerCase()}
      data-severity={(recovered?.was ?? monitor.health).toLowerCase()}
      data-recovered={recovered ? '' : undefined}
      className="overview-issue"
      onClick={() => props.onInspect(monitor.key)}
      onPointerEnter={() => props.onPoint([monitor.key])}
      onPointerLeave={() => props.onPoint(null)}
      onFocus={() => props.onPoint([monitor.key])}
      onBlur={() => props.onPoint(null)}
    >
      <span className="flex items-center gap-2.5">
        <StatusDot state={state} pulse={state === 'DOWN'} />
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
          {monitor.name}
        </span>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-[#B4B8BF]" />
      </span>
      <span
        className="overview-issue-time"
        title={
          monitor.lastTransitionAt === null
            ? undefined
            : `Since ${formatUtcTimestamp(monitor.lastTransitionAt)}`
        }
      >
        {headline}
      </span>
      <span className="block text-[13px] text-[#B4B8BF]">{detail}</span>
      {(recovered?.was ?? monitor.health) === 'DOWN' ? (
        <CheckStrip monitor={monitor} />
      ) : recovered ? null : days !== undefined ? (
        <CertificateRunway days={days} />
      ) : (
        <MiniLatency
          buckets={monitor.hourlyRollups}
          state={monitor.health}
          reference={isSlow ? usual : null}
          className="overview-issue-chart"
        />
      )}
    </button>
  );
}

// With nothing wrong, one line says how long that has been true and what comes next.
function AllQuiet(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly incidents: readonly ClientIncident[];
  readonly nowEpoch: number;
  readonly onInspect: (key: string) => void;
}) {
  const active = props.monitors.filter((m) => m.mode === 'ACTIVE');
  if (!active.some((m) => m.health === 'UP')) return null;
  const ends = props.incidents.flatMap((i) =>
    i.resolvedAt === null ? [] : [i.resolvedAt],
  );
  const starts = active.flatMap((m) =>
    m.observedSince === null ? [] : [m.observedSince],
  );
  const lastEnd = ends.length > 0 ? Math.max(...ends) : null;
  const since = lastEnd ?? (starts.length > 0 ? Math.min(...starts) : null);
  if (since === null) return null;
  const days = Math.floor((props.nowEpoch - since) / 86_400);
  const quiet =
    days >= 1
      ? `${days} ${days === 1 ? 'day' : 'days'} without an outage`
      : lastEnd === null
        ? 'No outages so far'
        : `Last outage ended ${formatRelativeTime(lastEnd, props.nowEpoch)}`;
  const next = active
    .filter((m) => m.config.type === 'SSL' && m.daysRemaining !== undefined)
    .sort((a, b) => (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0))[0];
  return (
    <section className="overview-quiet" aria-label="No open issues">
      <h2>{quiet}</h2>
      {next ? (
        <button type="button" onClick={() => props.onInspect(next.key)}>
          Next certificate expires in {next.daysRemaining}{' '}
          {next.daysRemaining === 1 ? 'day' : 'days'}
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </section>
  );
}

export const OverviewIssues = memo(function OverviewIssues(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly incidents: readonly ClientIncident[];
  readonly nowEpoch: number;
  readonly onInspect: (key: string) => void;
  readonly onPoint: (keys: readonly string[] | null) => void;
  readonly onShowAll: () => void;
}) {
  const { monitors } = props;
  const recovered = new Map(useRecovered(monitors).map((r) => [r.key, r]));
  const columns = (['DOWN', 'DEGRADED'] as const).flatMap((severity) => {
    const found = monitors.filter(
      (m) => (recovered.get(m.key)?.was ?? issueOf(m)) === severity,
    );
    return found.length > 0 ? [{ severity, found }] : [];
  });

  if (columns.length === 0) {
    return (
      <AllQuiet
        monitors={monitors}
        incidents={props.incidents}
        nowEpoch={props.nowEpoch}
        onInspect={props.onInspect}
      />
    );
  }

  const hidden = columns.reduce(
    (sum, c) => sum + Math.max(0, c.found.length - MAX_PER_COLUMN),
    0,
  );
  const hasOpen = monitors.some((m) => issueOf(m) !== null);
  return (
    <section id="needs-attention" aria-label="Needs attention">
      <div className="overview-section-title">
        <h2>{hasOpen ? 'Needs attention' : 'Back to normal'}</h2>
        {hidden > 0 ? (
          <button
            type="button"
            onClick={props.onShowAll}
            className="pressable rounded-[4px] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            {hidden} more
          </button>
        ) : null}
      </div>
      <div
        className="overview-issues"
        data-mixed={columns.length > 1 ? '' : undefined}
      >
        {columns.map(({ severity, found }) => (
          <div key={severity} className="overview-issue-column">
            {found.slice(0, MAX_PER_COLUMN).map((monitor) => (
              <IssueCard
                key={monitor.key}
                monitor={monitor}
                recovered={recovered.get(monitor.key)}
                nowEpoch={props.nowEpoch}
                onInspect={props.onInspect}
                onPoint={props.onPoint}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
});
