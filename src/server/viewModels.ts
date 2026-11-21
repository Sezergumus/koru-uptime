// Builds private workspace and strictly sanitized public status payloads from storage.
import type { KoruDatabase } from '../core/db.ts';
import type { MonitoringEngine } from '../core/engine.ts';
import type { CoverageKind, Retention, Rollup } from '../shared/rollupTypes.ts';
import type {
  MonitorHealth,
  ResolutionReason,
  StoredChannel,
  StoredCheck,
  StoredIncident,
  StoredMonitor,
  StoredOutboxEntry,
} from '../shared/storageTypes.ts';
import type { AnyErrorCode } from '../shared/types.ts';

function diagnosticForCheck(check: StoredCheck): string | undefined {
  const r = check.result;
  if (r.status === 'UP') {
    if (r.statusCode !== undefined) return `HTTP ${r.statusCode} OK`;
    if (r.daysRemaining !== undefined)
      return `Certificate valid (${r.daysRemaining}d remaining)`;
    return undefined;
  }
  switch (r.errorCode) {
    case 'TIMEOUT':
      return 'Probe timed out before receiving a response';
    case 'CONNECTION_REFUSED':
      return 'Connection refused by remote host';
    case 'NETWORK_ERROR':
      return 'Network transport error';
    case 'DNS_ERROR':
      return 'DNS lookup failed';
    case 'DNS_MISMATCH':
      return 'DNS answer did not include expected address';
    case 'TLS_ERROR':
      return 'TLS handshake or certificate trust verification failed';
    case 'CERTIFICATE_EXPIRING':
      return r.daysRemaining !== undefined
        ? `TLS certificate expires in ${r.daysRemaining}d`
        : 'TLS certificate expiring soon';
    case 'HTTP_STATUS':
      return r.statusCode !== undefined
        ? `Unexpected HTTP status ${r.statusCode}`
        : 'Unexpected HTTP status';
    case 'BODY_MISMATCH':
      return 'Response body did not contain expected text';
    case 'BODY_TOO_LARGE':
      return 'Response body exceeded 1 MiB limit';
    case 'INVALID_TARGET':
      return 'Target configuration is invalid';
    case 'HEARTBEAT_MISSED':
      return 'Heartbeat deadline elapsed without a pulse';
    case 'HEARTBEAT_FAILED_SIGNAL':
      return 'Caller reported an explicit heartbeat failure';
  }
}

function toDailyBucket(rollup: Rollup) {
  const latencyAvg =
    rollup.latencyCount > 0 ? rollup.latencySum / rollup.latencyCount : null;
  return {
    bucketStart: rollup.bucketStart,
    counts: rollup.counts,
    seconds: rollup.seconds,
    latencyMin: rollup.latencyMin,
    latencyMax: rollup.latencyMax,
    latencyAvg,
    p95: rollup.p95,
    p95Approximate: true as const,
    incidentCount: rollup.counts.DOWN > 0 ? 1 : 0,
  };
}

function toHourlyBucket(rollup: Rollup) {
  const avgMs =
    rollup.latencyCount > 0 ? rollup.latencySum / rollup.latencyCount : null;
  return {
    bucketStart: rollup.bucketStart,
    counts: rollup.counts,
    seconds: rollup.seconds,
    avgMs,
    p95: rollup.p95,
    p95Approximate: false as const,
  };
}

function computeBucketUptimePct(
  seconds: Readonly<Record<CoverageKind, number>>,
): number | null {
  const denom = seconds.UP + seconds.DEGRADED + seconds.DOWN;
  if (denom <= 0) return null;
  return (seconds.UP / denom) * 100;
}

function classifyDailyBucketState(
  seconds: Readonly<Record<CoverageKind, number>>,
): 'UP' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE' | 'UNOBSERVED' {
  if (seconds.DOWN > 0) return 'DOWN';
  if (seconds.DEGRADED > 0) return 'DEGRADED';
  if (seconds.UP > 0) return 'UP';
  if (seconds.MAINTENANCE > 0) return 'MAINTENANCE';
  return 'UNOBSERVED';
}

