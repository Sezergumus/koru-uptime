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
  MonitorInput,
  MonitorMode,
  MonitorState,
  ResolutionReason,
  StoredCheck,
  StoredIncident,
  StoredMonitor,
  TransitionCommit,
  TransitionState,
} from '../shared/storageTypes.ts';
import type { ProbeErrorCode, ProbeResult } from '../shared/types.ts';
import { EngineLock } from './engineLock.ts';
import { applyMigrations } from './migrations/index.ts';
import { RollupStorage } from './rollup.ts';
import { StorageError } from './storageError.ts';
import {
  integer,
  invalid,
  normalizeMonitorConfig,
  normalizeMonitorInput,
  validateResult,
} from './storageValidation.ts';

export const DATABASE_FILE = 'koru.db';

type MonitorRow = Omit<StoredMonitor, 'config'> & { configJson: string };
type CheckRow = {
  id: number;
  monitorId: number;
  checkedAt: number;
  latencyMs: number;
  status: 'UP' | 'DEGRADED' | 'DOWN';
  errorCode: ProbeErrorCode | null;
  statusCode: number | null;
  daysRemaining: number | null;
};

const MONITOR_COLUMNS = `id, key, name, source, config AS configJson, mode,
  interval_seconds AS intervalSeconds, failure_threshold AS failureThreshold,
  recovery_threshold AS recoveryThreshold, created_at AS createdAt, updated_at AS updatedAt`;
const STATE_COLUMNS = `monitor_id AS monitorId, health, failure_streak AS failureStreak,
  recovery_streak AS recoveryStreak, first_failure_at AS firstFailureAt,
  last_checked_at AS lastCheckedAt, last_transition_at AS lastTransitionAt,
  observed_since AS observedSince, stale_after AS staleAfter`;
const INCIDENT_COLUMNS = `id, monitor_id AS monitorId, first_failure_at AS firstFailureAt,
  confirmed_at AS confirmedAt, resolved_at AS resolvedAt, resolution_reason AS resolutionReason`;

function prepareStatements(db: Database.Database) {
  const prepare = <Row>(sql: string) => db.prepare<unknown[], Row>(sql);
  return {
    monitor: prepare<MonitorRow>(
      `SELECT ${MONITOR_COLUMNS} FROM monitors WHERE key = ?`,
    ),
    monitors: prepare<MonitorRow>(`SELECT ${MONITOR_COLUMNS} FROM monitors
      WHERE (@includeArchived = 1 OR mode <> 'ARCHIVED') AND key > @afterKey ORDER BY key LIMIT @limit`),
    insertMonitor: prepare<MonitorRow>(`INSERT INTO monitors
      (key, name, source, type, config, interval_seconds, failure_threshold, recovery_threshold, created_at, updated_at)
      VALUES (@key, @name, @source, @type, @config, @intervalSeconds, @failureThreshold, @recoveryThreshold, @now, @now)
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
      recovery_threshold = @recoveryThreshold, updated_at = @now WHERE id = @id`),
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
  };
}

function monitorFromRow(row: MonitorRow): StoredMonitor {
  const { configJson, ...monitor } = row;
  return { ...monitor, config: normalizeMonitorConfig(JSON.parse(configJson)) };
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
            this.statements.checked.run({
              monitorId: monitor.id,
              checkedAt: entry.result.checkedAt,
              freshness: monitor.intervalSeconds * 2,
            });
            const state = this.requireState(monitor.id);
            this.rollups.observe(
              monitor.id,
              entry.result.checkedAt,
              state.health,
              (state.lastCheckedAt ?? entry.result.checkedAt) +
                monitor.intervalSeconds * 2,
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
          this.statements.transition.run({
            ...state,
            monitorId: monitor.id,
            checkedAt: result.checkedAt,
            staleAfter: result.checkedAt + monitor.intervalSeconds * 2,
          });
          this.rollups.observe(
            monitor.id,
            result.checkedAt,
            state.health,
            result.checkedAt + monitor.intervalSeconds * 2,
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
          return {
            checkId,
            state: this.requireState(monitor.id),
            incident: this.statements.openIncident.get(monitor.id),
            ...(openedIncident ? { openedIncident } : {}),
            ...(resolvedIncident ? { resolvedIncident } : {}),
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
