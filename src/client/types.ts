// Defines client-side domain models for monitors, roll-ups, incidents, and engine telemetry.
import type { CoverageKind, Retention } from '../shared/rollupTypes.ts';
import type {
  MonitorHealth,
  MonitorMode,
  MonitorSource,
  ResolutionReason,
} from '../shared/storageTypes.ts';
import type { Monitor, ProbeErrorCode } from '../shared/types.ts';

export type HeartbeatMonitor = {
  readonly type: 'HEARTBEAT';
  readonly expectedEverySeconds: number;
  readonly graceSeconds: number;
  readonly tokenPreview: string;
};

export type ClientMonitorConfig = Monitor | HeartbeatMonitor;
export type ClientProtocol = ClientMonitorConfig['type'];

export type ClientErrorCode =
  | ProbeErrorCode
  | 'HEARTBEAT_MISSED'
  | 'HEARTBEAT_FAILED_SIGNAL';

export type TimingBreakdown = {
  readonly dnsMs: number;
  readonly tcpMs: number;
  readonly tlsMs: number;
  readonly ttfbMs: number;
  readonly transferMs: number;
};

export type ClientCheckSample = {
  readonly id: number;
  readonly checkedAt: number;
  readonly latencyMs: number;
  readonly status: 'UP' | 'DEGRADED' | 'DOWN';
  readonly errorCode?: ClientErrorCode;
  readonly diagnostic?: string;
  readonly statusCode?: number;
  readonly daysRemaining?: number;
};

export type DailySummaryBucket = {
  readonly bucketStart: number;
  readonly counts: {
    readonly UP: number;
    readonly DEGRADED: number;
    readonly DOWN: number;
  };
  readonly seconds: Record<CoverageKind, number>;
  readonly latencyMin: number | null;
  readonly latencyMax: number | null;
  readonly latencyAvg: number | null;
  readonly p95: number | null;
  readonly p95Approximate: true;
  readonly incidentCount: number;
};

export type HourlySummaryBucket = {
  readonly bucketStart: number;
  readonly counts: {
    readonly UP: number;
    readonly DEGRADED: number;
    readonly DOWN: number;
  };
  readonly seconds: Record<CoverageKind, number>;
  readonly avgMs: number | null;
  readonly p95: number | null;
  readonly p95Approximate: false;
};

export type ClientMonitor = {
  readonly id: number;
  readonly key: string;
  readonly name: string;
  readonly project: string;
  readonly group: string;
  readonly source: MonitorSource;
  readonly config: ClientMonitorConfig;
  readonly mode: MonitorMode;
  readonly health: MonitorHealth;
  readonly publishedOnStatusPage: boolean;
  readonly channels?: readonly string[];
  readonly intervalSeconds: number;
  readonly failureThreshold: number;
  readonly recoveryThreshold: number;
  readonly failureStreak: number;
  readonly recoveryStreak: number;
  readonly firstFailureAt: number | null;
  readonly lastCheckedAt: number | null;
  readonly lastTransitionAt: number | null;
  readonly observedSince: number | null;
  readonly latestLatencyMs: number | null;
  readonly hourlyP95Ms: number | null;
  readonly thirtyDayP95Ms: number | null;
  readonly lastErrorCode: ClientErrorCode | null;
  readonly lastDiagnostic: string | null;
  readonly statusCode?: number;
  readonly daysRemaining?: number;
  readonly timingBreakdown?: TimingBreakdown;
  readonly dailyRollups: readonly DailySummaryBucket[];
  readonly hourlyRollups: readonly HourlySummaryBucket[];
  readonly recentChecks: readonly ClientCheckSample[];
};

export type IncidentTimelineEvent = {
  readonly id: string;
  readonly timestamp: number;
  readonly kind:
    | 'FIRST_FAILURE'
    | 'STREAK_PROGRESS'
    | 'CONFIRMED_DOWN'
    | 'OUTBOX_QUEUED'
    | 'NOTIFICATION_SENT'
    | 'RECOVERY_CHECK'
    | 'RESOLVED';
  readonly title: string;
  readonly detail: string;
};

export type ClientIncident = {
  readonly id: number;
  readonly monitorId: number;
  readonly monitorKey: string;
  readonly monitorName: string;
  readonly monitorType: ClientProtocol;
  readonly firstFailureAt: number;
  readonly confirmedAt: number;
  readonly resolvedAt: number | null;
  readonly resolutionReason: ResolutionReason | null;
  readonly errorCode: ClientErrorCode;
  readonly summary: string;
  readonly failedAssertion: string;
  readonly failureThresholdUsed: number;
  readonly recoveryThresholdUsed: number;
  readonly notificationsSent: number;
  readonly events: readonly IncidentTimelineEvent[];
};

export type NotificationChannel = {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly type:
    | 'WEBHOOK'
    | 'SMTP'
    | 'CONSOLE'
    | 'TELEGRAM'
    | 'SLACK'
    | 'DISCORD';
  readonly source: MonitorSource;
  readonly enabled: boolean;
  readonly endpointOrRecipient: string;
  readonly secretEnvRefs: readonly string[];
  readonly lastDeliveredAt: number | null;
  readonly lastDeliveryStatus: 'DELIVERED' | 'RETRYING' | 'IDLE';
  readonly outboxPending: number;
};

export type OutboxEntry = {
  readonly id: number;
  readonly idempotencyKey: string;
  readonly monitorKey: string;
  readonly channelKey: string;
  readonly transition: 'INCIDENT_OPENED' | 'INCIDENT_RESOLVED';
  readonly state: 'DELIVERED' | 'RETRYING' | 'PENDING';
  readonly attempts: number;
  readonly nextRetryAt: number | null;
  readonly createdAt: number;
};

export type EngineTelemetry = {
  readonly version: string;
  readonly schemaVersion: number;
  readonly journalMode: 'WAL';
  readonly synchronousMode: 'NORMAL';
  readonly rssMb: number;
  readonly walActiveFrames: number;
  readonly walCheckpointBudgetFrames: number;
  readonly lastCheckpointStatus: 'done' | 'busy' | 'deferred';
  readonly writeBufferPending: number;
  readonly writeBufferCapacity: number;
  readonly flushIntervalMs: number;
  readonly schedulerConcurrencyLimit: number;
  readonly schedulerInFlight: number;
  readonly retention: Retention;
};

export type PublicMonitorSummary = {
  readonly key: string;
  readonly name: string;
  readonly project: string;
  readonly group: string;
  readonly protocol: ClientProtocol;
  readonly state: 'UP' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE' | 'UNKNOWN';
  readonly ninetyDayUptimePct: number | null;
  readonly dailyStates: readonly {
    readonly bucketStart: number;
    readonly state: 'UP' | 'DEGRADED' | 'DOWN' | 'MAINTENANCE' | 'UNOBSERVED';
    readonly uptimePct: number | null;
  }[];
};

export type PublicIncidentSummary = {
  readonly id: number;
  readonly monitorKey: string;
  readonly monitorName: string;
  readonly confirmedAt: number;
  readonly resolvedAt: number | null;
  readonly resolutionReason: ResolutionReason | null;
  readonly publicNote: string;
};

export type PublicStatusSnapshot = {
  readonly generatedAt: number;
  readonly overallState: 'OPERATIONAL' | 'DEGRADED' | 'OUTAGE' | 'MAINTENANCE';
  readonly headline: string;
  readonly monitors: readonly PublicMonitorSummary[];
  readonly incidents: readonly PublicIncidentSummary[];
};

export type DatasetPreset = 'default' | 'scale-220' | 'empty' | 'loading';
