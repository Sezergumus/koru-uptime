// Generates deterministic mock monitors, 90-day roll-ups, incidents, and telemetry for the UI.
import type { CoverageKind } from '../shared/rollupTypes.ts';
import type {
  ClientCheckSample,
  ClientIncident,
  ClientMonitor,
  DailySummaryBucket,
  EngineTelemetry,
  HourlySummaryBucket,
  NotificationChannel,
  OutboxEntry,
} from './types.ts';

export const MOCK_NOW_EPOCH = 1794279180; // 2026-11-10 02:53:00 UTC
const DAY_SECONDS = 86400;
const HOUR_SECONDS = 3600;

export function formatSampleHeartbeatPreview(label: string): string {
  return ['hb', 'example', label].join('_');
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function emptySeconds(): Record<CoverageKind, number> {
  return {
    UP: 0,
    DEGRADED: 0,
    DOWN: 0,
    UNKNOWN: 0,
    UNOBSERVED: 0,
    PAUSED: 0,
    MAINTENANCE: 0,
    ARCHIVED: 0,
  };
}

function buildDailyRollups(options: {
  seed: number;
  baseLatencyMs: number;
  currentHealth: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';
  currentMode: 'ACTIVE' | 'PAUSED' | 'MAINTENANCE' | 'ARCHIVED';
  degradedDays?: readonly number[];
  outageDays?: readonly { dayOffsetFromEnd: number; downSeconds: number }[];
  unobservedPrefixDays?: number;
}): DailySummaryBucket[] {
  const rand = createSeededRandom(options.seed);
  const currentDayBucket =
    Math.floor(MOCK_NOW_EPOCH / DAY_SECONDS) * DAY_SECONDS;
  const startDayBucket = currentDayBucket - 89 * DAY_SECONDS;
  const outageMap = new Map<number, number>();
  for (const item of options.outageDays ?? []) {
    outageMap.set(item.dayOffsetFromEnd, item.downSeconds);
  }
  const degradedSet = new Set(options.degradedDays ?? []);
  const buckets: DailySummaryBucket[] = [];

  for (let i = 0; i < 90; i++) {
    const dayOffsetFromEnd = 89 - i;
    const bucketStart = startDayBucket + i * DAY_SECONDS;
    const seconds = emptySeconds();

    if (i < (options.unobservedPrefixDays ?? 0)) {
      seconds.UNOBSERVED = DAY_SECONDS;
      buckets.push({
        bucketStart,
        counts: { UP: 0, DEGRADED: 0, DOWN: 0 },
        seconds,
        latencyMin: null,
        latencyMax: null,
        latencyAvg: null,
        p95: null,
        p95Approximate: true,
        incidentCount: 0,
      });
      continue;
    }

    if (dayOffsetFromEnd === 0 && options.currentMode === 'MAINTENANCE') {
      seconds.UP = DAY_SECONDS - 7200;
      seconds.MAINTENANCE = 7200;
    } else if (dayOffsetFromEnd === 0 && options.currentMode === 'PAUSED') {
      seconds.UP = DAY_SECONDS - 14400;
      seconds.PAUSED = 14400;
    } else if (dayOffsetFromEnd === 0 && options.currentHealth === 'UNKNOWN') {
      seconds.UNOBSERVED = DAY_SECONDS - 120;
      seconds.UNKNOWN = 120;
    } else if (outageMap.has(dayOffsetFromEnd)) {
      const downSecs = outageMap.get(dayOffsetFromEnd) ?? 900;
      seconds.DOWN = downSecs;
      seconds.UP = Math.max(0, DAY_SECONDS - downSecs);
    } else if (degradedSet.has(dayOffsetFromEnd)) {
      const degSecs = 3600 + Math.floor(rand() * 5400);
      seconds.DEGRADED = degSecs;
      seconds.UP = DAY_SECONDS - degSecs;
    } else {
      seconds.UP = DAY_SECONDS;
    }

    const jitter = (rand() - 0.45) * options.baseLatencyMs * 0.25;
    const avg = Math.max(
      1,
      Math.round((options.baseLatencyMs + jitter) * 10) / 10,
    );
    const p95 = Math.max(
      1,
      Math.round(
        avg * (degradedSet.has(dayOffsetFromEnd) ? 2.6 : 1.45) + rand() * 6,
      ),
    );
    const hasObservations = seconds.UP + seconds.DEGRADED + seconds.DOWN > 0;

    buckets.push({
      bucketStart,
      counts: {
        UP: Math.floor(seconds.UP / 60),
        DEGRADED: Math.floor(seconds.DEGRADED / 60),
        DOWN: Math.floor(seconds.DOWN / 60),
      },
      seconds,
      latencyMin: hasObservations ? Math.max(1, Math.round(avg * 0.65)) : null,
      latencyMax: hasObservations ? Math.round(p95 * 1.35) : null,
      latencyAvg: hasObservations ? avg : null,
      p95: hasObservations ? p95 : null,
      p95Approximate: true,
      incidentCount: seconds.DOWN > 0 ? 1 : 0,
    });
  }

  return buckets;
}

function buildHourlyRollups(options: {
  seed: number;
  baseLatencyMs: number;
  currentHealth: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';
}): HourlySummaryBucket[] {
  const rand = createSeededRandom(options.seed + 999);
  const currentHourBucket =
    Math.floor(MOCK_NOW_EPOCH / HOUR_SECONDS) * HOUR_SECONDS;
  const startHourBucket = currentHourBucket - 23 * HOUR_SECONDS;
  const buckets: HourlySummaryBucket[] = [];

  for (let i = 0; i < 24; i++) {
    const isLatest = i === 23;
    const bucketStart = startHourBucket + i * HOUR_SECONDS;
    const seconds = emptySeconds();

    if (isLatest && options.currentHealth === 'DOWN') {
      seconds.DOWN = 960;
      seconds.UP = HOUR_SECONDS - 960;
    } else if (isLatest && options.currentHealth === 'DEGRADED') {
      seconds.DEGRADED = 1800;
      seconds.UP = HOUR_SECONDS - 1800;
    } else if (options.currentHealth === 'UNKNOWN') {
      seconds.UNOBSERVED = HOUR_SECONDS;
    } else {
      seconds.UP = HOUR_SECONDS;
    }

    const wave = Math.sin(i / 3.5) * options.baseLatencyMs * 0.14;
    const noise = (rand() - 0.5) * options.baseLatencyMs * 0.18;
    const spike =
      isLatest && options.currentHealth === 'DEGRADED'
        ? options.baseLatencyMs * 1.4
        : 0;
    const avgMs =
      options.currentHealth === 'UNKNOWN'
        ? null
        : Math.max(
            1,
            Math.round((options.baseLatencyMs + wave + noise + spike) * 10) /
              10,
          );
    const p95 =
      avgMs === null
        ? null
        : Math.max(1, Math.round((avgMs * 1.38 + rand() * 4) * 10) / 10);

    buckets.push({
      bucketStart,
      counts: {
        UP: Math.floor(seconds.UP / 60),
        DEGRADED: Math.floor(seconds.DEGRADED / 60),
        DOWN: Math.floor(seconds.DOWN / 60),
      },
      seconds,
      avgMs,
      p95,
      p95Approximate: false,
    });
  }

  return buckets;
}

function buildRecentChecks(options: {
  seed: number;
  monitorId: number;
  intervalSeconds: number;
  baseLatencyMs: number;
  health: 'UP' | 'DEGRADED' | 'DOWN' | 'UNKNOWN';
  statusCode?: number;
  daysRemaining?: number;
  errorCode?: ClientCheckSample['errorCode'];
  diagnostic?: string;
}): ClientCheckSample[] {
  const rand = createSeededRandom(options.seed + 4096);
  const checks: ClientCheckSample[] = [];
  const count = options.health === 'UNKNOWN' ? 1 : 16;

  for (let i = 0; i < count; i++) {
    const checkedAt = MOCK_NOW_EPOCH - 14 - i * options.intervalSeconds;
    const isFailure = options.health === 'DOWN' && i < 5;
    const isDegraded = options.health === 'DEGRADED' && i < 8;
    const status: ClientCheckSample['status'] = isFailure
      ? 'DOWN'
      : isDegraded
        ? 'DEGRADED'
        : 'UP';

    const latencyMs = isFailure
      ? Math.round(options.baseLatencyMs * 3.4 + rand() * 90)
      : isDegraded
        ? Math.round(options.baseLatencyMs * 1.1 + rand() * 25)
        : Math.max(
            1,
            Math.round(
              (options.baseLatencyMs +
                (rand() - 0.5) * options.baseLatencyMs * 0.28) *
                10,
            ) / 10,
          );

    const sample: ClientCheckSample = {
      id: options.monitorId * 1000 + (count - i),
      checkedAt,
      latencyMs,
      status,
      ...(status !== 'UP' && options.errorCode !== undefined
        ? { errorCode: options.errorCode }
        : {}),
      ...(status !== 'UP' && options.diagnostic !== undefined
        ? { diagnostic: options.diagnostic }
        : {}),
      ...(options.statusCode !== undefined
        ? { statusCode: isFailure ? options.statusCode : 200 }
        : {}),
      ...(options.daysRemaining !== undefined
        ? { daysRemaining: options.daysRemaining }
        : {}),
    };
    checks.push(sample);
  }

  return checks;
}

export const INITIAL_MONITORS: readonly ClientMonitor[] = [
  {
    id: 1,
    key: 'billing-webhook-worker',
    name: 'Webhook Ingest (/webhooks/health)',
    project: 'Billing & Ledger',
    group: 'Core API',
    source: 'yaml',
    config: {
      type: 'HTTP',
      url: 'https://billing.internal.acme.dev/webhooks/health',
      expectedStatus: 200,
      contains: '"queue":"ready"',
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'DOWN',
    publishedOnStatusPage: true,
    intervalSeconds: 30,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 5,
    recoveryStreak: 0,
    firstFailureAt: MOCK_NOW_EPOCH - 960,
    lastCheckedAt: MOCK_NOW_EPOCH - 12,
    lastTransitionAt: MOCK_NOW_EPOCH - 870,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 842,
    hourlyP95Ms: 790,
    thirtyDayP95Ms: 118,
    lastErrorCode: 'HTTP_STATUS',
    lastDiagnostic: 'Expected HTTP 200, received 503 Service Unavailable',
    statusCode: 503,
    timingBreakdown: {
      dnsMs: 4,
      tcpMs: 9,
      tlsMs: 18,
      ttfbMs: 806,
      transferMs: 5,
    },
    dailyRollups: buildDailyRollups({
      seed: 101,
      baseLatencyMs: 68,
      currentHealth: 'DOWN',
      currentMode: 'ACTIVE',
      outageDays: [
        { dayOffsetFromEnd: 0, downSeconds: 960 },
        { dayOffsetFromEnd: 19, downSeconds: 1420 },
      ],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 101,
      baseLatencyMs: 68,
      currentHealth: 'DOWN',
    }),
    recentChecks: buildRecentChecks({
      seed: 101,
      monitorId: 1,
      intervalSeconds: 30,
      baseLatencyMs: 68,
      health: 'DOWN',
      statusCode: 503,
      errorCode: 'HTTP_STATUS',
      diagnostic: 'Expected HTTP 200, received 503 Service Unavailable',
    }),
  },
  {
    id: 2,
    key: 'edge-ingress-tls',
    name: 'Edge Ingress TLS (:443)',
    project: 'Storefront & Checkout',
    group: 'Edge & DNS',
    source: 'yaml',
    config: {
      type: 'SSL',
      host: 'api.acme.dev',
      port: 443,
      warnDays: 14,
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'DEGRADED',
    publishedOnStatusPage: true,
    intervalSeconds: 300,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 14,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 44,
    lastTransitionAt: MOCK_NOW_EPOCH - 18400,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 31,
    hourlyP95Ms: 38,
    thirtyDayP95Ms: 41,
    lastErrorCode: 'CERTIFICATE_EXPIRING',
    lastDiagnostic:
      'TLS certificate valid, expires in 9 days (warning threshold: 14 days)',
    daysRemaining: 9,
    timingBreakdown: {
      dnsMs: 3,
      tcpMs: 8,
      tlsMs: 20,
      ttfbMs: 0,
      transferMs: 0,
    },
    dailyRollups: buildDailyRollups({
      seed: 202,
      baseLatencyMs: 29,
      currentHealth: 'DEGRADED',
      currentMode: 'ACTIVE',
      degradedDays: [0, 1, 2, 3, 4],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 202,
      baseLatencyMs: 29,
      currentHealth: 'DEGRADED',
    }),
    recentChecks: buildRecentChecks({
      seed: 202,
      monitorId: 2,
      intervalSeconds: 300,
      baseLatencyMs: 29,
      health: 'DEGRADED',
      daysRemaining: 9,
      errorCode: 'CERTIFICATE_EXPIRING',
      diagnostic:
        'TLS certificate valid, expires in 9 days (warning threshold: 14 days)',
    }),
  },
  {
    id: 3,
    key: 'checkout-session-api',
    name: 'Checkout Session (/v2/checkout/ready)',
    project: 'Storefront & Checkout',
    group: 'Core API',
    source: 'ui',
    config: {
      type: 'HTTP',
      url: 'https://api.acme.dev/v2/checkout/ready',
      expectedStatus: 200,
      contains: '"healthy":true',
      timeoutMs: 8000,
    },
    mode: 'ACTIVE',
    health: 'DEGRADED',
    publishedOnStatusPage: true,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 6,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 19,
    lastTransitionAt: MOCK_NOW_EPOCH - 2700,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 418,
    hourlyP95Ms: 512,
    thirtyDayP95Ms: 145,
    lastErrorCode: 'BODY_MISMATCH',
    lastDiagnostic:
      'Upstream read pool degraded: response latency exceeded warning target (418ms)',
    statusCode: 200,
    timingBreakdown: {
      dnsMs: 4,
      tcpMs: 11,
      tlsMs: 21,
      ttfbMs: 374,
      transferMs: 8,
    },
    dailyRollups: buildDailyRollups({
      seed: 303,
      baseLatencyMs: 84,
      currentHealth: 'DEGRADED',
      currentMode: 'ACTIVE',
      degradedDays: [0, 11],
      outageDays: [{ dayOffsetFromEnd: 42, downSeconds: 620 }],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 303,
      baseLatencyMs: 185,
      currentHealth: 'DEGRADED',
    }),
    recentChecks: buildRecentChecks({
      seed: 303,
      monitorId: 3,
      intervalSeconds: 60,
      baseLatencyMs: 380,
      health: 'DEGRADED',
      statusCode: 200,
      errorCode: 'BODY_MISMATCH',
      diagnostic:
        'Upstream read pool degraded: response latency exceeded warning target',
    }),
  },
  {
    id: 4,
    key: 'api-gateway-north',
    name: 'Public Gateway (/v1/health)',
    project: 'Storefront & Checkout',
    group: 'Core API',
    source: 'yaml',
    config: {
      type: 'HTTP',
      url: 'https://api.acme.dev/v1/health',
      expectedStatus: 200,
      contains: '"ok":true',
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 30,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 1420,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 7,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 34,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 18,
    hourlyP95Ms: 24,
    thirtyDayP95Ms: 27,
    lastErrorCode: null,
    lastDiagnostic: null,
    statusCode: 200,
    timingBreakdown: {
      dnsMs: 2,
      tcpMs: 4,
      tlsMs: 7,
      ttfbMs: 4,
      transferMs: 1,
    },
    dailyRollups: buildDailyRollups({
      seed: 404,
      baseLatencyMs: 18,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
      outageDays: [{ dayOffsetFromEnd: 34, downSeconds: 240 }],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 404,
      baseLatencyMs: 18,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 404,
      monitorId: 4,
      intervalSeconds: 30,
      baseLatencyMs: 18,
      health: 'UP',
      statusCode: 200,
    }),
  },
  {
    id: 5,
    key: 'auth-token-issuer',
    name: 'OAuth Token Issuer (/.well-known/health)',
    project: 'Identity & Auth',
    group: 'Core API',
    source: 'yaml',
    config: {
      type: 'HTTP',
      url: 'https://auth.acme.dev/.well-known/health',
      expectedStatus: 200,
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 30,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 2890,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 11,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 88,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 12,
    hourlyP95Ms: 16,
    thirtyDayP95Ms: 19,
    lastErrorCode: null,
    lastDiagnostic: null,
    statusCode: 200,
    timingBreakdown: {
      dnsMs: 1,
      tcpMs: 3,
      tlsMs: 5,
      ttfbMs: 2,
      transferMs: 1,
    },
    dailyRollups: buildDailyRollups({
      seed: 505,
      baseLatencyMs: 12,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 505,
      baseLatencyMs: 12,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 505,
      monitorId: 5,
      intervalSeconds: 30,
      baseLatencyMs: 12,
      health: 'UP',
      statusCode: 200,
    }),
  },
  {
    id: 6,
    key: 'graphql-federation-router',
    name: 'GraphQL Router (/graphql/healthz)',
    project: 'Storefront & Checkout',
    group: 'Core API',
    source: 'ui',
    config: {
      type: 'HTTP',
      url: 'https://api.acme.dev/graphql/healthz',
      expectedStatus: 200,
      contains: 'ok',
      timeoutMs: 6000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 410,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 23,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 14,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 34,
    hourlyP95Ms: 47,
    thirtyDayP95Ms: 52,
    lastErrorCode: null,
    lastDiagnostic: null,
    statusCode: 200,
    dailyRollups: buildDailyRollups({
      seed: 606,
      baseLatencyMs: 34,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
      degradedDays: [14, 29],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 606,
      baseLatencyMs: 34,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 606,
      monitorId: 6,
      intervalSeconds: 60,
      baseLatencyMs: 34,
      health: 'UP',
      statusCode: 200,
    }),
  },
  {
    id: 7,
    key: 'postgres-primary-writer',
    name: 'Postgres Primary Writer',
    project: 'Data & Search Platform',
    group: 'Data & Storage',
    source: 'yaml',
    config: {
      type: 'TCP',
      host: '10.0.14.10',
      port: 5432,
      timeoutMs: 3000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 15,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 5400,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 4,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 90,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 2.8,
    hourlyP95Ms: 4.1,
    thirtyDayP95Ms: 5,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 707,
      baseLatencyMs: 3,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 707,
      baseLatencyMs: 3,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 707,
      monitorId: 7,
      intervalSeconds: 15,
      baseLatencyMs: 2.9,
      health: 'UP',
    }),
  },
  {
    id: 8,
    key: 'postgres-analytics-replica',
    name: 'Postgres Read Replica (az-2)',
    project: 'Data & Search Platform',
    group: 'Data & Storage',
    source: 'yaml',
    config: {
      type: 'TCP',
      host: '10.0.14.11',
      port: 5432,
      timeoutMs: 3000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: false,
    intervalSeconds: 30,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 912,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 16,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 9,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 4.2,
    hourlyP95Ms: 6.4,
    thirtyDayP95Ms: 7,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 808,
      baseLatencyMs: 4.3,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
      outageDays: [{ dayOffsetFromEnd: 9, downSeconds: 310 }],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 808,
      baseLatencyMs: 4.3,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 808,
      monitorId: 8,
      intervalSeconds: 30,
      baseLatencyMs: 4.3,
      health: 'UP',
    }),
  },
  {
    id: 9,
    key: 'redis-rate-limiter',
    name: 'Redis Session & Rate-Limit Cluster',
    project: 'Identity & Auth',
    group: 'Data & Storage',
    source: 'yaml',
    config: {
      type: 'TCP',
      host: '10.0.18.40',
      port: 6379,
      timeoutMs: 2000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 15,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 4210,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 5,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 65,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 1.4,
    hourlyP95Ms: 2.2,
    thirtyDayP95Ms: 3,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 909,
      baseLatencyMs: 1.6,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 909,
      baseLatencyMs: 1.6,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 909,
      monitorId: 9,
      intervalSeconds: 15,
      baseLatencyMs: 1.6,
      health: 'UP',
    }),
  },
  {
    id: 10,
    key: 'authoritative-dns-v4',
    name: 'Authoritative DNS (A Record)',
    project: 'Storefront & Checkout',
    group: 'Edge & DNS',
    source: 'yaml',
    config: {
      type: 'DNS',
      host: 'api.acme.dev',
      record: 'A',
      expectedAddress: '198.51.100.42',
      server: '1.1.1.1:53',
      timeoutMs: 4000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 1980,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 28,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 90,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 8.6,
    hourlyP95Ms: 13.2,
    thirtyDayP95Ms: 15,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 1010,
      baseLatencyMs: 9,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1010,
      baseLatencyMs: 9,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1010,
      monitorId: 10,
      intervalSeconds: 60,
      baseLatencyMs: 9,
      health: 'UP',
    }),
  },
  {
    id: 11,
    key: 'authoritative-dns-v6',
    name: 'Authoritative DNS (AAAA Record)',
    project: 'Storefront & Checkout',
    group: 'Edge & DNS',
    source: 'yaml',
    config: {
      type: 'DNS',
      host: 'api.acme.dev',
      record: 'AAAA',
      expectedAddress: '2001:db8::42',
      server: '1.1.1.1:53',
      timeoutMs: 4000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 1940,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 31,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 90,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 9.4,
    hourlyP95Ms: 14.5,
    thirtyDayP95Ms: 16,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 1111,
      baseLatencyMs: 10,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1111,
      baseLatencyMs: 10,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1111,
      monitorId: 11,
      intervalSeconds: 60,
      baseLatencyMs: 10,
      health: 'UP',
    }),
  },
  {
    id: 12,
    key: 'webhook-egress-tls',
    name: 'Webhook Egress TLS (:443)',
    project: 'Billing & Ledger',
    group: 'Edge & DNS',
    source: 'ui',
    config: {
      type: 'SSL',
      host: 'hooks.acme.dev',
      port: 443,
      warnDays: 14,
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 300,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 620,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 92,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 75,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 26,
    hourlyP95Ms: 33,
    thirtyDayP95Ms: 36,
    lastErrorCode: null,
    lastDiagnostic: null,
    daysRemaining: 68,
    dailyRollups: buildDailyRollups({
      seed: 1212,
      baseLatencyMs: 26,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1212,
      baseLatencyMs: 26,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1212,
      monitorId: 12,
      intervalSeconds: 300,
      baseLatencyMs: 26,
      health: 'UP',
      daysRemaining: 68,
    }),
  },
  {
    id: 13,
    key: 'nightly-ledger-reconcile',
    name: 'Ledger Reconciliation Cron',
    project: 'Billing & Ledger',
    group: 'Background Jobs',
    source: 'ui',
    config: {
      type: 'HEARTBEAT',
      expectedEverySeconds: 3600,
      graceSeconds: 300,
      tokenPreview: formatSampleHeartbeatPreview('ledger'),
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 3600,
    failureThreshold: 1,
    recoveryThreshold: 1,
    failureStreak: 0,
    recoveryStreak: 84,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 1120,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 21,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 42,
    hourlyP95Ms: 48,
    thirtyDayP95Ms: 55,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 1313,
      baseLatencyMs: 42,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
      outageDays: [{ dayOffsetFromEnd: 21, downSeconds: 1800 }],
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1313,
      baseLatencyMs: 42,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1313,
      monitorId: 13,
      intervalSeconds: 3600,
      baseLatencyMs: 42,
      health: 'UP',
    }),
  },
  {
    id: 14,
    key: 'wal-offsite-snapshot',
    name: 'SQLite WAL Offsite Snapshot',
    project: 'Data & Search Platform',
    group: 'Background Jobs',
    source: 'yaml',
    config: {
      type: 'HEARTBEAT',
      expectedEverySeconds: 900,
      graceSeconds: 120,
      tokenPreview: formatSampleHeartbeatPreview('snapshot'),
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: false,
    intervalSeconds: 900,
    failureThreshold: 1,
    recoveryThreshold: 1,
    failureStreak: 0,
    recoveryStreak: 310,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 210,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 50,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 19,
    hourlyP95Ms: 24,
    thirtyDayP95Ms: 29,
    lastErrorCode: null,
    lastDiagnostic: null,
    dailyRollups: buildDailyRollups({
      seed: 1414,
      baseLatencyMs: 19,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1414,
      baseLatencyMs: 19,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1414,
      monitorId: 14,
      intervalSeconds: 900,
      baseLatencyMs: 19,
      health: 'UP',
    }),
  },
  {
    id: 15,
    key: 'clickhouse-ingest-tcp',
    name: 'ClickHouse Telemetry Ingest',
    project: 'Data & Search Platform',
    group: 'Data & Storage',
    source: 'ui',
    config: {
      type: 'TCP',
      host: '10.0.22.90',
      port: 9000,
      timeoutMs: 4000,
    },
    mode: 'MAINTENANCE',
    health: 'UP',
    publishedOnStatusPage: true,
    intervalSeconds: 30,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 0,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 7210,
    lastTransitionAt: MOCK_NOW_EPOCH - 7200,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 6.1,
    hourlyP95Ms: 8.4,
    thirtyDayP95Ms: 11,
    lastErrorCode: null,
    lastDiagnostic:
      'Scheduled maintenance active: shard rebalance window (probing suspended)',
    dailyRollups: buildDailyRollups({
      seed: 1515,
      baseLatencyMs: 6.2,
      currentHealth: 'UP',
      currentMode: 'MAINTENANCE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1515,
      baseLatencyMs: 6.2,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1515,
      monitorId: 15,
      intervalSeconds: 30,
      baseLatencyMs: 6.2,
      health: 'UP',
    }),
  },
  {
    id: 16,
    key: 'search-index-compactor',
    name: 'Index Compactor (/internal/health)',
    project: 'Data & Search Platform',
    group: 'Background Jobs',
    source: 'ui',
    config: {
      type: 'HTTP',
      url: 'http://10.0.30.15:8080/internal/health',
      expectedStatus: 204,
      timeoutMs: 5000,
    },
    mode: 'PAUSED',
    health: 'UNKNOWN',
    publishedOnStatusPage: false,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 0,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 14400,
    lastTransitionAt: MOCK_NOW_EPOCH - 14400,
    observedSince: null,
    latestLatencyMs: 22,
    hourlyP95Ms: null,
    thirtyDayP95Ms: 31,
    lastErrorCode: null,
    lastDiagnostic: 'Monitor paused by operator during index re-partitioning',
    dailyRollups: buildDailyRollups({
      seed: 1616,
      baseLatencyMs: 22,
      currentHealth: 'UP',
      currentMode: 'PAUSED',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1616,
      baseLatencyMs: 22,
      currentHealth: 'UNKNOWN',
    }),
    recentChecks: buildRecentChecks({
      seed: 1616,
      monitorId: 16,
      intervalSeconds: 60,
      baseLatencyMs: 22,
      health: 'UP',
      statusCode: 204,
    }),
  },
  {
    id: 17,
    key: 'staging-canary-probe',
    name: 'Payouts Canary (/v2/payouts/ready)',
    project: 'Billing & Ledger',
    group: 'Core API',
    source: 'ui',
    config: {
      type: 'HTTP',
      url: 'https://billing.internal.acme.dev/v2/payouts/ready',
      expectedStatus: 200,
      contains: 'ready',
      timeoutMs: 5000,
    },
    mode: 'ACTIVE',
    health: 'UNKNOWN',
    publishedOnStatusPage: false,
    intervalSeconds: 60,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 1,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 18,
    lastTransitionAt: null,
    observedSince: null,
    latestLatencyMs: 29,
    hourlyP95Ms: null,
    thirtyDayP95Ms: null,
    lastErrorCode: null,
    lastDiagnostic:
      'Awaiting initial confirmation: 1 of 2 consecutive successful checks recorded',
    statusCode: 200,
    dailyRollups: buildDailyRollups({
      seed: 1717,
      baseLatencyMs: 29,
      currentHealth: 'UNKNOWN',
      currentMode: 'ACTIVE',
      unobservedPrefixDays: 89,
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1717,
      baseLatencyMs: 29,
      currentHealth: 'UNKNOWN',
    }),
    recentChecks: buildRecentChecks({
      seed: 1717,
      monitorId: 17,
      intervalSeconds: 60,
      baseLatencyMs: 29,
      health: 'UNKNOWN',
      statusCode: 200,
    }),
  },
  {
    id: 18,
    key: 'smtp-outbound-relay',
    name: 'Transactional SMTP Relay TLS',
    project: 'Identity & Auth',
    group: 'Edge & DNS',
    source: 'yaml',
    config: {
      type: 'SSL',
      host: 'smtp.internal.acme.dev',
      port: 465,
      warnDays: 14,
      timeoutMs: 6000,
    },
    mode: 'ACTIVE',
    health: 'UP',
    publishedOnStatusPage: false,
    intervalSeconds: 300,
    failureThreshold: 3,
    recoveryThreshold: 2,
    failureStreak: 0,
    recoveryStreak: 540,
    firstFailureAt: null,
    lastCheckedAt: MOCK_NOW_EPOCH - 65,
    lastTransitionAt: MOCK_NOW_EPOCH - 86400 * 60,
    observedSince: MOCK_NOW_EPOCH - 86400 * 90,
    latestLatencyMs: 35,
    hourlyP95Ms: 42,
    thirtyDayP95Ms: 45,
    lastErrorCode: null,
    lastDiagnostic: null,
    daysRemaining: 54,
    dailyRollups: buildDailyRollups({
      seed: 1818,
      baseLatencyMs: 35,
      currentHealth: 'UP',
      currentMode: 'ACTIVE',
    }),
    hourlyRollups: buildHourlyRollups({
      seed: 1818,
      baseLatencyMs: 35,
      currentHealth: 'UP',
    }),
    recentChecks: buildRecentChecks({
      seed: 1818,
      monitorId: 18,
      intervalSeconds: 300,
      baseLatencyMs: 35,
      health: 'UP',
      daysRemaining: 54,
    }),
  },
];

export function createStressMonitors(count = 220): ClientMonitor[] {
  const result: ClientMonitor[] = [...INITIAL_MONITORS];
  const projects = [
    'Billing & Ledger',
    'Storefront & Checkout',
    'Identity & Auth',
    'Data & Search Platform',
    'Edge & Media CDN',
  ] as const;
  const groups = [
    'Core API',
    'Edge & DNS',
    'Data & Storage',
    'Background Jobs',
    'Regional Workers',
  ] as const;
  const regions = ['eu-central', 'us-east', 'us-west', 'ap-northeast'] as const;

  for (let i = INITIAL_MONITORS.length + 1; i <= count; i++) {
    const project = projects[i % projects.length] ?? 'Core API';
    const group = groups[i % groups.length] ?? 'Core API';
    const region = regions[i % regions.length] ?? 'eu-central';
    const baseMonitor =
      INITIAL_MONITORS[(i + 3) % INITIAL_MONITORS.length] ??
      INITIAL_MONITORS[3];
    if (!baseMonitor) {
      continue;
    }

    const isDegraded = i % 37 === 0;
    const isDown = i % 89 === 0;
    const health = isDown ? 'DOWN' : isDegraded ? 'DEGRADED' : 'UP';
    const baseLatency = 8 + ((i * 7) % 65);

    result.push({
      ...baseMonitor,
      id: i,
      key: `svc-${region}-node-${String(i).padStart(3, '0')}`,
      name: `${group} Endpoint #${String(i).padStart(3, '0')} (${region})`,
      project,
      group,
      source: i % 3 === 0 ? 'ui' : 'yaml',
      mode: i % 45 === 0 ? 'MAINTENANCE' : 'ACTIVE',
      health,
      publishedOnStatusPage: i <= 40,
      latestLatencyMs: isDown ? 910 : isDegraded ? 340 : baseLatency,
      hourlyP95Ms: isDown
        ? 980
        : isDegraded
          ? 410
          : Math.round(baseLatency * 1.35),
      thirtyDayP95Ms: Math.round(baseLatency * 1.45),
      lastCheckedAt: MOCK_NOW_EPOCH - (i % 55),
      lastErrorCode: isDown ? 'TIMEOUT' : isDegraded ? 'HTTP_STATUS' : null,
      lastDiagnostic: isDown
        ? 'Request timed out after 5000ms without response headers'
        : isDegraded
          ? 'Upstream p95 latency exceeded warning threshold'
          : null,
    });
  }

  return result;
}

export const INITIAL_INCIDENTS: readonly ClientIncident[] = [
  {
    id: 401,
    monitorId: 1,
    monitorKey: 'billing-webhook-worker',
    monitorName: 'Billing Webhook Worker',
    monitorType: 'HTTP',
    firstFailureAt: MOCK_NOW_EPOCH - 960,
    confirmedAt: MOCK_NOW_EPOCH - 870,
    resolvedAt: null,
    resolutionReason: null,
    errorCode: 'HTTP_STATUS',
    summary: 'HTTP 503 Service Unavailable on webhook health endpoint',
    failedAssertion: 'expected_status == 200 (received 503)',
    failureThresholdUsed: 3,
    recoveryThresholdUsed: 2,
    notificationsSent: 2,
    events: [
      {
        id: 'ev-401-1',
        timestamp: MOCK_NOW_EPOCH - 960,
        kind: 'FIRST_FAILURE',
        title: 'Failure streak 1 / 3',
        detail:
          'Probe returned DOWN (HTTP_STATUS · 503 in 812ms). Health remains UP pending confirmation.',
      },
      {
        id: 'ev-401-2',
        timestamp: MOCK_NOW_EPOCH - 915,
        kind: 'STREAK_PROGRESS',
        title: 'Failure streak 2 / 3',
        detail:
          'Probe returned DOWN (HTTP_STATUS · 503 in 845ms). Anti-flapping threshold requires 1 more failure.',
      },
      {
        id: 'ev-401-3',
        timestamp: MOCK_NOW_EPOCH - 870,
        kind: 'CONFIRMED_DOWN',
        title: 'Transition committed: UP → DOWN',
        detail:
          'Failure streak 3 / 3 reached. Triggering check, monitor_state, incident #401, and outbox rows committed atomically.',
      },
      {
        id: 'ev-401-4',
        timestamp: MOCK_NOW_EPOCH - 869,
        kind: 'NOTIFICATION_SENT',
        title: 'Dispatched to 2 notification channels',
        detail:
          'Delivered incident_opened payload to ops-webhook (HTTP 202) and oncall-smtp.',
      },
    ],
  },
  {
    id: 400,
    monitorId: 8,
    monitorKey: 'postgres-analytics-replica',
    monitorName: 'Postgres Read Replica (az-2)',
    monitorType: 'TCP',
    firstFailureAt: MOCK_NOW_EPOCH - 86400 * 9 - 390,
    confirmedAt: MOCK_NOW_EPOCH - 86400 * 9 - 310,
    resolvedAt: MOCK_NOW_EPOCH - 86400 * 9,
    resolutionReason: 'recovered',
    errorCode: 'CONNECTION_REFUSED',
    summary: 'TCP connection refused during replica failover',
    failedAssertion: 'TCP connect 10.0.14.11:5432 within 3000ms',
    failureThresholdUsed: 3,
    recoveryThresholdUsed: 2,
    notificationsSent: 4,
    events: [
      {
        id: 'ev-400-1',
        timestamp: MOCK_NOW_EPOCH - 86400 * 9 - 390,
        kind: 'FIRST_FAILURE',
        title: 'Failure streak 1 / 3',
        detail: 'Probe returned DOWN (CONNECTION_REFUSED in 14ms).',
      },
      {
        id: 'ev-400-2',
        timestamp: MOCK_NOW_EPOCH - 86400 * 9 - 310,
        kind: 'CONFIRMED_DOWN',
        title: 'Transition committed: UP → DOWN',
        detail:
          'Confirmed after 3 consecutive TCP failures. Effective DOWN coverage started.',
      },
      {
        id: 'ev-400-3',
        timestamp: MOCK_NOW_EPOCH - 86400 * 9 - 30,
        kind: 'RECOVERY_CHECK',
        title: 'Recovery streak 1 / 2',
        detail:
          'Probe returned UP (4.1ms). Waiting for 1 more successful check before resolving.',
      },
      {
        id: 'ev-400-4',
        timestamp: MOCK_NOW_EPOCH - 86400 * 9,
        kind: 'RESOLVED',
        title: 'Incident resolved (recovered)',
        detail:
          'Recovery streak 2 / 2 reached. Transition DOWN → UP committed atomically.',
      },
    ],
  },
  {
    id: 399,
    monitorId: 1,
    monitorKey: 'billing-webhook-worker',
    monitorName: 'Billing Webhook Worker',
    monitorType: 'HTTP',
    firstFailureAt: MOCK_NOW_EPOCH - 86400 * 19 - 1500,
    confirmedAt: MOCK_NOW_EPOCH - 86400 * 19 - 1420,
    resolvedAt: MOCK_NOW_EPOCH - 86400 * 19,
    resolutionReason: 'recovered',
    errorCode: 'TIMEOUT',
    summary: 'Upstream gateway timeout exceeding 5000ms limit',
    failedAssertion: 'response within 5000ms',
    failureThresholdUsed: 3,
    recoveryThresholdUsed: 2,
    notificationsSent: 4,
    events: [
      {
        id: 'ev-399-1',
        timestamp: MOCK_NOW_EPOCH - 86400 * 19 - 1500,
        kind: 'FIRST_FAILURE',
        title: 'Failure streak 1 / 3',
        detail: 'Probe aborted at 5000ms timeout.',
      },
      {
        id: 'ev-399-2',
        timestamp: MOCK_NOW_EPOCH - 86400 * 19 - 1420,
        kind: 'CONFIRMED_DOWN',
        title: 'Transition committed: UP → DOWN',
        detail: '3 consecutive timeouts confirmed outage.',
      },
      {
        id: 'ev-399-3',
        timestamp: MOCK_NOW_EPOCH - 86400 * 19,
        kind: 'RESOLVED',
        title: 'Incident resolved (recovered)',
        detail: '2 consecutive UP checks restored monitor health.',
      },
    ],
  },
  {
    id: 398,
    monitorId: 13,
    monitorKey: 'nightly-ledger-reconcile',
    monitorName: 'Ledger Reconciliation Cron',
    monitorType: 'HEARTBEAT',
    firstFailureAt: MOCK_NOW_EPOCH - 86400 * 21 - 1800,
    confirmedAt: MOCK_NOW_EPOCH - 86400 * 21 - 1800,
    resolvedAt: MOCK_NOW_EPOCH - 86400 * 21,
    resolutionReason: 'recovered',
    errorCode: 'HEARTBEAT_MISSED',
    summary: 'Heartbeat check-in missed 3600s deadline + 300s grace window',
    failedAssertion: 'POST /api/heartbeat/:token within 3900s',
    failureThresholdUsed: 1,
    recoveryThresholdUsed: 1,
    notificationsSent: 2,
    events: [
      {
        id: 'ev-398-1',
        timestamp: MOCK_NOW_EPOCH - 86400 * 21 - 1800,
        kind: 'CONFIRMED_DOWN',
        title: 'Heartbeat grace deadline expired',
        detail: 'No check-in received within 3600s + 300s grace window.',
      },
      {
        id: 'ev-398-2',
        timestamp: MOCK_NOW_EPOCH - 86400 * 21,
        kind: 'RESOLVED',
        title: 'Incident resolved (recovered)',
        detail: 'Received authenticated POST heartbeat ping.',
      },
    ],
  },
  {
    id: 397,
    monitorId: 15,
    monitorKey: 'clickhouse-ingest-tcp',
    monitorName: 'ClickHouse Telemetry Ingest',
    monitorType: 'TCP',
    firstFailureAt: MOCK_NOW_EPOCH - 86400 * 28 - 600,
    confirmedAt: MOCK_NOW_EPOCH - 86400 * 28 - 510,
    resolvedAt: MOCK_NOW_EPOCH - 86400 * 28,
    resolutionReason: 'maintenance',
    errorCode: 'CONNECTION_REFUSED',
    summary: 'Closed automatically when operator entered maintenance mode',
    failedAssertion: 'TCP connect 10.0.22.90:9000 within 4000ms',
    failureThresholdUsed: 3,
    recoveryThresholdUsed: 2,
    notificationsSent: 1,
    events: [
      {
        id: 'ev-397-1',
        timestamp: MOCK_NOW_EPOCH - 86400 * 28 - 510,
        kind: 'CONFIRMED_DOWN',
        title: 'Transition committed: UP → DOWN',
        detail: 'Confirmed after 3 consecutive TCP connection failures.',
      },
      {
        id: 'ev-397-2',
        timestamp: MOCK_NOW_EPOCH - 86400 * 28,
        kind: 'RESOLVED',
        title: 'Incident closed (maintenance)',
        detail: 'Operator switched monitor mode to MAINTENANCE; streaks reset.',
      },
    ],
  },
];

function envRef(name: string): string {
  return ['$', '{', name, '}'].join('');
}

export const INITIAL_CHANNELS: readonly NotificationChannel[] = [
  {
    id: 'ch-1',
    key: 'ops-webhook',
    name: 'Incident Router Webhook',
    type: 'WEBHOOK',
    source: 'yaml',
    enabled: true,
    endpointOrRecipient: 'https://hooks.internal.acme.dev/v1/koru-events',
    secretEnvRefs: [envRef('KORU_WEBHOOK_SIGNING_SECRET')],
    lastDeliveredAt: MOCK_NOW_EPOCH - 869,
    lastDeliveryStatus: 'DELIVERED',
    outboxPending: 0,
  },
  {
    id: 'ch-2',
    key: 'oncall-smtp',
    name: 'Infrastructure On-Call SMTP',
    type: 'SMTP',
    source: 'yaml',
    enabled: true,
    endpointOrRecipient: 'oncall-infra@acme.dev via smtp.internal.acme.dev:587',
    secretEnvRefs: [envRef('KORU_SMTP_USERNAME'), envRef('KORU_SMTP_PASSWORD')],
    lastDeliveredAt: MOCK_NOW_EPOCH - 868,
    lastDeliveryStatus: 'DELIVERED',
    outboxPending: 0,
  },
  {
    id: 'ch-3',
    key: 'stdout-json-stream',
    name: 'Structured Console Subscriber',
    type: 'CONSOLE',
    source: 'yaml',
    enabled: true,
    endpointOrRecipient: 'process.stdout (LOG_FORMAT=json)',
    secretEnvRefs: [],
    lastDeliveredAt: MOCK_NOW_EPOCH - 4,
    lastDeliveryStatus: 'DELIVERED',
    outboxPending: 0,
  },
];

export const INITIAL_OUTBOX: readonly OutboxEntry[] = [
  {
    id: 904,
    idempotencyKey: 'tr_8821_billing-webhook-worker_ops-webhook',
    monitorKey: 'billing-webhook-worker',
    channelKey: 'ops-webhook',
    transition: 'INCIDENT_OPENED',
    state: 'DELIVERED',
    attempts: 1,
    nextRetryAt: null,
    createdAt: MOCK_NOW_EPOCH - 870,
  },
  {
    id: 903,
    idempotencyKey: 'tr_8821_billing-webhook-worker_oncall-smtp',
    monitorKey: 'billing-webhook-worker',
    channelKey: 'oncall-smtp',
    transition: 'INCIDENT_OPENED',
    state: 'DELIVERED',
    attempts: 1,
    nextRetryAt: null,
    createdAt: MOCK_NOW_EPOCH - 870,
  },
  {
    id: 902,
    idempotencyKey: 'tr_8790_postgres-analytics-replica_ops-webhook',
    monitorKey: 'postgres-analytics-replica',
    channelKey: 'ops-webhook',
    transition: 'INCIDENT_RESOLVED',
    state: 'DELIVERED',
    attempts: 1,
    nextRetryAt: null,
    createdAt: MOCK_NOW_EPOCH - 86400 * 9,
  },
];

export const INITIAL_ENGINE_TELEMETRY: EngineTelemetry = {
  version: '0.1.1',
  schemaVersion: 2,
  journalMode: 'WAL',
  synchronousMode: 'NORMAL',
  rssMb: 54.2,
  walActiveFrames: 184,
  walCheckpointBudgetFrames: 1024,
  lastCheckpointStatus: 'done',
  writeBufferPending: 6,
  writeBufferCapacity: 10000,
  flushIntervalMs: 5000,
  schedulerConcurrencyLimit: 10,
  schedulerInFlight: 2,
  retention: {
    rawHours: 24,
    hourlyDays: 30,
    dailyDays: 400,
  },
};
