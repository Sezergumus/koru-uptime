// Coordinates probes, confirmed health, committed events, and bounded shutdown.
import { EventEmitter } from 'node:events';
import type { MaintenanceResult, Retention } from '../shared/rollupTypes.ts';
import type {
  MonitorHealth,
  MonitorState,
  StoredIncident,
  StoredMonitor,
  StoredOutboxEntry,
  StoredProbeResult,
} from '../shared/storageTypes.ts';
import type { Monitor, ProbeResult } from '../shared/types.ts';
import { type KoruDatabase, openDatabase } from './db.ts';
import { EngineError, optionInteger } from './engineError.ts';
import { runProbe } from './probes/index.ts';
import { type Runtime, systemRuntime } from './runtime.ts';
import { Scheduler, type SchedulerOptions } from './scheduler.ts';
import {
  evaluateHealth,
  type HealthState,
  initialHealth,
} from './stateMachine.ts';
import {
  type CommittedWrite,
  copyProbeResult,
  WriteBuffer,
  type WriteBufferOptions,
} from './writeBuffer.ts';

export type EngineStorage = Pick<
  KoruDatabase,
  | 'assertOwned'
  | 'listMonitors'
  | 'getMonitor'
  | 'getState'
  | 'resetForRestart'
  | 'appendChecks'
  | 'commitTransition'
  | 'runMaintenance'
  | 'finishObservation'
  | 'close'
>;
export type EngineEvents = {
  maintenance: [Readonly<MaintenanceResult>];
  check: [
    {
      readonly key: string;
      readonly checkId: number;
      readonly result: Readonly<StoredProbeResult>;
    },
  ];
  stateChange: [
    {
      readonly key: string;
      readonly previousHealth: MonitorHealth;
      readonly state: Readonly<MonitorState>;
    },
  ];
  incidentOpened: [
    { readonly key: string; readonly incident: Readonly<StoredIncident> },
  ];
  incidentResolved: [
    { readonly key: string; readonly incident: Readonly<StoredIncident> },
  ];
  outboxEnqueued: [readonly StoredOutboxEntry[]];
  failure: [EngineError];
  listenerError: [
    { readonly event: keyof EngineEvents; readonly error: EngineError },
  ];
  stopped: [{ readonly failed: boolean }];
};
export type EngineOptions = Omit<SchedulerOptions, 'onFailure'> & {
  probe?: (monitor: Monitor, signal: AbortSignal) => Promise<ProbeResult>;
  resolveMonitor?: (monitor: StoredMonitor) => Monitor;
  closeStorageOnShutdown?: boolean;
  shutdownGraceMs?: number;
  buffer?: Pick<
    WriteBufferOptions,
    'flushIntervalMs' | 'flushSize' | 'maxPending'
  >;
  maintenance?:
    | false
    | { intervalMs?: number; maxRows?: number; retention?: Partial<Retention> };
};
type Entry = {
  monitor: StoredMonitor;
  fingerprint: string;
  health: HealthState;
  lastTimestamp: number;
};
type HeartbeatTracker = {
  deadlineMono: number;
  expectedMs: number;
  graceMs: number;
};

function fingerprint(monitor: StoredMonitor): string {
  return JSON.stringify([
    monitor.id,
    monitor.mode,
    monitor.config,
    monitor.intervalSeconds,
    monitor.failureThreshold,
    monitor.recoveryThreshold,
  ]);
}

