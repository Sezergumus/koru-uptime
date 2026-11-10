// Provides time-weighted uptime math, tabular formatters, YAML/CLI generators, and public status sanitization.
import type { CoverageKind, Retention } from '../shared/rollupTypes.ts';
import type {
  ClientIncident,
  ClientMonitor,
  ClientMonitorConfig,
  DailySummaryBucket,
  PublicIncidentSummary,
  PublicMonitorSummary,
  PublicStatusSnapshot,
} from './types.ts';

export function computeBucketUptimePct(
  seconds: Readonly<Record<CoverageKind, number>>,
): number | null {
  const denominator = seconds.UP + seconds.DEGRADED + seconds.DOWN;
  if (denominator <= 0) {
    return null;
  }
  return (seconds.UP / denominator) * 100;
}

export function computeTimeWeightedUptimePct(
  buckets: readonly {
    readonly seconds: Readonly<Record<CoverageKind, number>>;
  }[],
): number | null {
  let upSeconds = 0;
  let observedHealthSeconds = 0;
  for (const bucket of buckets) {
    upSeconds += bucket.seconds.UP;
    observedHealthSeconds +=
      bucket.seconds.UP + bucket.seconds.DEGRADED + bucket.seconds.DOWN;
  }
  if (observedHealthSeconds <= 0) {
    return null;
  }
  return (upSeconds / observedHealthSeconds) * 100;
}

export function computeDegradedSharePct(
  buckets: readonly {
    readonly seconds: Readonly<Record<CoverageKind, number>>;
  }[],
): number | null {
  let degradedSeconds = 0;
  let observedHealthSeconds = 0;
  for (const bucket of buckets) {
    degradedSeconds += bucket.seconds.DEGRADED;
    observedHealthSeconds +=
      bucket.seconds.UP + bucket.seconds.DEGRADED + bucket.seconds.DOWN;
  }
  if (observedHealthSeconds <= 0) {
    return null;
  }
  return (degradedSeconds / observedHealthSeconds) * 100;
}

export function computeCoverageGapSeconds(
  buckets: readonly {
    readonly seconds: Readonly<Record<CoverageKind, number>>;
  }[],
): number {
  let gap = 0;
  for (const bucket of buckets) {
    gap +=
      bucket.seconds.UNKNOWN +
      bucket.seconds.UNOBSERVED +
      bucket.seconds.PAUSED +
      bucket.seconds.MAINTENANCE +
      bucket.seconds.ARCHIVED;
  }
  return gap;
}

export function classifyDailyBucketState(
  bucket: DailySummaryBucket,
): 'UP' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE' | 'UNOBSERVED' {
  if (bucket.seconds.DOWN > 0) {
    return 'DOWN';
  }
  if (bucket.seconds.DEGRADED > 0) {
    return 'DEGRADED';
  }
  if (bucket.seconds.UP > 0) {
    return 'UP';
  }
  if (bucket.seconds.MAINTENANCE > 0) {
    return 'MAINTENANCE';
  }
  return 'UNOBSERVED';
}

export function formatUptimePct(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) {
    return '—';
  }
  return `${pct.toFixed(2)}%`;
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  if (ms < 10) {
    return `${ms.toFixed(1)}ms`;
  }
  return `${Math.round(ms)}ms`;
}

