// Persists monitor history behind exclusive ownership and connection-scoped statements.
import { closeSync, lstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type {
  MaintenanceOptions,
  MaintenanceResult,
  Rollup,
} from '../shared/rollupTypes.ts';
import type {
  ChannelInput,
  HeartbeatTokenInfo,
  MonitorInput,
  MonitorMode,
  MonitorState,
  OutboxPayload,
  OutboxState,
  OutboxTransition,
  ResolutionReason,
  StoredChannel,
  StoredCheck,
  StoredIncident,
  StoredMonitor,
  StoredOutboxEntry,
  StoredUser,
  TransitionCommit,
  TransitionState,
} from '../shared/storageTypes.ts';
import type { AnyErrorCode, ProbeResult } from '../shared/types.ts';
import {
  decryptSecret,
  encryptSecret,
  generateToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './crypto.ts';
import { EngineLock } from './engineLock.ts';
import { applyMigrations } from './migrations/index.ts';
import { RollupStorage } from './rollup.ts';
import { StorageError } from './storageError.ts';
import {
  integer,
  invalid,
  normalizeChannelConfig,
  normalizeChannelInput,
  normalizeMonitorConfig,
  normalizeMonitorInput,
  validateResult,
} from './storageValidation.ts';

export const DATABASE_FILE = 'koru.db';

type MonitorRow = Omit<
  StoredMonitor,
  'config' | 'publishedOnStatusPage' | 'channels'
> & {
  configJson: string;
  publishedOnStatusPage: number;
  channelsJson: string;
};
type CheckRow = {
  id: number;
  monitorId: number;
  checkedAt: number;
  latencyMs: number;
  status: 'UP' | 'DEGRADED' | 'DOWN';
  errorCode: AnyErrorCode | null;
  statusCode: number | null;
  daysRemaining: number | null;
};
type ChannelRow = Omit<StoredChannel, 'enabled' | 'config'> & {
  enabled: number;
  configJson: string;
};
type OutboxRow = Omit<StoredOutboxEntry, 'payload'> & { payloadJson: string };

const MONITOR_COLUMNS = `id, key, name, source, config AS configJson, mode,
  interval_seconds AS intervalSeconds, failure_threshold AS failureThreshold,
  recovery_threshold AS recoveryThreshold, project, group_name AS "group",
  published_on_status_page AS publishedOnStatusPage, channels AS channelsJson,
  created_at AS createdAt, updated_at AS updatedAt`;
const STATE_COLUMNS = `monitor_id AS monitorId, health, failure_streak AS failureStreak,
  recovery_streak AS recoveryStreak, first_failure_at AS firstFailureAt,
  last_checked_at AS lastCheckedAt, last_transition_at AS lastTransitionAt,
  observed_since AS observedSince, stale_after AS staleAfter`;
const INCIDENT_COLUMNS = `id, monitor_id AS monitorId, first_failure_at AS firstFailureAt,
  confirmed_at AS confirmedAt, resolved_at AS resolvedAt, resolution_reason AS resolutionReason`;
const CHANNEL_COLUMNS = `id, key, name, source, type, enabled, config AS configJson,
  created_at AS createdAt, updated_at AS updatedAt`;
const OUTBOX_COLUMNS = `id, idempotency_key AS idempotencyKey, monitor_id AS monitorId,
  monitor_key AS monitorKey, channel_key AS channelKey, incident_id AS incidentId,
  transition, payload AS payloadJson, state, attempts, next_retry_at AS nextRetryAt,
  last_error AS lastError, delivered_at AS deliveredAt, created_at AS createdAt,
  updated_at AS updatedAt`;

function prepareStatements(db: Database.Database) {
  const prepare = <Row>(sql: string) => db.prepare<unknown[], Row>(sql);
  return {
    monitor: prepare<MonitorRow>(
      `SELECT ${MONITOR_COLUMNS} FROM monitors WHERE key = ?`,
    ),
    monitors: prepare<MonitorRow>(`SELECT ${MONITOR_COLUMNS} FROM monitors
      WHERE (@includeArchived = 1 OR mode <> 'ARCHIVED') AND key > @afterKey ORDER BY key LIMIT @limit`),
    insertMonitor: prepare<MonitorRow>(`INSERT INTO monitors
      (key, name, source, type, config, interval_seconds, failure_threshold, recovery_threshold,
       project, group_name, published_on_status_page, channels, created_at, updated_at)
      VALUES (@key, @name, @source, @type, @config, @intervalSeconds, @failureThreshold, @recoveryThreshold,
              @project, @group, @publishedOnStatusPage, @channels, @now, @now)
      RETURNING ${MONITOR_COLUMNS}`),
    insertState: prepare<never>(
      'INSERT INTO monitor_state (monitor_id) VALUES (?)',
    ),
    state: prepare<MonitorState>(
      `SELECT ${STATE_COLUMNS} FROM monitor_state WHERE monitor_id = ?`,
    ),
    updateMonitor:
      prepare<never>(`UPDATE monitors SET name = @name, type = @type, config = @config,
      interval_seconds = @intervalSeconds, failure_threshold = @failureThreshold,
      recovery_threshold = @recoveryThreshold, project = @project, group_name = @group,
      published_on_status_page = @publishedOnStatusPage, channels = @channels, updated_at = @now WHERE id = @id`),
    publishMonitor: prepare<never>(
      'UPDATE monitors SET published_on_status_page = ?, updated_at = ? WHERE id = ?',
    ),
    mode: prepare<never>(
      'UPDATE monitors SET mode = ?, updated_at = ? WHERE id = ?',
    ),
    resetState: prepare<never>(`UPDATE monitor_state SET health = @health,
      failure_streak = 0, recovery_streak = 0, first_failure_at = NULL,
      last_checked_at = NULL, last_transition_at = @now, observed_since = NULL, stale_after = NULL
      WHERE monitor_id = @monitorId`),
    restart:
      prepare<never>(`UPDATE monitor_state SET health = 'UNKNOWN', failure_streak = 0,
      recovery_streak = 0, first_failure_at = NULL, last_checked_at = NULL,
      observed_since = NULL, stale_after = NULL,
      last_transition_at = max(@now, coalesce(last_transition_at, 0), coalesce(last_checked_at, 0))
      WHERE monitor_id IN (SELECT id FROM monitors WHERE mode = 'ACTIVE')`),
    insertCheck: prepare<{ id: number }>(`INSERT INTO checks
      (monitor_id, checked_at, latency_ms, status, error_code, status_code, days_remaining)
      VALUES (@monitorId, @checkedAt, @latencyMs, @status, @errorCode, @statusCode, @daysRemaining) RETURNING id`),
    checked: prepare<never>(`UPDATE monitor_state SET
      last_checked_at = max(coalesce(last_checked_at, 0), @checkedAt),
      stale_after = CASE WHEN health = 'UNKNOWN' THEN NULL
        ELSE max(coalesce(last_checked_at, 0), @checkedAt) + @freshness END WHERE monitor_id = @monitorId`),
    checks:
      prepare<CheckRow>(`SELECT id, monitor_id AS monitorId, checked_at AS checkedAt,
      latency_ms AS latencyMs, status, error_code AS errorCode, status_code AS statusCode, days_remaining AS daysRemaining
      FROM checks WHERE monitor_id = @monitorId AND (@beforeId IS NULL OR id < @beforeId) ORDER BY id DESC LIMIT @limit`),
    transition:
      prepare<never>(`UPDATE monitor_state SET health = @health, failure_streak = @failureStreak,
      recovery_streak = @recoveryStreak, first_failure_at = @firstFailureAt,
      last_checked_at = @checkedAt, last_transition_at = @checkedAt, observed_since = @checkedAt,
      stale_after = @staleAfter WHERE monitor_id = @monitorId`),
    openIncident: prepare<StoredIncident>(
      `SELECT ${INCIDENT_COLUMNS} FROM incidents WHERE monitor_id = ? AND resolved_at IS NULL`,
    ),
    incidentById: prepare<StoredIncident>(
      `SELECT ${INCIDENT_COLUMNS} FROM incidents WHERE id = ?`,
    ),
    insertIncident:
      prepare<StoredIncident>(`INSERT INTO incidents (monitor_id, first_failure_at, confirmed_at)
      VALUES (?, ?, ?) RETURNING ${INCIDENT_COLUMNS}`),
    resolveIncident:
      prepare<never>(`UPDATE incidents SET resolved_at = max(@now, confirmed_at), resolution_reason = @reason
      WHERE monitor_id = @monitorId AND resolved_at IS NULL`),
    incidents:
      prepare<StoredIncident>(`SELECT ${INCIDENT_COLUMNS} FROM incidents
      WHERE monitor_id = @monitorId AND (@beforeId IS NULL OR id < @beforeId) ORDER BY id DESC LIMIT @limit`),
    allIncidents: prepare<
      StoredIncident & {
        monitorKey: string;
        monitorName: string;
        monitorType: string;
      }
    >(`SELECT i.id, i.monitor_id AS monitorId, i.first_failure_at AS firstFailureAt,
      i.confirmed_at AS confirmedAt, i.resolved_at AS resolvedAt, i.resolution_reason AS resolutionReason,
      m.key AS monitorKey, m.name AS monitorName, m.type AS monitorType
      FROM incidents i JOIN monitors m ON m.id = i.monitor_id
      WHERE (@beforeId IS NULL OR i.id < @beforeId) ORDER BY i.id DESC LIMIT @limit`),
    upsertSecret:
      prepare<never>(`INSERT INTO secrets (scope, owner_key, field, ciphertext, updated_at)
      VALUES (@scope, @ownerKey, @field, @ciphertext, @now)
      ON CONFLICT(scope, owner_key, field) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`),
    getSecret: prepare<{ ciphertext: string }>(
      'SELECT ciphertext FROM secrets WHERE scope = ? AND owner_key = ? AND field = ?',
    ),
    deleteSecretField: prepare<never>(
      'DELETE FROM secrets WHERE scope = ? AND owner_key = ? AND field = ?',
    ),
    deleteSecretsOwner: prepare<never>(
      'DELETE FROM secrets WHERE scope = ? AND owner_key = ?',
    ),
    channel: prepare<ChannelRow>(
      `SELECT ${CHANNEL_COLUMNS} FROM channels WHERE key = ?`,
    ),
    channels: prepare<ChannelRow>(
      `SELECT ${CHANNEL_COLUMNS} FROM channels ORDER BY key`,
    ),
    insertChannel: prepare<ChannelRow>(`INSERT INTO channels
      (key, name, source, type, enabled, config, created_at, updated_at)
      VALUES (@key, @name, @source, @type, @enabled, @config, @now, @now)
      RETURNING ${CHANNEL_COLUMNS}`),
    updateChannel: prepare<ChannelRow>(`UPDATE channels
      SET name = @name, source = @source, type = @type, enabled = @enabled, config = @config, updated_at = @now
      WHERE key = @key RETURNING ${CHANNEL_COLUMNS}`),
    deleteChannel: prepare<never>('DELETE FROM channels WHERE key = ?'),
    insertOutbox: prepare<OutboxRow>(`INSERT INTO notification_outbox
      (idempotency_key, monitor_id, monitor_key, channel_key, incident_id, transition, payload, state, attempts, next_retry_at, created_at, updated_at)
      VALUES (@idempotencyKey, @monitorId, @monitorKey, @channelKey, @incidentId, @transition, @payload, 'PENDING', 0, @now, @now, @now)
      ON CONFLICT(idempotency_key) DO NOTHING
      RETURNING ${OUTBOX_COLUMNS}`),
    dueOutbox:
      prepare<OutboxRow>(`SELECT ${OUTBOX_COLUMNS} FROM notification_outbox
      WHERE state IN ('PENDING', 'RETRYING') AND (next_retry_at IS NULL OR next_retry_at <= @now)
      ORDER BY id ASC LIMIT @limit`),
    listOutbox:
      prepare<OutboxRow>(`SELECT ${OUTBOX_COLUMNS} FROM notification_outbox
      WHERE (@beforeId IS NULL OR id < @beforeId) ORDER BY id DESC LIMIT @limit`),
    markOutboxDelivered: prepare<OutboxRow>(`UPDATE notification_outbox
      SET state = 'DELIVERED', attempts = attempts + 1, next_retry_at = NULL, last_error = NULL,
          delivered_at = max(created_at, @now), updated_at = max(created_at, @now)
      WHERE id = @id RETURNING ${OUTBOX_COLUMNS}`),
    markOutboxRetry: prepare<OutboxRow>(`UPDATE notification_outbox
      SET state = @state, attempts = @attempts, next_retry_at = @nextRetryAt,
          last_error = @lastError, updated_at = max(created_at, @now)
      WHERE id = @id RETURNING ${OUTBOX_COLUMNS}`),
    channelLastDelivered: prepare<{ deliveredAt: number | null }>(
      `SELECT max(delivered_at) AS deliveredAt FROM notification_outbox
       WHERE channel_key = ? AND state = 'DELIVERED'`,
    ),
    channelPendingCount: prepare<{ count: number }>(
      `SELECT count(*) AS count FROM notification_outbox
       WHERE channel_key = ? AND state IN ('PENDING', 'RETRYING')`,
    ),
    heartbeatInfo: prepare<HeartbeatTokenInfo>(`SELECT monitor_id AS monitorId,
      token_preview AS tokenPreview, created_at AS createdAt, rotated_at AS rotatedAt
      FROM heartbeat_tokens WHERE monitor_id = ?`),
    insertHeartbeatToken: prepare<never>(`INSERT INTO heartbeat_tokens
      (monitor_id, token_hash, token_preview, created_at, rotated_at)
      VALUES (@monitorId, @tokenHash, @tokenPreview, @now, @rotatedAt)
      ON CONFLICT(monitor_id) DO UPDATE SET
        token_hash = excluded.token_hash,
        token_preview = excluded.token_preview,
        rotated_at = excluded.rotated_at`),
    monitorByHeartbeatHash: prepare<MonitorRow>(`SELECT ${MONITOR_COLUMNS.split(
      ',',
    )
      .map((part) => `m.${part.trim()}`)
      .join(', ')}
      FROM monitors m JOIN heartbeat_tokens ht ON ht.monitor_id = m.id
      WHERE ht.token_hash = ?`),
    adminCount: prepare<{ count: number }>(
      "SELECT count(*) AS count FROM users WHERE role = 'admin'",
    ),
    userByName: prepare<StoredUser & { passwordHash: string }>(
      'SELECT id, username, role, password_hash AS passwordHash, created_at AS createdAt, updated_at AS updatedAt FROM users WHERE username = ?',
    ),
    upsertAdminUser:
      prepare<StoredUser>(`INSERT INTO users (username, password_hash, role, created_at, updated_at)
      VALUES (@username, @passwordHash, 'admin', @now, @now)
      ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, updated_at = excluded.updated_at
      RETURNING id, username, role, created_at AS createdAt, updated_at AS updatedAt`),
    insertSession: prepare<never>(
      'INSERT INTO sessions (id, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    ),
    sessionUser:
      prepare<StoredUser>(`SELECT u.id, u.username, u.role, u.created_at AS createdAt, u.updated_at AS updatedAt
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ?`),
    revokeSession: prepare<never>(
      'UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
    ),
  };
}

function monitorFromRow(row: MonitorRow): StoredMonitor {
  const { configJson, publishedOnStatusPage, channelsJson, ...monitor } = row;
  return {
    ...monitor,
    config: normalizeMonitorConfig(JSON.parse(configJson)),
    publishedOnStatusPage: publishedOnStatusPage === 1,
    channels: JSON.parse(channelsJson) as string[],
  };
}

function channelFromRow(row: ChannelRow): StoredChannel {
  const { enabled, configJson, ...channel } = row;
  return {
    ...channel,
    enabled: enabled === 1,
    config: normalizeChannelConfig(JSON.parse(configJson)),
  };
}

function outboxFromRow(row: OutboxRow): StoredOutboxEntry {
  const { payloadJson, ...entry } = row;
  return {
    ...entry,
    payload: JSON.parse(payloadJson) as OutboxPayload,
  };
}

function checkFromRow(row: CheckRow): StoredCheck {
  const timing = {
    checkedAt: row.checkedAt,
    latencyMs: row.latencyMs,
    ...(row.statusCode === null ? {} : { statusCode: row.statusCode }),
    ...(row.daysRemaining === null ? {} : { daysRemaining: row.daysRemaining }),
  };
  if (row.status === 'UP')
    return {
      id: row.id,
      monitorId: row.monitorId,
      result: { status: 'UP', ...timing },
    };
  if (row.errorCode === null)
    throw new StorageError(
      'SCHEMA_INVALID',
      'A failed stored check has no diagnostic code.',
    );
  return {
    id: row.id,
    monitorId: row.monitorId,
    result: { status: row.status, errorCode: row.errorCode, ...timing },
  };
}

export class KoruDatabase {
  readonly dataDirectory: string;
  readonly filename: string;
  readonly schemaVersion: number;
  private readonly connection: Database.Database;
  private readonly ownership: EngineLock;
  private readonly statements: ReturnType<typeof prepareStatements>;
  private readonly rollups: RollupStorage;
  private closed = false;

  private constructor(
    connection: Database.Database,
    ownership: EngineLock,
    version: number,
  ) {
    this.connection = connection;
    this.ownership = ownership;
    this.dataDirectory = ownership.dataDirectory;
    this.filename = join(this.dataDirectory, DATABASE_FILE);
    this.schemaVersion = version;
    this.statements = prepareStatements(connection);
    this.rollups = new RollupStorage(connection);
  }

  static open(directory: string): KoruDatabase {
    const ownership = EngineLock.acquire(directory);
    let connection: Database.Database | undefined;
    try {
      const filename = join(ownership.dataDirectory, DATABASE_FILE);
      try {
        closeSync(openSync(filename, 'wx', 0o600));
      } catch (error) {
        if (
          !(
            error instanceof Error &&
            'code' in error &&
            error.code === 'EEXIST'
          )
        )
          throw error;
        if (!lstatSync(filename).isFile())
          invalid('Database path must be a regular local file.');
      }
      connection = new Database(filename);
      configureDatabase(connection);
      const version = applyMigrations(connection);
      return new KoruDatabase(connection, ownership, version);
    } catch (cause) {
      try {
        connection?.close();
      } finally {
        ownership.release();
      }
      if (cause instanceof StorageError) throw cause;
      throw new StorageError(
        'DATABASE_ERROR',
        'Cannot open the database. Check storage availability and database integrity.',
        { cause },
      );
    }
  }

  assertOwned(): void {
    if (this.closed)
      throw new StorageError(
        'DATABASE_CLOSED',
        'Database is closed. Open a new storage instance.',
      );
    this.ownership.assertOwned();
  }

  createMonitor(input: MonitorInput): StoredMonitor {
    return this.perform(() => {
      const monitor = normalizeMonitorInput(input);
      return this.connection
        .transaction(() => {
          const row = this.statements.insertMonitor.get({
            ...monitor,
            type: monitor.config.type,
            config: JSON.stringify(monitor.config),
            publishedOnStatusPage: monitor.publishedOnStatusPage ? 1 : 0,
            channels: JSON.stringify(monitor.channels),
            now: Math.floor(Date.now() / 1000),
          });
          if (!row)
            throw new StorageError(
              'DATABASE_ERROR',
              'Monitor insertion returned no record.',
            );
          this.statements.insertState.run(row.id);
          return monitorFromRow(row);
        })
        .immediate();
    });
  }

  // Groups public operations into one rollback boundary; nested storage calls become savepoints.
  atomically<T>(operation: () => T): T {
    return this.perform(() =>
      this.connection.transaction(operation).immediate(),
    );
  }

  getMonitor(key: string): StoredMonitor | undefined {
    return this.perform(() => {
      const row = this.statements.monitor.get(key);
      return row ? monitorFromRow(row) : undefined;
    });
  }

  listMonitors(
    options: {
      includeArchived?: boolean;
      afterKey?: string;
      limit?: number;
    } = {},
  ): StoredMonitor[] {
    return this.perform(() =>
      this.statements.monitors
        .all({
          includeArchived: options.includeArchived ? 1 : 0,
          afterKey: options.afterKey ?? '',
          limit: integer(options.limit ?? 200, 'Monitor list limit', 1, 1000),
        })
        .map(monitorFromRow),
    );
  }

  updateMonitor(
    key: string,
    input: Omit<MonitorInput, 'key' | 'source'>,
  ): StoredMonitor {
    return this.perform(() =>
      this.connection
        .transaction(() => {
          const existing = this.requireMonitor(key);
          const monitor = normalizeMonitorInput({
            ...input,
            key,
            source: existing.source,
          });
          const previous = this.requireState(existing.id);
          const now = Math.max(
            Math.floor(Date.now() / 1000),
            existing.updatedAt,
            previous.lastTransitionAt ?? 0,
            previous.lastCheckedAt ?? 0,
          );
          const configurationChanged =
            JSON.stringify(monitor.config) !==
              JSON.stringify(existing.config) ||
            monitor.intervalSeconds !== existing.intervalSeconds ||
            monitor.failureThreshold !== existing.failureThreshold ||
            monitor.recoveryThreshold !== existing.recoveryThreshold;
          this.statements.updateMonitor.run({
            ...monitor,
            id: existing.id,
            type: monitor.config.type,
            config: JSON.stringify(monitor.config),
            publishedOnStatusPage: monitor.publishedOnStatusPage ? 1 : 0,
            channels: JSON.stringify(monitor.channels),
            now,
          });
          if (configurationChanged) {
            this.statements.resolveIncident.run({
              monitorId: existing.id,
              now,
              reason: 'configuration_changed',
            });
            this.statements.resetState.run({
              monitorId: existing.id,
              now,
              health: 'UNKNOWN',
            });
            this.rollups.observe(
              existing.id,
              now,
              existing.mode === 'ACTIVE' ? 'UNKNOWN' : existing.mode,
              null,
            );
          }
          return this.requireMonitor(key);
        })
        .immediate(),
    );
  }

  setMonitorMode(key: string, mode: MonitorMode): StoredMonitor {
    return this.perform(() =>
      this.connection
        .transaction(() => {
          if (!['ACTIVE', 'PAUSED', 'MAINTENANCE', 'ARCHIVED'].includes(mode))
            invalid('Monitor mode is invalid.');
          const monitor = this.requireMonitor(key);
          if (mode === monitor.mode) return monitor;
          const state = this.requireState(monitor.id);
          const now = Math.max(
            Math.floor(Date.now() / 1000),
            monitor.updatedAt,
            state.lastTransitionAt ?? 0,
            state.lastCheckedAt ?? 0,
          );
          if (mode !== 'ACTIVE') {
            this.statements.resolveIncident.run({
              monitorId: monitor.id,
              now,
              reason: mode.toLowerCase(),
            });
          }
          this.statements.mode.run(mode, now, monitor.id);
          this.statements.resetState.run({
            monitorId: monitor.id,
            now,
            health: mode === 'ACTIVE' ? 'UNKNOWN' : state.health,
          });
          this.rollups.observe(
            monitor.id,
            now,
            mode === 'ACTIVE' ? 'UNKNOWN' : mode,
            null,
          );
          return this.requireMonitor(key);
        })
        .immediate(),
    );
  }

  getState(key: string): MonitorState | undefined {
    return this.perform(() => {
      const monitor = this.statements.monitor.get(key);
      return monitor ? this.requireState(monitor.id) : undefined;
    });
  }

  recordCheck(key: string, result: ProbeResult): number | null {
    return this.appendChecks([{ key, result }])[0] ?? null;
  }

  appendChecks(
    entries: readonly { key: string; result: ProbeResult }[],
  ): number[] {
    return this.perform(() => {
      if (entries.length > 1000)
        invalid('Write a maximum of 1000 checks per transaction.');
      return this.connection
        .transaction(() => {
          const ids: number[] = [];
          for (const entry of entries) {
            validateResult(entry.result);
            if (entry.result.status === 'CANCELLED') continue;
            const monitor = this.requireActive(entry.key);
            ids.push(this.insertCheck(monitor.id, entry.result));
            const freshness =
              monitor.config.type === 'HEARTBEAT'
                ? monitor.config.expectedEverySeconds +
                  monitor.config.graceSeconds
                : monitor.intervalSeconds * 2;
            this.statements.checked.run({
              monitorId: monitor.id,
              checkedAt: entry.result.checkedAt,
              freshness,
            });
            const state = this.requireState(monitor.id);
            this.rollups.observe(
              monitor.id,
              entry.result.checkedAt,
              state.health,
              (state.lastCheckedAt ?? entry.result.checkedAt) + freshness,
            );
          }
          return ids;
        })
        .immediate();
    });
  }

  listChecks(
    key: string,
    options: { beforeId?: number; limit?: number } = {},
  ): StoredCheck[] {
    return this.perform(() =>
      this.statements.checks
        .all({
          monitorId: this.requireMonitor(key).id,
          beforeId:
            options.beforeId === undefined
              ? null
              : integer(options.beforeId, 'Check cursor', 1),
          limit: integer(options.limit ?? 100, 'Check list limit', 1, 1000),
        })
        .map(checkFromRow),
    );
  }

  commitTransition(
    key: string,
    result: ProbeResult,
    state: TransitionState,
  ): TransitionCommit {
    return this.perform(() =>
      this.connection
        .transaction(() => {
          validateResult(result);
          if (result.status === 'CANCELLED')
            throw new StorageError(
              'INVALID_TRANSITION',
              'A cancelled check cannot change monitor health.',
            );
          const monitor = this.requireActive(key);
          const previous = this.requireState(monitor.id);
          integer(state.failureStreak, 'Failure streak');
          integer(state.recoveryStreak, 'Recovery streak');
          if (state.firstFailureAt !== null)
            integer(
              state.firstFailureAt,
              'First failure timestamp',
              0,
              result.checkedAt,
            );
          if (
            state.health !== result.status ||
            previous.health === state.health ||
            result.checkedAt < (previous.lastTransitionAt ?? 0) ||
            result.checkedAt < (previous.lastCheckedAt ?? 0)
          ) {
            throw new StorageError(
              'INVALID_TRANSITION',
              'A transition must change health to the triggering result and must not precede the last saved observation.',
            );
          }
          if (
            state.health === 'DOWN'
              ? state.firstFailureAt === null ||
                state.failureStreak < monitor.failureThreshold ||
                state.recoveryStreak !== 0
              : state.failureStreak !== 0 ||
                state.firstFailureAt !== null ||
                state.recoveryStreak < 1 ||
                ((previous.health === 'DOWN' ||
                  previous.health === 'UNKNOWN') &&
                  state.recoveryStreak < monitor.recoveryThreshold)
          ) {
            throw new StorageError(
              'INVALID_TRANSITION',
              'Transition counters do not satisfy the configured confirmation thresholds.',
            );
          }
          const checkId = this.insertCheck(monitor.id, result);
          const freshness =
            monitor.config.type === 'HEARTBEAT'
              ? monitor.config.expectedEverySeconds +
                monitor.config.graceSeconds
              : monitor.intervalSeconds * 2;
          this.statements.transition.run({
            ...state,
            monitorId: monitor.id,
            checkedAt: result.checkedAt,
            staleAfter: result.checkedAt + freshness,
          });
          this.rollups.observe(
            monitor.id,
            result.checkedAt,
            state.health,
            result.checkedAt + freshness,
          );
          const existing = this.statements.openIncident.get(monitor.id);
          let openedIncident: StoredIncident | undefined;
          let resolvedIncident: StoredIncident | undefined;
          if (state.health === 'DOWN' && !existing) {
            openedIncident = this.statements.insertIncident.get(
              monitor.id,
              state.firstFailureAt,
              result.checkedAt,
            );
          } else if (state.health !== 'DOWN' && existing) {
            this.statements.resolveIncident.run({
              monitorId: monitor.id,
              now: result.checkedAt,
              reason: 'recovered' satisfies ResolutionReason,
            });
            resolvedIncident = this.statements.incidentById.get(existing.id);
          }
          const enqueuedOutbox: StoredOutboxEntry[] = [];
          const transitionIncident = openedIncident ?? resolvedIncident;
          const transitionKind: OutboxTransition | undefined = openedIncident
            ? 'INCIDENT_OPENED'
            : resolvedIncident
              ? 'INCIDENT_RESOLVED'
              : undefined;
          if (transitionIncident && transitionKind) {
            const payload: OutboxPayload = {
              monitorKey: monitor.key,
              monitorName: monitor.name,
              monitorType: monitor.config.type,
              transition: transitionKind,
              incidentId: transitionIncident.id,
              firstFailureAt: transitionIncident.firstFailureAt,
              confirmedAt: transitionIncident.confirmedAt,
              resolvedAt: transitionIncident.resolvedAt,
              resolutionReason: transitionIncident.resolutionReason,
              errorCode: 'errorCode' in result ? result.errorCode : null,
              statusCode: result.statusCode ?? null,
              daysRemaining: result.daysRemaining ?? null,
            };
            const payloadJson = JSON.stringify(payload);
            const suffix =
              transitionKind === 'INCIDENT_OPENED' ? 'opened' : 'resolved';
            for (const channelKey of monitor.channels) {
              const ch = this.statements.channel.get(channelKey);
              if (ch?.enabled !== 1) continue;
              const inserted = this.statements.insertOutbox.get({
                idempotencyKey: `incident:${transitionIncident.id}:${suffix}:${channelKey}`,
                monitorId: monitor.id,
                monitorKey: monitor.key,
                channelKey,
                incidentId: transitionIncident.id,
                transition: transitionKind,
                payload: payloadJson,
                now: result.checkedAt,
              });
              if (inserted) {
                enqueuedOutbox.push(outboxFromRow(inserted));
              }
            }
          }
          return {
            checkId,
            state: this.requireState(monitor.id),
            incident: this.statements.openIncident.get(monitor.id),
            ...(openedIncident ? { openedIncident } : {}),
            ...(resolvedIncident ? { resolvedIncident } : {}),
            ...(enqueuedOutbox.length > 0 ? { enqueuedOutbox } : {}),
          };
        })
        .immediate(),
    );
  }

  getOpenIncident(key: string): StoredIncident | undefined {
    return this.perform(() =>
      this.statements.openIncident.get(this.requireMonitor(key).id),
    );
  }

  listIncidents(
    key: string,
    options: { beforeId?: number; limit?: number } = {},
  ): StoredIncident[] {
    return this.perform(() =>
      this.statements.incidents.all({
        monitorId: this.requireMonitor(key).id,
        beforeId:
          options.beforeId === undefined
            ? null
            : integer(options.beforeId, 'Incident cursor', 1),
        limit: integer(options.limit ?? 100, 'Incident list limit', 1, 1000),
      }),
    );
  }

  resetForRestart(at = Math.floor(Date.now() / 1000)): void {
    this.perform(() => {
      this.connection
        .transaction(() => {
          this.rollups.restart(integer(at, 'Restart timestamp'));
          this.statements.restart.run({ now: at });
        })
        .immediate();
    });
  }

  finishObservation(at = Math.floor(Date.now() / 1000)): void {
    this.perform(() =>
      this.connection
        .transaction(() =>
          this.rollups.finish(integer(at, 'Shutdown timestamp')),
        )
        .immediate(),
    );
  }

  runMaintenance(options: MaintenanceOptions = {}): MaintenanceResult {
    return this.perform(() => this.rollups.run(options));
  }

  listRollups(
    key: string,
    resolution: 'hourly' | 'daily',
    options: { start?: number; end?: number; limit?: number } = {},
  ): Rollup[] {
    return this.perform(() => {
      if (resolution !== 'hourly' && resolution !== 'daily')
        invalid('Roll-up resolution must be hourly or daily.');
      return this.rollups.list(
        this.requireMonitor(key).id,
        resolution,
        options,
      );
    });
  }

  setMonitorPublished(key: string, published: boolean): StoredMonitor {
    return this.perform(() => {
      if (typeof published !== 'boolean') {
        invalid('Status page publication flag must be a boolean.');
      }
      const monitor = this.requireMonitor(key);
      if (monitor.publishedOnStatusPage === published) return monitor;
      const now = Math.max(Math.floor(Date.now() / 1000), monitor.updatedAt);
      this.statements.publishMonitor.run(published ? 1 : 0, now, monitor.id);
      return this.requireMonitor(key);
    });
  }

  listAllIncidents(options: { beforeId?: number; limit?: number } = {}) {
    return this.perform(() =>
      this.statements.allIncidents.all({
        beforeId:
          options.beforeId === undefined
            ? null
            : integer(options.beforeId, 'Incident cursor', 1),
        limit: integer(options.limit ?? 100, 'Incident list limit', 1, 1000),
      }),
    );
  }

  setSecret(
    scope: 'monitor' | 'channel',
    ownerKey: string,
    field: string,
    plaintext: string,
    secretKey: Buffer,
  ): void {
    this.perform(() => {
      const aad = `${scope}:${ownerKey}:${field}`;
      const ciphertext = encryptSecret(plaintext, secretKey, aad);
      this.statements.upsertSecret.run({
        scope,
        ownerKey,
        field,
        ciphertext,
        now: Math.floor(Date.now() / 1000),
      });
    });
  }

  getSecret(
    scope: 'monitor' | 'channel',
    ownerKey: string,
    field: string,
    secretKey: Buffer,
  ): string | undefined {
    return this.perform(() => {
      const row = this.statements.getSecret.get(scope, ownerKey, field);
      if (!row) return undefined;
      return decryptSecret(
        row.ciphertext,
        secretKey,
        `${scope}:${ownerKey}:${field}`,
      );
    });
  }

  hasSecret(
    scope: 'monitor' | 'channel',
    ownerKey: string,
    field: string,
  ): boolean {
    return this.perform(
      () => this.statements.getSecret.get(scope, ownerKey, field) !== undefined,
    );
  }

  deleteSecret(
    scope: 'monitor' | 'channel',
    ownerKey: string,
    field: string,
  ): void {
    this.perform(() => {
      this.statements.deleteSecretField.run(scope, ownerKey, field);
    });
  }

  deleteSecretsForOwner(scope: 'monitor' | 'channel', ownerKey: string): void {
    this.perform(() => {
      this.statements.deleteSecretsOwner.run(scope, ownerKey);
    });
  }

  getChannel(key: string): StoredChannel | undefined {
    return this.perform(() => {
      const row = this.statements.channel.get(key);
      return row ? channelFromRow(row) : undefined;
    });
  }

  listChannels(): StoredChannel[] {
    return this.perform(() =>
      this.statements.channels.all().map(channelFromRow),
    );
  }

  upsertChannel(input: ChannelInput): StoredChannel {
    return this.perform(() => {
      const channel = normalizeChannelInput(input);
      const now = Math.floor(Date.now() / 1000);
      return this.connection
        .transaction(() => {
          const existing = this.statements.channel.get(channel.key);
          const params = {
            key: channel.key,
            name: channel.name,
            source: channel.source,
            type: channel.config.type,
            enabled: channel.enabled ? 1 : 0,
            config: JSON.stringify(channel.config),
            now,
          };
          const row = existing
            ? this.statements.updateChannel.get(params)
            : this.statements.insertChannel.get(params);
          if (!row) {
            throw new StorageError(
              'DATABASE_ERROR',
              'Channel persistence returned no record.',
            );
          }
          return channelFromRow(row);
        })
        .immediate();
    });
  }

  deleteChannel(key: string): void {
    this.perform(() => {
      this.connection
        .transaction(() => {
          this.statements.deleteChannel.run(key);
          this.statements.deleteSecretsOwner.run('channel', key);
        })
        .immediate();
    });
  }

  getChannelLastDeliveredAt(channelKey: string): number | null {
    return this.perform(
      () =>
        this.statements.channelLastDelivered.get(channelKey)?.deliveredAt ??
        null,
    );
  }

  countPendingOutboxForChannel(channelKey: string): number {
    return this.perform(
      () => this.statements.channelPendingCount.get(channelKey)?.count ?? 0,
    );
  }

  listDueOutbox(now: number, limit = 20): StoredOutboxEntry[] {
    return this.perform(() =>
      this.statements.dueOutbox
        .all({
          now: integer(now, 'Outbox lookup timestamp'),
          limit: integer(limit, 'Outbox batch limit', 1, 200),
        })
        .map(outboxFromRow),
    );
  }

  listOutbox(
    options: { beforeId?: number; limit?: number } = {},
  ): StoredOutboxEntry[] {
    return this.perform(() =>
      this.statements.listOutbox
        .all({
          beforeId:
            options.beforeId === undefined
              ? null
              : integer(options.beforeId, 'Outbox cursor', 1),
          limit: integer(options.limit ?? 100, 'Outbox list limit', 1, 500),
        })
        .map(outboxFromRow),
    );
  }

  markOutboxDelivered(id: number, deliveredAt: number): StoredOutboxEntry {
    return this.perform(() => {
      const row = this.statements.markOutboxDelivered.get({
        id: integer(id, 'Outbox entry ID', 1),
        now: integer(deliveredAt, 'Delivery timestamp'),
      });
      if (!row) {
        throw new StorageError(
          'OUTBOX_NOT_FOUND',
          'Notification outbox entry was not found.',
        );
      }
      return outboxFromRow(row);
    });
  }

  markOutboxRetry(
    id: number,
    attempts: number,
    nextRetryAt: number | null,
    state: Extract<OutboxState, 'RETRYING' | 'FAILED'>,
    lastError: string,
    now: number,
  ): StoredOutboxEntry {
    return this.perform(() => {
      const row = this.statements.markOutboxRetry.get({
        id: integer(id, 'Outbox entry ID', 1),
        attempts: integer(attempts, 'Attempt count', 1),
        nextRetryAt:
          nextRetryAt === null ? null : integer(nextRetryAt, 'Next retry time'),
        state,
        lastError: lastError.slice(0, 500),
        now: integer(now, 'Retry update timestamp'),
      });
      if (!row) {
        throw new StorageError(
          'OUTBOX_NOT_FOUND',
          'Notification outbox entry was not found.',
        );
      }
      return outboxFromRow(row);
    });
  }

  ensureHeartbeatToken(
    key: string,
  ): { token: string; info: HeartbeatTokenInfo } | undefined {
    return this.perform(() => {
      const monitor = this.requireMonitor(key);
      if (monitor.config.type !== 'HEARTBEAT') return undefined;
      const existing = this.statements.heartbeatInfo.get(monitor.id);
      if (existing) return undefined;
      return this.writeHeartbeatToken(monitor.id, false);
    });
  }

  rotateHeartbeatToken(key: string): {
    token: string;
    info: HeartbeatTokenInfo;
  } {
    return this.perform(() => {
      const monitor = this.requireMonitor(key);
      if (monitor.config.type !== 'HEARTBEAT') {
        invalid('Only HEARTBEAT monitors have heartbeat tokens.');
      }
      return this.writeHeartbeatToken(monitor.id, true);
    });
  }

  getHeartbeatTokenInfo(key: string): HeartbeatTokenInfo | undefined {
    return this.perform(() => {
      const monitor = this.requireMonitor(key);
      return this.statements.heartbeatInfo.get(monitor.id);
    });
  }

  findMonitorByHeartbeatToken(rawToken: string): StoredMonitor | undefined {
    return this.perform(() => {
      if (!rawToken || rawToken.length > 256) return undefined;
      const row = this.statements.monitorByHeartbeatHash.get(
        hashToken(rawToken),
      );
      return row ? monitorFromRow(row) : undefined;
    });
  }

  hasAdminUser(): boolean {
    return this.perform(
      () => (this.statements.adminCount.get()?.count ?? 0) > 0,
    );
  }

  createOrResetAdminUser(username: string, password: string): StoredUser {
    return this.perform(() => {
      const normalized = username.trim();
      if (
        !normalized ||
        normalized.length > 64 ||
        !/^[a-zA-Z0-9._-]+$/.test(normalized)
      ) {
        invalid(
          'Username must be 1 to 64 ASCII letters, digits, dots, underscores, or hyphens.',
        );
      }
      const passwordHash = hashPassword(password);
      const now = Math.floor(Date.now() / 1000);
      const user = this.statements.upsertAdminUser.get({
        username: normalized,
        passwordHash,
        now,
      });
      if (!user) {
        throw new StorageError(
          'DATABASE_ERROR',
          'Admin user update returned no record.',
        );
      }
      return user;
    });
  }

  authenticateUser(username: string, password: string): StoredUser | undefined {
    return this.perform(() => {
      const row = this.statements.userByName.get(username.trim());
      if (!row || !verifyPassword(password, row.passwordHash)) {
        return undefined;
      }
      const { passwordHash: _ignored, ...user } = row;
      return user;
    });
  }

  createSession(
    userId: number,
    ttlSeconds = 86_400,
  ): { token: string; expiresAt: number } {
    return this.perform(() => {
      const token = generateToken(32);
      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + integer(ttlSeconds, 'Session TTL', 60, 2_592_000);
      this.statements.insertSession.run(
        hashToken(token),
        integer(userId, 'User ID', 1),
        expiresAt,
        now,
      );
      return { token, expiresAt };
    });
  }

  getSessionUser(
    rawToken: string,
    now = Math.floor(Date.now() / 1000),
  ): StoredUser | undefined {
    return this.perform(() => {
      if (!rawToken || rawToken.length > 256) return undefined;
      return this.statements.sessionUser.get(hashToken(rawToken), now);
    });
  }

  revokeSession(rawToken: string, now = Math.floor(Date.now() / 1000)): void {
    this.perform(() => {
      if (!rawToken) return;
      this.statements.revokeSession.run(now, hashToken(rawToken));
    });
  }

  getWalStatus(): {
    activeFrames: number;
    journalMode: string;
    synchronousMode: string;
  } {
    return this.perform(() => {
      const rows = this.connection.pragma('wal_checkpoint(NOOP)') as {
        log: number;
      }[];
      const activeFrames = rows[0]?.log ?? 0;
      const journalMode = String(
        this.connection.pragma('journal_mode', { simple: true }),
      ).toUpperCase();
      return {
        activeFrames,
        journalMode,
        synchronousMode: 'NORMAL',
      };
    });
  }

  rotateSecretKey(oldKey: Buffer, newKey: Buffer): number {
    return this.perform(() =>
      this.connection
        .transaction(() => {
          const rows = this.connection
            .prepare<
              [],
              {
                scope: string;
                owner_key: string;
                field: string;
                ciphertext: string;
              }
            >('SELECT scope, owner_key, field, ciphertext FROM secrets')
            .all();
          const now = Math.floor(Date.now() / 1000);
          for (const row of rows) {
            const aad = `${row.scope}:${row.owner_key}:${row.field}`;
            const plaintext = decryptSecret(row.ciphertext, oldKey, aad);
            const reencrypted = encryptSecret(plaintext, newKey, aad);
            this.statements.upsertSecret.run({
              scope: row.scope,
              ownerKey: row.owner_key,
              field: row.field,
              ciphertext: reencrypted,
              now,
            });
          }
          return rows.length;
        })
        .immediate(),
    );
  }

  async backupDatabase(destinationPath: string): Promise<void> {
    this.assertOwned();
    await this.connection.backup(destinationPath);
  }

  deleteMonitorHistory(key: string): void {
    this.perform(() =>
      this.connection
        .transaction(() => {
          const monitor = this.requireMonitor(key);
          if (monitor.mode !== 'ARCHIVED') {
            invalid(
              'Only ARCHIVED monitors can have their history permanently deleted.',
            );
          }
          for (const table of [
            'notification_outbox',
            'checks',
            'incidents',
            'coverage_spans',
            'coverage_cursor',
            'hourly_rollups',
            'daily_rollups',
            'rollup_work',
            'rollup_latency_work',
            'rollup_progress',
            'heartbeat_tokens',
            'monitor_state',
          ]) {
            this.connection
              .prepare(`DELETE FROM ${table} WHERE monitor_id = ?`)
              .run(monitor.id);
          }
          this.statements.deleteSecretsOwner.run('monitor', monitor.key);
          this.connection
            .prepare('DELETE FROM monitors WHERE id = ?')
            .run(monitor.id);
        })
        .immediate(),
    );
  }

  private writeHeartbeatToken(
    monitorId: number,
    rotated: boolean,
  ): { token: string; info: HeartbeatTokenInfo } {
    const token = `khb_${generateToken(24)}`;
    const preview = `${token.slice(0, 8)}...${token.slice(-4)}`;
    const now = Math.floor(Date.now() / 1000);
    this.statements.insertHeartbeatToken.run({
      monitorId,
      tokenHash: hashToken(token),
      tokenPreview: preview,
      now,
      rotatedAt: rotated ? now : null,
    });
    const info = this.statements.heartbeatInfo.get(monitorId);
    if (!info) {
      throw new StorageError(
        'DATABASE_ERROR',
        'Heartbeat token persistence returned no record.',
      );
    }
    return { token, info };
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.connection.close();
    } finally {
      this.ownership.release();
    }
  }

  private requireMonitor(key: string): StoredMonitor {
    const row = this.statements.monitor.get(key);
    if (!row)
      throw new StorageError(
        'MONITOR_NOT_FOUND',
        'Monitor was not found. Check its stable key.',
      );
    return monitorFromRow(row);
  }

  private requireActive(key: string): StoredMonitor {
    const monitor = this.requireMonitor(key);
    if (monitor.mode !== 'ACTIVE')
      throw new StorageError(
        'MONITOR_INACTIVE',
        'Only an active monitor can receive check results.',
      );
    return monitor;
  }

  private requireState(monitorId: number): MonitorState {
    const state = this.statements.state.get(monitorId);
    if (!state)
      throw new StorageError(
        'SCHEMA_INVALID',
        'Monitor state is missing. Check database integrity.',
      );
    return state;
  }

  private insertCheck(monitorId: number, result: ProbeResult): number {
    this.rollups.assertWritable(monitorId, result.checkedAt);
    const row = this.statements.insertCheck.get({
      monitorId,
      checkedAt: result.checkedAt,
      latencyMs: result.latencyMs,
      status: result.status,
      errorCode: 'errorCode' in result ? result.errorCode : null,
      statusCode: result.statusCode ?? null,
      daysRemaining: result.daysRemaining ?? null,
    });
    if (!row)
      throw new StorageError(
        'DATABASE_ERROR',
        'Check insertion returned no record.',
      );
    return row.id;
  }

  private perform<T>(operation: () => T): T {
    this.assertOwned();
    try {
      return operation();
    } catch (cause) {
      if (cause instanceof StorageError) throw cause;
      const code =
        cause instanceof Error &&
        'code' in cause &&
        typeof cause.code === 'string' &&
        cause.code.startsWith('SQLITE_CONSTRAINT')
          ? 'CONSTRAINT_VIOLATION'
          : 'DATABASE_ERROR';
      throw new StorageError(
        code,
        code === 'CONSTRAINT_VIOLATION'
          ? 'Stored data violates a uniqueness, reference, or validation constraint. Check the requested change.'
          : 'Database operation failed. Check storage availability and database integrity.',
        { cause },
      );
    }
  }
}

export function openDatabase(dataDirectory: string): KoruDatabase {
  return KoruDatabase.open(dataDirectory);
}

export function configureDatabase(connection: Database.Database): void {
  connection.pragma('auto_vacuum = INCREMENTAL');
  connection.pragma('journal_mode = WAL');
  connection.pragma('synchronous = NORMAL');
  connection.pragma('foreign_keys = ON');
  connection.pragma('temp_store = MEMORY');
  connection.pragma('cache_size = -8000');
  connection.pragma('busy_timeout = 5000');
  connection.pragma('wal_autocheckpoint = 0');
  if (
    connection.pragma('auto_vacuum', { simple: true }) !== 2 ||
    connection.pragma('journal_mode', { simple: true }) !== 'wal'
  ) {
    throw new StorageError(
      'SCHEMA_INVALID',
      'Database requires WAL and incremental vacuum. Back up and convert an incompatible database offline before starting.',
    );
  }
}
