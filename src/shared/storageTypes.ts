// Defines persisted monitoring records without depending on a database adapter.
import type { MonitorConfig, ProbeResult } from './types.ts';

export type MonitorSource = 'yaml' | 'ui';
export type MonitorMode = 'ACTIVE' | 'PAUSED' | 'MAINTENANCE' | 'ARCHIVED';
export type MonitorHealth = 'UNKNOWN' | 'UP' | 'DEGRADED' | 'DOWN';
export type ResolutionReason =
  | 'recovered'
  | 'configuration_changed'
  | 'paused'
  | 'maintenance'
  | 'archived';
export type StoredProbeResult = Exclude<ProbeResult, { status: 'CANCELLED' }>;

export type MonitorInput = {
  readonly key: string;
  readonly name: string;
  readonly source: MonitorSource;
  readonly config: MonitorConfig;
  readonly intervalSeconds?: number;
  readonly failureThreshold?: number;
  readonly recoveryThreshold?: number;
  readonly project?: string;
  readonly group?: string;
  readonly publishedOnStatusPage?: boolean;
  readonly channels?: readonly string[];
};

export type StoredMonitor = {
  id: number;
  key: string;
  name: string;
  source: MonitorSource;
  config: MonitorConfig;
  mode: MonitorMode;
  intervalSeconds: number;
  failureThreshold: number;
  recoveryThreshold: number;
  project: string;
  group: string;
  publishedOnStatusPage: boolean;
  channels: string[];
  createdAt: number;
  updatedAt: number;
};

export type MonitorState = {
  monitorId: number;
  health: MonitorHealth;
  failureStreak: number;
  recoveryStreak: number;
  firstFailureAt: number | null;
  lastCheckedAt: number | null;
  lastTransitionAt: number | null;
  observedSince: number | null;
  staleAfter: number | null;
};

export type TransitionState = {
  readonly health: Exclude<MonitorHealth, 'UNKNOWN'>;
  readonly failureStreak: number;
  readonly recoveryStreak: number;
  readonly firstFailureAt: number | null;
};

export type StoredCheck = {
  id: number;
  monitorId: number;
  result: StoredProbeResult;
};

export type StoredIncident = {
  id: number;
  monitorId: number;
  firstFailureAt: number;
  confirmedAt: number;
  resolvedAt: number | null;
  resolutionReason: ResolutionReason | null;
};

export type ChannelType =
  | 'WEBHOOK'
  | 'SMTP'
  | 'CONSOLE'
  | 'TELEGRAM'
  | 'SLACK'
  | 'DISCORD';

export type WebhookChannelConfig = {
  readonly type: 'WEBHOOK';
  readonly url: string;
  readonly hasSecret: boolean;
  readonly headerRefs?: Readonly<Record<string, string>>;
};

export type SmtpChannelConfig = {
  readonly type: 'SMTP';
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly from: string;
  readonly to: readonly string[];
  readonly username?: string;
  readonly hasPassword: boolean;
};

export type ConsoleChannelConfig = {
  readonly type: 'CONSOLE';
};

export type TelegramChannelConfig = {
  readonly type: 'TELEGRAM';
  readonly chatId: string;
  readonly hasBotToken: boolean;
};

export type SlackChannelConfig = {
  readonly type: 'SLACK';
  readonly url: string;
  readonly hasEncryptedUrl: boolean;
};

export type DiscordChannelConfig = {
  readonly type: 'DISCORD';
  readonly url: string;
  readonly hasEncryptedUrl: boolean;
};

export type ChannelConfig =
  | WebhookChannelConfig
  | SmtpChannelConfig
  | ConsoleChannelConfig
  | TelegramChannelConfig
  | SlackChannelConfig
  | DiscordChannelConfig;

export type ChannelInput = {
  readonly key: string;
  readonly name: string;
  readonly source: MonitorSource;
  readonly enabled?: boolean;
  readonly config: ChannelConfig;
};

export type StoredChannel = {
  id: number;
  key: string;
  name: string;
  source: MonitorSource;
  type: ChannelType;
  enabled: boolean;
  config: ChannelConfig;
  createdAt: number;
  updatedAt: number;
};

export type OutboxTransition = 'INCIDENT_OPENED' | 'INCIDENT_RESOLVED';
export type OutboxState = 'PENDING' | 'RETRYING' | 'DELIVERED' | 'FAILED';

export type OutboxPayload = {
  readonly monitorKey: string;
  readonly monitorName: string;
  readonly monitorType: MonitorConfig['type'];
  readonly transition: OutboxTransition;
  readonly incidentId: number;
  readonly firstFailureAt: number;
  readonly confirmedAt: number;
  readonly resolvedAt: number | null;
  readonly resolutionReason: ResolutionReason | null;
  readonly errorCode: string | null;
  readonly statusCode: number | null;
  readonly daysRemaining: number | null;
};

export type StoredOutboxEntry = {
  id: number;
  idempotencyKey: string;
  monitorId: number;
  monitorKey: string;
  channelKey: string;
  incidentId: number | null;
  transition: OutboxTransition;
  payload: OutboxPayload;
  state: OutboxState;
  attempts: number;
  nextRetryAt: number | null;
  lastError: string | null;
  deliveredAt: number | null;
  createdAt: number;
  updatedAt: number;
};

export type HeartbeatTokenInfo = {
  monitorId: number;
  tokenPreview: string;
  createdAt: number;
  rotatedAt: number | null;
};

export type StoredUser = {
  id: number;
  username: string;
  role: 'admin';
  createdAt: number;
  updatedAt: number;
};

export type TransitionCommit = {
  checkId: number;
  state: MonitorState;
  incident: StoredIncident | undefined;
  openedIncident?: StoredIncident;
  resolvedIncident?: StoredIncident;
  enqueuedOutbox?: StoredOutboxEntry[];
};