export function formatRelativeTime(
  epochSeconds: number | null,
  nowEpochSeconds: number,
): string {
  if (epochSeconds === null) {
    return 'never';
  }
  const delta = Math.max(0, Math.floor(nowEpochSeconds - epochSeconds));
  if (delta < 5) {
    return 'just now';
  }
  if (delta < 60) {
    return `${delta}s ago`;
  }
  const minutes = Math.floor(delta / 60);
  if (minutes < 60) {
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatUtcTimestamp(epochSeconds: number | null): string {
  if (epochSeconds === null) {
    return 'No timestamp recorded';
  }
  const iso = new Date(epochSeconds * 1000).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

export function formatUtcDateShort(epochSeconds: number): string {
  const iso = new Date(epochSeconds * 1000).toISOString();
  return `${iso.slice(0, 10)} UTC`;
}

export function formatDurationSeconds(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  if (clamped < 60) {
    return `${clamped}s`;
  }
  const minutes = Math.floor(clamped / 60);
  const remSeconds = clamped % 60;
  if (minutes < 60) {
    return remSeconds > 0 ? `${minutes}m ${remSeconds}s` : `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  if (hours < 24) {
    return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function formatMonitorTarget(config: ClientMonitorConfig): string {
  switch (config.type) {
    case 'HTTP':
      return config.url;
    case 'TCP':
      return `${config.host}:${config.port}`;
    case 'DNS':
      return `${config.host} (${config.record})`;
    case 'SSL':
      return `${config.host}:${config.port}`;
    case 'HEARTBEAT':
      return `every ${formatDurationSeconds(config.expectedEverySeconds)} (+${formatDurationSeconds(config.graceSeconds)} grace)`;
  }
}

export function formatCleanTarget(config: ClientMonitorConfig): string {
  switch (config.type) {
    case 'HTTP':
      return config.url.replace(/^https?:\/\//i, '');
    case 'TCP':
      return `${config.host}:${config.port}`;
    case 'DNS':
      return `${config.host} · ${config.record}${config.expectedAddress ? ` → ${config.expectedAddress}` : ''}`;
    case 'SSL':
      return `${config.host}:${config.port}`;
    case 'HEARTBEAT':
      return `every ${formatDurationSeconds(config.expectedEverySeconds)}`;
  }
}

export function formatMonitorAssertion(config: ClientMonitorConfig): string {
  switch (config.type) {
    case 'HTTP': {
      const statusPart =
        config.expectedStatus !== undefined
          ? `status == ${config.expectedStatus}`
          : 'status 200..299';
      const bodyPart =
        config.contains !== undefined
          ? ` · body contains "${config.contains}"`
          : '';
      return `${statusPart}${bodyPart} · timeout ${config.timeoutMs}ms`;
    }
    case 'TCP':
      return `TCP socket connect · timeout ${config.timeoutMs}ms`;
    case 'DNS': {
      const expectPart =
        config.expectedAddress !== undefined
          ? ` · expect ${config.expectedAddress}`
          : '';
      const resolverPart =
        config.server !== undefined ? ` via ${config.server}` : '';
      return `${config.record} record${expectPart}${resolverPart} · timeout ${config.timeoutMs}ms`;
    }
    case 'SSL':
      return `Verified TLS chain · warn ≤ ${config.warnDays}d · timeout ${config.timeoutMs}ms`;
    case 'HEARTBEAT':
      return `POST heartbeat every ${config.expectedEverySeconds}s · grace ${config.graceSeconds}s`;
  }
}

export function toKoruYamlSnippet(monitor: ClientMonitor): string {
  const lines: string[] = [
    `  - key: ${monitor.key}`,
    `    name: ${JSON.stringify(monitor.name)}`,
    `    type: ${monitor.config.type}`,
  ];
  switch (monitor.config.type) {
    case 'HTTP':
      lines.push(`    url: ${monitor.config.url}`);
      if (monitor.config.expectedStatus !== undefined) {
        lines.push(`    expected_status: ${monitor.config.expectedStatus}`);
      }
      if (monitor.config.contains !== undefined) {
        lines.push(`    contains: ${JSON.stringify(monitor.config.contains)}`);
      }
      lines.push(`    timeout_ms: ${monitor.config.timeoutMs}`);
      break;
    case 'TCP':
      lines.push(`    host: ${monitor.config.host}`);
      lines.push(`    port: ${monitor.config.port}`);
      lines.push(`    timeout_ms: ${monitor.config.timeoutMs}`);
      break;
    case 'DNS':
      lines.push(`    host: ${monitor.config.host}`);
      lines.push(`    record: ${monitor.config.record}`);
      if (monitor.config.expectedAddress !== undefined) {
        lines.push(`    expected_address: ${monitor.config.expectedAddress}`);
      }
      if (monitor.config.server !== undefined) {
        lines.push(`    server: ${monitor.config.server}`);
      }
      lines.push(`    timeout_ms: ${monitor.config.timeoutMs}`);
      break;
    case 'SSL':
      lines.push(`    host: ${monitor.config.host}`);
      lines.push(`    port: ${monitor.config.port}`);
      lines.push(`    warn_days: ${monitor.config.warnDays}`);
      lines.push(`    timeout_ms: ${monitor.config.timeoutMs}`);
      break;
    case 'HEARTBEAT':
      lines.push(
        `    expected_every_seconds: ${monitor.config.expectedEverySeconds}`,
      );
      lines.push(`    grace_seconds: ${monitor.config.graceSeconds}`);
      break;
  }
  lines.push(`    interval_seconds: ${monitor.intervalSeconds}`);
  lines.push(`    failure_threshold: ${monitor.failureThreshold}`);
  lines.push(`    recovery_threshold: ${monitor.recoveryThreshold}`);
  return lines.join('\n');
}

export function toFullKoruYaml(
  monitors: readonly ClientMonitor[],
  retention: Retention,
): string {
  const activeMonitors = monitors.filter((m) => m.mode !== 'ARCHIVED');
  const header = [
    'version: 1',
    'defaults:',
    '  interval_seconds: 60',
    '  timeout_ms: 10000',
    '  failure_threshold: 3',
    '  recovery_threshold: 2',
    'retention:',
    `  raw_hours: ${retention.rawHours}`,
    `  hourly_days: ${retention.hourlyDays}`,
    `  daily_days: ${retention.dailyDays}`,
    'monitors:',
  ];
  const body = activeMonitors.map((monitor) => toKoruYamlSnippet(monitor));
  return [...header, ...body].join('\n');
}

export function toKoruCheckCommand(monitor: ClientMonitor): string | null {
  switch (monitor.config.type) {
    case 'HTTP': {
      const parts = ['koru check', monitor.config.url];
      if (monitor.config.expectedStatus !== undefined) {
        parts.push(`--status ${monitor.config.expectedStatus}`);
      }
      if (monitor.config.contains !== undefined) {
        parts.push(`--contains ${JSON.stringify(monitor.config.contains)}`);
      }
      if (monitor.config.timeoutMs !== 10000) {
        parts.push(`--timeout ${monitor.config.timeoutMs}`);
      }
      parts.push('--json');
      return parts.join(' ');
    }
    case 'TCP':
      return `koru check tcp://${monitor.config.host}:${monitor.config.port} --timeout ${monitor.config.timeoutMs} --json`;
    case 'DNS': {
      const parts = [
        `koru check dns://${monitor.config.host}`,
        `--record ${monitor.config.record}`,
      ];
      if (monitor.config.expectedAddress !== undefined) {
        parts.push(`--expect ${monitor.config.expectedAddress}`);
      }
      if (monitor.config.server !== undefined) {
        parts.push(`--server ${monitor.config.server}`);
      }
      parts.push('--json');
      return parts.join(' ');
    }
    case 'SSL':
      return `koru check ssl://${monitor.config.host}:${monitor.config.port} --warn-days ${monitor.config.warnDays} --json`;
    case 'HEARTBEAT':
      return null;
  }
}

export function toHeartbeatCurlSnippet(
  monitor: ClientMonitor,
  baseUrl = 'https://status.internal.example.com',
): { readonly pingCommand: string; readonly failCommand: string } | null {
  if (monitor.config.type !== 'HEARTBEAT') {
    return null;
  }
  const token = monitor.config.tokenPreview;
  return {
    pingCommand: `curl -fsS -m 10 --retry 3 -X POST ${baseUrl}/api/heartbeat/${token}`,
    failCommand: `curl -fsS -m 10 -X POST ${baseUrl}/api/heartbeat/${token}/fail`,
  };
}

export function toPublicStatusSnapshot(
  monitors: readonly ClientMonitor[],
  incidents: readonly ClientIncident[],
  nowEpochSeconds: number,
): PublicStatusSnapshot {
  const publishedMonitors = monitors.filter(
    (m) => m.publishedOnStatusPage && m.mode !== 'ARCHIVED',
  );
  const publishedKeys = new Set(publishedMonitors.map((m) => m.key));

  const publicMonitors: PublicMonitorSummary[] = publishedMonitors.map((m) => {
    const state: PublicMonitorSummary['state'] =
      m.mode === 'MAINTENANCE'
        ? 'MAINTENANCE'
        : m.mode === 'PAUSED'
          ? 'UNKNOWN'
          : m.health;

    return {
      key: m.key,
      name: m.name,
      project: m.project,
      group: m.group,
      protocol: m.config.type,
      state,
      ninetyDayUptimePct: computeTimeWeightedUptimePct(m.dailyRollups),
      dailyStates: m.dailyRollups.map((bucket) => ({
        bucketStart: bucket.bucketStart,
        state: classifyDailyBucketState(bucket),
        uptimePct: computeBucketUptimePct(bucket.seconds),
      })),
    };
  });

  const hasDown = publicMonitors.some((m) => m.state === 'DOWN');
  const hasDegraded = publicMonitors.some((m) => m.state === 'DEGRADED');
  const hasMaintenance = publicMonitors.some((m) => m.state === 'MAINTENANCE');

  let overallState: PublicStatusSnapshot['overallState'] = 'OPERATIONAL';
  let headline = 'All systems operational';
  if (hasDown) {
    overallState = 'OUTAGE';
    headline = 'Active service disruption detected';
  } else if (hasDegraded) {
    overallState = 'DEGRADED';
    headline = 'Partial system degradation';
  } else if (hasMaintenance) {
    overallState = 'MAINTENANCE';
    headline = 'Scheduled maintenance in progress';
  }

  const publicIncidents: PublicIncidentSummary[] = incidents
    .filter((inc) => publishedKeys.has(inc.monitorKey))
    .map((inc) => ({
      id: inc.id,
      monitorKey: inc.monitorKey,
      monitorName: inc.monitorName,
      confirmedAt: inc.confirmedAt,
      resolvedAt: inc.resolvedAt,
      resolutionReason: inc.resolutionReason,
      publicNote:
        inc.resolvedAt === null
          ? 'Automated health checks confirmed an ongoing service disruption.'
          : `Resolved (${inc.resolutionReason ?? 'recovered'}) after ${formatDurationSeconds(inc.resolvedAt - inc.confirmedAt)}.`,
    }));

  return {
    generatedAt: nowEpochSeconds,
    overallState,
    headline,
    monitors: publicMonitors,
    incidents: publicIncidents,
  };
}