async function cancellableProbe(
  probe: NonNullable<EngineOptions['probe']>,
  monitor: Monitor,
  signal: AbortSignal,
): Promise<ProbeResult | undefined> {
  if (signal.aborted) return undefined;
  let cancel = () => {};
  const aborted = new Promise<undefined>((resolve) => {
    cancel = () => resolve(undefined);
  });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await Promise.race([
      Promise.resolve().then(() =>
        signal.aborted ? undefined : probe(monitor, signal),
      ),
      aborted,
    ]);
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

export class MonitoringEngine extends EventEmitter<EngineEvents> {
  private readonly storage: EngineStorage;
  private readonly options: EngineOptions;
  private readonly runtime: Runtime;
  private readonly probe: NonNullable<EngineOptions['probe']>;
  private readonly resolveMonitor: NonNullable<EngineOptions['resolveMonitor']>;
  private readonly closeStorageOnShutdown: boolean;
  private readonly grace: number;
  private readonly buffer: WriteBuffer;
  private readonly bufferCapacity: number;
  private readonly entries = new Map<string, Entry>();
  private readonly heartbeats = new Map<string, HeartbeatTracker>();
  private scheduler: Scheduler | undefined;
  private lifecycle: 'ready' | 'running' | 'stopping' | 'stopped' = 'ready';
  private error: EngineError | undefined;
  private shutdownPromise: Promise<void> | undefined;
  private cancelMaintenance: (() => void) | undefined;
  private cancelHeartbeat: (() => void) | undefined;
  private readonly observations = new Map<string, number>();
  private readonly maintenanceInterval: number;
  private readonly maintenanceRows: number;

  constructor(storage: EngineStorage, options: EngineOptions = {}) {
    super();
    this.storage = storage;
    this.options = options;
    this.runtime = options.runtime ?? systemRuntime;
    this.probe = options.probe ?? runProbe;
    this.resolveMonitor =
      options.resolveMonitor ??
      ((monitor) => {
        if (monitor.config.type === 'HEARTBEAT') {
          throw new EngineError(
            'PROBE_FAILED',
            'Heartbeat monitors do not run active probes.',
          );
        }
        return monitor.config;
      });
    this.closeStorageOnShutdown = options.closeStorageOnShutdown ?? true;
    this.grace = optionInteger(
      options.shutdownGraceMs ?? 5000,
      'Shutdown grace',
      0,
      5000,
    );
    const maintenance = options.maintenance || {};
    this.maintenanceInterval = optionInteger(
      maintenance.intervalMs ?? 1000,
      'Maintenance interval',
      25,
      60000,
    );
    this.maintenanceRows = optionInteger(
      maintenance.maxRows ?? 256,
      'Maintenance row budget',
      1,
      1000,
    );
    if (maintenance.retention) {
      optionInteger(
        maintenance.retention.rawHours ?? 24,
        'Raw retention hours',
        1,
        87600,
      );
      optionInteger(
        maintenance.retention.hourlyDays ?? 30,
        'Hourly retention days',
        1,
        36500,
      );
      optionInteger(
        maintenance.retention.dailyDays ?? 400,
        'Daily retention days',
        1,
        36500,
      );
    }
    this.bufferCapacity = options.buffer?.maxPending ?? 10_000;
    this.buffer = new WriteBuffer(storage, {
      ...options.buffer,
      runtime: this.runtime,
      onCommitted: (writes) => this.committed(writes),
      onFailure: (error) => this.fail(error),
    });
  }

  get status(): 'ready' | 'running' | 'stopping' | 'stopped' {
    return this.lifecycle;
  }
  get failure(): EngineError | undefined {
    return this.error;
  }
  get pendingCount(): number {
    return this.buffer.pendingCount;
  }
  get inFlightCount(): number {
    return this.scheduler?.inFlightCount ?? 0;
  }

  getStats() {
    return {
      writeBufferPending: this.buffer.pendingCount,
      writeBufferCapacity: this.bufferCapacity,
      schedulerConcurrencyLimit: this.scheduler?.concurrencyLimit ?? 10,
      schedulerInFlight: this.scheduler?.inFlightCount ?? 0,
    };
  }

  start(): void {
    if (this.lifecycle !== 'ready')
      throw new EngineError('ENGINE_STATE', 'Engine can only be started once.');
    try {
      this.storage.assertOwned();
      const monitors: StoredMonitor[] = [];
      let afterKey = '';
      for (;;) {
        const page = this.storage.listMonitors({ afterKey, limit: 1000 });
        for (const monitor of page)
          if (monitor.mode === 'ACTIVE') monitors.push(monitor);
        const last = page.at(-1);
        if (!last || page.length < 1000) break;
        afterKey = last.key;
      }
      const probeMonitors = monitors.filter(
        (monitor) => monitor.config.type !== 'HEARTBEAT',
      );
      this.scheduler = new Scheduler(
        probeMonitors.map((monitor) => ({
          key: monitor.key,
          intervalMs: monitor.intervalSeconds * 1000,
        })),
        (key, signal) => this.execute(key, signal),
        {
          ...this.options,
          runtime: this.runtime,
          onFailure: (error) => this.fail(error),
        },
      );
      this.storage.resetForRestart(this.runtime.wallTime());
      const nowMono = this.runtime.monotonic();
      for (const monitor of monitors) {
        const saved = this.storage.getState(monitor.key);
        this.entries.set(monitor.key, {
          monitor,
          fingerprint: fingerprint(monitor),
          health: initialHealth(),
          lastTimestamp: saved?.lastTransitionAt ?? 0,
        });
        if (monitor.config.type === 'HEARTBEAT') {
          const expectedMs = monitor.config.expectedEverySeconds * 1000;
          const graceMs = monitor.config.graceSeconds * 1000;
          this.heartbeats.set(monitor.key, {
            deadlineMono: nowMono + expectedMs + graceMs,
            expectedMs,
            graceMs,
          });
        }
      }
      this.lifecycle = 'running';
      this.scheduler.start();
      this.scheduleNextHeartbeat();
      this.scheduleMaintenance();
    } catch (cause) {
      this.fail(cause);
      throw this.error;
    }
  }

  triggerCheckNow(key: string): boolean {
    if (this.lifecycle !== 'running') return false;
    const entry = this.entries.get(key);
    if (!entry || entry.monitor.config.type === 'HEARTBEAT') return false;
    return this.scheduler?.triggerNow(key) ?? false;
  }

  recordHeartbeat(key: string, failed = false): StoredProbeResult {
    if (this.lifecycle !== 'running') {
      throw new EngineError('ENGINE_STATE', 'Engine is not running.');
    }
    const entry = this.entries.get(key);
    const hb = this.heartbeats.get(key);
    if (!entry || !hb || entry.monitor.config.type !== 'HEARTBEAT') {
      throw new EngineError(
        'ENGINE_STATE',
        'Active heartbeat monitor was not found in the engine.',
      );
    }
    this.verifySnapshot(entry);
    const nowMono = this.runtime.monotonic();
    hb.deadlineMono = nowMono + hb.expectedMs + hb.graceMs;
    const checkedAt = Math.max(this.runtime.wallTime(), entry.lastTimestamp);
    const result: StoredProbeResult = failed
      ? {
          status: 'DOWN',
          errorCode: 'HEARTBEAT_FAILED_SIGNAL',
          checkedAt,
          latencyMs: 0,
        }
      : {
          status: 'UP',
          checkedAt,
          latencyMs: 0,
        };
    this.recordObservation(key, entry, result);
    this.scheduleNextHeartbeat();
    return result;
  }

  reloadMonitor(key: string): void {
    if (this.lifecycle !== 'running') return;
    this.storage.assertOwned();
    const monitor = this.storage.getMonitor(key);
    const existing = this.entries.get(key);
    if (!monitor || monitor.mode !== 'ACTIVE') {
      this.entries.delete(key);
      this.heartbeats.delete(key);
      this.scheduler?.removeTask(key);
      this.scheduleNextHeartbeat();
      return;
    }
    const nextFingerprint = fingerprint(monitor);
    const saved = this.storage.getState(monitor.key);
    const changedConfig = existing && existing.fingerprint !== nextFingerprint;
    this.entries.set(key, {
      monitor,
      fingerprint: nextFingerprint,
      health: !existing || changedConfig ? initialHealth() : existing.health,
      lastTimestamp: Math.max(
        existing?.lastTimestamp ?? 0,
        saved?.lastTransitionAt ?? 0,
      ),
    });
    if (monitor.config.type === 'HEARTBEAT') {
      this.scheduler?.removeTask(key);
      const expectedMs = monitor.config.expectedEverySeconds * 1000;
      const graceMs = monitor.config.graceSeconds * 1000;
      this.heartbeats.set(key, {
        deadlineMono: this.runtime.monotonic() + expectedMs + graceMs,
        expectedMs,
        graceMs,
      });
      this.scheduleNextHeartbeat();
    } else {
      this.heartbeats.delete(key);
      this.scheduleNextHeartbeat();
      this.scheduler?.addOrUpdateTask(
        { key: monitor.key, intervalMs: monitor.intervalSeconds * 1000 },
        !existing || changedConfig,
      );
    }
  }

  flush(): void {
    if (this.lifecycle === 'stopped')
      throw new EngineError('ENGINE_STATE', 'Engine is stopped.');
    try {
      this.storage.assertOwned();
      this.buffer.flush();
    } catch (cause) {
      this.fail(cause);
      throw this.error;
    }
  }

  shutdown(): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.lifecycle = 'stopping';
    this.scheduler?.stopScheduling();
    this.cancelMaintenance?.();
    this.cancelMaintenance = undefined;
    this.cancelHeartbeat?.();
    this.cancelHeartbeat = undefined;
    this.shutdownPromise = this.finishShutdown();
    return this.shutdownPromise;
  }

  private async execute(key: string, signal: AbortSignal): Promise<void> {
    const launchAt = Math.max(
      this.runtime.wallTime(),
      this.entries.get(key)?.lastTimestamp ?? 0,
    );
    this.observations.set(key, launchAt);
    try {
      await this.executeProbe(key, signal, launchAt);
    } finally {
      this.observations.delete(key);
    }
  }

  private async executeProbe(
    key: string,
    signal: AbortSignal,
    launchAt: number,
  ): Promise<void> {
    if (signal.aborted || this.error) return;
    const entry = this.entries.get(key);
    if (!entry)
      throw new EngineError(
        'ENGINE_STATE',
        'Scheduled monitor is missing from the engine snapshot.',
      );
    this.verifySnapshot(entry);
    const resolvedMonitor = this.resolveMonitor(entry.monitor);
    let raw: ProbeResult | undefined;
    try {
      raw = await cancellableProbe(this.probe, resolvedMonitor, signal);
    } catch (cause) {
      throw new EngineError(
        'PROBE_FAILED',
        'A probe unexpectedly threw an error. Monitoring has stopped.',
        { cause },
      );
    }
    if (!raw || signal.aborted || this.error) return;
    this.verifySnapshot(entry);
    let result: ProbeResult;
    try {
      result = copyProbeResult(raw);
    } catch (cause) {
      throw new EngineError(
        'PROBE_FAILED',
        'A probe returned an invalid result. Monitoring has stopped.',
        { cause },
      );
    }
    if (result.status === 'CANCELLED') return;
    // Keep stored timelines nondecreasing when the wall clock moves backwards.
    result = {
      ...result,
      checkedAt: Math.max(result.checkedAt, entry.lastTimestamp, launchAt),
    };
    this.recordObservation(key, entry, result);
  }

  private recordObservation(
    key: string,
    entry: Entry,
    result: StoredProbeResult,
  ): void {
    const previousHealth = entry.health.health;
    const evaluation = evaluateHealth(entry.health, result, entry.monitor);
    entry.health = evaluation.state;
    entry.lastTimestamp = result.checkedAt;
    this.buffer.enqueue(
      key,
      result,
      evaluation.transition
        ? { previousHealth, state: evaluation.transition }
        : undefined,
    );
  }

  private scheduleNextHeartbeat(): void {
    this.cancelHeartbeat?.();
    this.cancelHeartbeat = undefined;
    if (this.lifecycle !== 'running' || this.heartbeats.size === 0) return;
    let earliest = Number.POSITIVE_INFINITY;
    for (const hb of this.heartbeats.values()) {
      if (hb.deadlineMono < earliest) earliest = hb.deadlineMono;
    }
    if (!Number.isFinite(earliest)) return;
    const delay = Math.max(0, earliest - this.runtime.monotonic());
    this.cancelHeartbeat = this.runtime.setTimer(() => {
      this.cancelHeartbeat = undefined;
      if (this.lifecycle !== 'running') return;
      try {
        const nowMono = this.runtime.monotonic();
        const wall = this.runtime.wallTime();
        for (const [key, hb] of this.heartbeats.entries()) {
          if (nowMono < hb.deadlineMono) continue;
          const entry = this.entries.get(key);
          if (!entry) continue;
          this.verifySnapshot(entry);
          const overdueMs = Math.max(
            0,
            Math.round(nowMono - hb.deadlineMono + hb.expectedMs + hb.graceMs),
          );
          const checkedAt = Math.max(wall, entry.lastTimestamp);
          this.recordObservation(key, entry, {
            status: 'DOWN',
            errorCode: 'HEARTBEAT_MISSED',
            checkedAt,
            latencyMs: overdueMs,
          });
          while (hb.deadlineMono <= nowMono) {
            hb.deadlineMono += hb.expectedMs;
          }
        }
        this.scheduleNextHeartbeat();
      } catch (cause) {
        this.fail(cause);
      }
    }, delay);
  }

  private scheduleMaintenance(): void {
    if (this.options.maintenance === false || this.lifecycle !== 'running')
      return;
    this.cancelMaintenance = this.runtime.setTimer(() => {
      this.cancelMaintenance = undefined;
      if (this.lifecycle !== 'running') return;
      try {
        this.storage.assertOwned();
        let at = this.runtime.wallTime();
        const pendingAt = this.buffer.earliestTimestamp;
        if (pendingAt !== undefined) at = Math.min(at, pendingAt);
        for (const startedAt of this.observations.values())
          at = Math.min(at, startedAt);
        const maintenance = this.options.maintenance || {};
        const result = this.storage.runMaintenance({
          at,
          maxRows: this.maintenanceRows,
          ...(maintenance.retention
            ? { retention: maintenance.retention }
            : {}),
        });
        this.publish('maintenance', Object.freeze({ ...result }));
        this.scheduleMaintenance();
      } catch (cause) {
        this.fail(cause);
      }
    }, this.maintenanceInterval);
  }

  private verifySnapshot(entry: Entry): void {
    try {
      this.storage.assertOwned();
      const current = this.storage.getMonitor(entry.monitor.key);
      if (!current || fingerprint(current) !== entry.fingerprint) {
        throw new EngineError(
          'CONFIGURATION_CHANGED',
          'Monitor settings changed while the engine was running. Stop the engine before applying configuration changes, then restart it.',
        );
      }
    } catch (cause) {
      if (cause instanceof EngineError) throw cause;
      throw new EngineError(
        'STORAGE_FAILED',
        'Engine ownership or storage validation failed. Monitoring has stopped.',
        { cause },
      );
    }
  }

  private committed(writes: readonly CommittedWrite[]): void {
    for (const write of writes) {
      const checkId =
        write.kind === 'transition' ? write.commit.checkId : write.checkId;
      this.publish(
        'check',
        Object.freeze({ key: write.key, checkId, result: write.result }),
      );
      if (write.kind !== 'transition') continue;
      this.publish(
        'stateChange',
        Object.freeze({
          key: write.key,
          previousHealth: write.previousHealth,
          state: Object.freeze({ ...write.commit.state }),
        }),
      );
      if (write.commit.openedIncident)
        this.publish(
          'incidentOpened',
          Object.freeze({
            key: write.key,
            incident: Object.freeze({ ...write.commit.openedIncident }),
          }),
        );
      if (write.commit.resolvedIncident)
        this.publish(
          'incidentResolved',
          Object.freeze({
            key: write.key,
            incident: Object.freeze({ ...write.commit.resolvedIncident }),
          }),
        );
      if (
        write.commit.enqueuedOutbox &&
        write.commit.enqueuedOutbox.length > 0
      ) {
        this.publish('outboxEnqueued', write.commit.enqueuedOutbox);
      }
    }
  }

  private fail(cause: unknown): void {
    if (this.error) return;
    this.error =
      cause instanceof EngineError
        ? cause
        : new EngineError(
            'STORAGE_FAILED',
            'Monitoring stopped because storage or initialization failed.',
            { cause },
          );
    this.scheduler?.stopScheduling();
    this.scheduler?.abort();
    this.buffer.suspendTimer();
    this.cancelMaintenance?.();
    this.cancelMaintenance = undefined;
    this.cancelHeartbeat?.();
    this.cancelHeartbeat = undefined;
    this.publish('failure', this.error);
    // Defer cleanup so failures during a synchronous commit cannot reenter that transaction.
    queueMicrotask(() => {
      void this.shutdown().catch(() => undefined);
    });
  }

  private async finishShutdown(): Promise<void> {
    await Promise.resolve();
    let cancelGrace: (() => void) | undefined;
    try {
      if (this.scheduler && this.scheduler.inFlightCount > 0) {
        const idle = this.scheduler.waitForIdle();
        const deadline = new Promise<void>((resolve) => {
          cancelGrace = this.runtime.setTimer(resolve, this.grace);
        });
        await Promise.race([idle, deadline]);
        cancelGrace?.();
        cancelGrace = undefined;
        this.scheduler.abort();
        await this.scheduler.waitForIdle();
      }
    } catch (cause) {
      this.fail(cause);
    } finally {
      cancelGrace?.();
    }
    try {
      this.buffer.close();
    } catch (cause) {
      this.fail(cause);
    }
    try {
      this.storage.finishObservation(this.runtime.wallTime());
    } catch (cause) {
      this.fail(cause);
    }
    if (this.closeStorageOnShutdown) {
      try {
        this.storage.close();
      } catch (cause) {
        this.fail(cause);
      }
    }
    this.lifecycle = 'stopped';
    this.publish(
      'stopped',
      Object.freeze({ failed: this.error !== undefined }),
    );
    if (this.error) throw this.error;
  }

  private publish<K extends keyof EngineEvents>(
    event: K,
    payload: EngineEvents[K][0],
  ): void {
    const report = (cause: unknown) => {
      if (event !== 'listenerError')
        this.publish(
          'listenerError',
          Object.freeze({
            event,
            error: new EngineError(
              'LISTENER_FAILED',
              'An engine subscriber failed. The committed data was preserved.',
              { cause },
            ),
          }),
        );
    };
    const listeners = this.rawListeners(event) as ((
      this: MonitoringEngine,
      value: EngineEvents[K][0],
    ) => unknown)[];
    for (const listener of listeners) {
      try {
        const outcome: unknown = listener.call(this, payload);
        if (
          outcome &&
          (typeof outcome === 'object' || typeof outcome === 'function') &&
          'then' in outcome
        )
          void Promise.resolve(outcome).catch(report);
      } catch (cause) {
        report(cause);
      }
    }
  }
}

export function createEngine(
  directory: string,
  options: EngineOptions = {},
): MonitoringEngine {
  const storage = openDatabase(directory);
  try {
    return new MonitoringEngine(storage, options);
  } catch (error) {
    storage.close();
    throw error;
  }
}

type SignalSource = {
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
};

export function bindProcessSignals(
  engine: MonitoringEngine,
  source: SignalSource = process,
): () => void {
  if (engine.status === 'stopped') return () => {};
  const stop = () => {
    void engine.shutdown().catch(() => {
      if (source === process) process.exitCode = 1;
    });
  };
  const detach = () => {
    source.off('SIGINT', stop);
    source.off('SIGTERM', stop);
    engine.off('stopped', detach);
  };
  source.on('SIGINT', stop);
  source.on('SIGTERM', stop);
  engine.once('stopped', detach);
  return detach;
}