export function buildMonitorView(
  storage: KoruDatabase,
  monitor: StoredMonitor,
) {
  const state = storage.getState(monitor.key);
  const recentChecks = storage.listChecks(monitor.key, { limit: 40 });
  const dailyRollups = storage
    .listRollups(monitor.key, 'daily', { limit: 90 })
    .map(toDailyBucket);
  const hourlyRollups = storage
    .listRollups(monitor.key, 'hourly', { limit: 24 })
    .map(toHourlyBucket);
  const latest = recentChecks[0];
  const tokenInfo =
    monitor.config.type === 'HEARTBEAT'
      ? storage.getHeartbeatTokenInfo(monitor.key)
      : undefined;

  const clientConfig =
    monitor.config.type === 'HEARTBEAT'
      ? {
          type: 'HEARTBEAT' as const,
          expectedEverySeconds: monitor.config.expectedEverySeconds,
          graceSeconds: monitor.config.graceSeconds,
          tokenPreview: tokenInfo?.tokenPreview ?? 'khb_••••••••',
        }
      : monitor.config;

  const hourlyP95 = hourlyRollups.at(-1)?.p95 ?? null;
  const recent30Daily = dailyRollups.slice(-30);
  const thirtyDayP95Candidates = recent30Daily
    .map((d) => d.p95)
    .filter((v): v is number => v !== null);
  const thirtyDayP95Ms =
    thirtyDayP95Candidates.length > 0
      ? Math.max(...thirtyDayP95Candidates)
      : hourlyP95;

  return {
    id: monitor.id,
    key: monitor.key,
    name: monitor.name,
    project: monitor.project,
    group: monitor.group,
    source: monitor.source,
    config: clientConfig,
    mode: monitor.mode,
    health: (state?.health ?? 'UNKNOWN') as MonitorHealth,
    publishedOnStatusPage: monitor.publishedOnStatusPage,
    channels: monitor.channels,
    intervalSeconds: monitor.intervalSeconds,
    failureThreshold: monitor.failureThreshold,
    recoveryThreshold: monitor.recoveryThreshold,
    failureStreak: state?.failureStreak ?? 0,
    recoveryStreak: state?.recoveryStreak ?? 0,
    firstFailureAt: state?.firstFailureAt ?? null,
    lastCheckedAt: state?.lastCheckedAt ?? null,
    lastTransitionAt: state?.lastTransitionAt ?? null,
    observedSince: state?.observedSince ?? null,
    latestLatencyMs: latest?.result.latencyMs ?? null,
    hourlyP95Ms: hourlyP95,
    thirtyDayP95Ms,
    lastErrorCode:
      latest && 'errorCode' in latest.result
        ? (latest.result.errorCode as AnyErrorCode)
        : null,
    lastDiagnostic: latest ? (diagnosticForCheck(latest) ?? null) : null,
    ...(latest?.result.statusCode !== undefined
      ? { statusCode: latest.result.statusCode }
      : {}),
    ...(latest?.result.daysRemaining !== undefined
      ? { daysRemaining: latest.result.daysRemaining }
      : {}),
    dailyRollups,
    hourlyRollups,
    recentChecks: recentChecks.map((check) => ({
      id: check.id,
      checkedAt: check.result.checkedAt,
      latencyMs: check.result.latencyMs,
      status: check.result.status,
      ...('errorCode' in check.result
        ? { errorCode: check.result.errorCode }
        : {}),
      ...(diagnosticForCheck(check)
        ? { diagnostic: diagnosticForCheck(check) }
        : {}),
      ...(check.result.statusCode !== undefined
        ? { statusCode: check.result.statusCode }
        : {}),
      ...(check.result.daysRemaining !== undefined
        ? { daysRemaining: check.result.daysRemaining }
        : {}),
    })),
  };
}

export function buildAllMonitorViews(storage: KoruDatabase) {
  const monitors: StoredMonitor[] = [];
  for (let afterKey = ''; ; ) {
    const page = storage.listMonitors({
      includeArchived: false,
      afterKey,
      limit: 1000,
    });
    monitors.push(...page);
    const last = page.at(-1);
    if (!last || page.length < 1000) break;
    afterKey = last.key;
  }
  return monitors.map((m) => buildMonitorView(storage, m));
}

