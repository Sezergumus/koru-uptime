// Defines persisted monitoring records without depending on a database adapter.
import type { Monitor, ProbeResult } from './types.ts';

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
  readonly config: Monitor;
  readonly intervalSeconds?: number;
  readonly failureThreshold?: number;
  readonly recoveryThreshold?: number;
};

export type StoredMonitor = {
  id: number;
  key: string;
  name: string;
  source: MonitorSource;
  config: Monitor;
  mode: MonitorMode;
  intervalSeconds: number;
  failureThreshold: number;
  recoveryThreshold: number;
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

export type TransitionCommit = {
  checkId: number;
  state: MonitorState;
  incident: StoredIncident | undefined;
  openedIncident?: StoredIncident;
  resolvedIncident?: StoredIncident;
};