export function buildIncidentViews(storage: KoruDatabase) {
  const rows = storage.listAllIncidents({ limit: 150 });
  const monitorCache = new Map<string, StoredMonitor | undefined>();
  return rows.map((row) => {
    let monitor = monitorCache.get(row.monitorKey);
    if (!monitorCache.has(row.monitorKey)) {
      monitor = storage.getMonitor(row.monitorKey);
      monitorCache.set(row.monitorKey, monitor);
    }
    const events: {
      id: string;
      timestamp: number;
      kind: 'FIRST_FAILURE' | 'CONFIRMED_DOWN' | 'RESOLVED';
      title: string;
      detail: string;
    }[] = [
      {
        id: `${row.id}-first`,
        timestamp: row.firstFailureAt,
        kind: 'FIRST_FAILURE',
        title: 'Initial failure observed',
        detail: `First failure recorded for ${row.monitorKey}`,
      },
      {
        id: `${row.id}-confirmed`,
        timestamp: row.confirmedAt,
        kind: 'CONFIRMED_DOWN',
        title: 'Incident confirmed DOWN',
        detail: `Failure threshold reached for ${row.monitorKey}`,
      },
    ];
    if (row.resolvedAt !== null) {
      events.push({
        id: `${row.id}-resolved`,
        timestamp: row.resolvedAt,
        kind: 'RESOLVED',
        title: 'Incident resolved',
        detail: `Closed with reason: ${row.resolutionReason ?? 'recovered'}`,
      });
    }
    return {
      id: row.id,
      monitorId: row.monitorId,
      monitorKey: row.monitorKey,
      monitorName: row.monitorName,
      monitorType: row.monitorType,
      firstFailureAt: row.firstFailureAt,
      confirmedAt: row.confirmedAt,
      resolvedAt: row.resolvedAt,
      resolutionReason: row.resolutionReason,
      errorCode: 'HTTP_STATUS' as AnyErrorCode,
      summary:
        row.resolvedAt === null
          ? `${row.monitorName} is experiencing an ongoing outage.`
          : `${row.monitorName} recovered (${row.resolutionReason ?? 'recovered'}).`,
      failedAssertion: 'Confirmed threshold exceeded',
      failureThresholdUsed: monitor?.failureThreshold ?? 3,
      recoveryThresholdUsed: monitor?.recoveryThreshold ?? 2,
      notificationsSent: 0,
      events,
    };
  });
}

export function buildChannelView(
  storage: KoruDatabase,
  channel: StoredChannel,
) {
  const secretEnvRefs: string[] = [];
  let endpointOrRecipient = 'stdout (JSON / pretty)';
  if (channel.config.type === 'WEBHOOK') {
    endpointOrRecipient = channel.config.url;
    if (channel.config.hasSecret) secretEnvRefs.push('WEBHOOK_SECRET');
    if (channel.config.headerRefs) {
      for (const val of Object.values(channel.config.headerRefs)) {
        secretEnvRefs.push(val);
      }
    }
  } else if (channel.config.type === 'SMTP') {
    endpointOrRecipient = `${channel.config.host}:${channel.config.port} -> ${channel.config.to.join(', ')}`;
    if (channel.config.username) secretEnvRefs.push(channel.config.username);
    if (channel.config.hasPassword) secretEnvRefs.push('SMTP_PASSWORD');
  } else if (channel.config.type === 'TELEGRAM') {
    endpointOrRecipient = `chat_id: ${channel.config.chatId}`;
    if (channel.config.hasBotToken) secretEnvRefs.push('TELEGRAM_BOT_TOKEN');
  } else if (
    channel.config.type === 'SLACK' ||
    channel.config.type === 'DISCORD'
  ) {
    endpointOrRecipient = channel.config.hasEncryptedUrl
      ? `${channel.config.type.toLowerCase()}://[encrypted-webhook]`
      : channel.config.url;
    if (channel.config.hasEncryptedUrl) {
      secretEnvRefs.push(`${channel.config.type}_WEBHOOK_URL`);
    }
  }
  const outboxPending = storage.countPendingOutboxForChannel(channel.key);
  const lastDeliveredAt = storage.getChannelLastDeliveredAt(channel.key);
  return {
    id: String(channel.id),
    key: channel.key,
    name: channel.name,
    type: channel.type,
    source: channel.source,
    enabled: channel.enabled,
    endpointOrRecipient,
    secretEnvRefs,
    lastDeliveredAt,
    lastDeliveryStatus:
      outboxPending > 0
        ? ('RETRYING' as const)
        : lastDeliveredAt !== null
          ? ('DELIVERED' as const)
          : ('IDLE' as const),
    outboxPending,
  };
}

export function buildOutboxView(entry: StoredOutboxEntry) {
  return {
    id: entry.id,
    idempotencyKey: entry.idempotencyKey,
    monitorKey: entry.monitorKey,
    channelKey: entry.channelKey,
    transition: entry.transition,
    state: entry.state === 'FAILED' ? ('RETRYING' as const) : entry.state,
    attempts: entry.attempts,
    nextRetryAt: entry.nextRetryAt,
    createdAt: entry.createdAt,
  };
}

export function buildTelemetryView(
  storage: KoruDatabase,
  engine: MonitoringEngine,
  retention: Retention,
  version: string,
  lastCheckpointStatus: 'done' | 'busy' | 'deferred' = 'done',
) {
  const wal = storage.getWalStatus();
  const stats = engine.getStats();
  return {
    version,
    schemaVersion: storage.schemaVersion,
    journalMode: 'WAL' as const,
    synchronousMode: 'NORMAL' as const,
    rssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
    walActiveFrames: wal.activeFrames,
    walCheckpointBudgetFrames: 1024,
    lastCheckpointStatus,
    writeBufferPending: stats.writeBufferPending,
    writeBufferCapacity: stats.writeBufferCapacity,
    flushIntervalMs: 5000,
    schedulerConcurrencyLimit: stats.schedulerConcurrencyLimit,
    schedulerInFlight: stats.schedulerInFlight,
    retention,
  };
}

export function buildPublicStatusView(
  storage: KoruDatabase,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
) {
  const monitors: StoredMonitor[] = [];
  for (let afterKey = ''; ; ) {
    const page = storage.listMonitors({
      includeArchived: false,
      afterKey,
      limit: 1000,
    });
    for (const m of page) {
      if (m.publishedOnStatusPage && m.mode !== 'ARCHIVED') {
        monitors.push(m);
      }
    }
    const last = page.at(-1);
    if (!last || page.length < 1000) break;
    afterKey = last.key;
  }

  const publishedMap = new Map(monitors.map((m) => [m.key, m]));
  const publicMonitors = monitors.map((m) => {
    const stateRow = storage.getState(m.key);
    const health = stateRow?.health ?? 'UNKNOWN';
    const state =
      m.mode === 'MAINTENANCE'
        ? ('MAINTENANCE' as const)
        : m.mode === 'PAUSED'
          ? ('UNKNOWN' as const)
          : health;
    const daily = storage.listRollups(m.key, 'daily', { limit: 90 });
    let upSeconds = 0;
    let totalObserved = 0;
    for (const b of daily) {
      upSeconds += b.seconds.UP;
      totalObserved += b.seconds.UP + b.seconds.DEGRADED + b.seconds.DOWN;
    }
    return {
      key: m.key,
      name: m.name,
      project: m.project,
      group: m.group,
      protocol: m.config.type,
      state,
      ninetyDayUptimePct:
        totalObserved > 0 ? (upSeconds / totalObserved) * 100 : null,
      dailyStates: daily.map((b) => ({
        bucketStart: b.bucketStart,
        state: classifyDailyBucketState(b.seconds),
        uptimePct: computeBucketUptimePct(b.seconds),
      })),
    };
  });

  const hasDown = publicMonitors.some((m) => m.state === 'DOWN');
  const hasDegraded = publicMonitors.some((m) => m.state === 'DEGRADED');
  const hasMaintenance = publicMonitors.some((m) => m.state === 'MAINTENANCE');
  const overallState = hasDown
    ? ('OUTAGE' as const)
    : hasDegraded
      ? ('DEGRADED' as const)
      : hasMaintenance
        ? ('MAINTENANCE' as const)
        : ('OPERATIONAL' as const);
  const headline = hasDown
    ? 'Active service disruption detected'
    : hasDegraded
      ? 'Partial performance degradation'
      : hasMaintenance
        ? 'Scheduled maintenance in progress'
        : 'All systems operational';

  const incidents = storage
    .listAllIncidents({ limit: 50 })
    .filter((inc) => publishedMap.has(inc.monitorKey))
    .map(
      (inc: StoredIncident & { monitorKey: string; monitorName: string }) => ({
        id: inc.id,
        monitorKey: inc.monitorKey,
        monitorName: inc.monitorName,
        confirmedAt: inc.confirmedAt,
        resolvedAt: inc.resolvedAt,
        resolutionReason: inc.resolutionReason as ResolutionReason | null,
        publicNote:
          inc.resolvedAt === null
            ? 'Automated probes confirmed service disruption. Investigation ongoing.'
            : `Resolved (${inc.resolutionReason ?? 'recovered'}).`,
      }),
    );

  return {
    generatedAt: nowEpochSeconds,
    overallState,
    headline,
    monitors: publicMonitors,
    incidents,
  };
}
