// Preserves sample order and removes queued work only after its transaction commits.

import type {
  MonitorHealth,
  StoredProbeResult,
  TransitionCommit,
  TransitionState,
} from '../shared/storageTypes.ts';
import type { ProbeResult } from '../shared/types.ts';
import type { KoruDatabase } from './db.ts';
import { EngineError, optionInteger } from './engineError.ts';
import { type Runtime, systemRuntime } from './runtime.ts';
import { validateResult } from './storageValidation.ts';

type Ordinary = {
  readonly kind: 'check';
  readonly key: string;
  readonly result: StoredProbeResult;
};
type Critical = {
  readonly kind: 'transition';
  readonly key: string;
  readonly result: StoredProbeResult;
  readonly previousHealth: MonitorHealth;
  readonly state: TransitionState;
};
type PendingWrite = Ordinary | Critical;
export type CommittedWrite =
  | (Ordinary & { readonly checkId: number })
  | (Critical & { readonly commit: TransitionCommit });
export type WriteStorage = Pick<
  KoruDatabase,
  'appendChecks' | 'commitTransition'
>;
export type WriteBufferOptions = {
  runtime?: Runtime;
  flushIntervalMs?: number;
  flushSize?: number;
  maxPending?: number;
  onCommitted?: (writes: readonly CommittedWrite[]) => void;
  onFailure?: (error: EngineError) => void;
};

export function copyProbeResult(result: ProbeResult): ProbeResult {
  validateResult(result);
  const metadata = {
    checkedAt: result.checkedAt,
    latencyMs: result.latencyMs,
    ...(result.statusCode === undefined
      ? {}
      : { statusCode: result.statusCode }),
    ...(result.daysRemaining === undefined
      ? {}
      : { daysRemaining: result.daysRemaining }),
  };
  return Object.freeze(
    result.status === 'DOWN' || result.status === 'DEGRADED'
      ? { ...metadata, status: result.status, errorCode: result.errorCode }
      : { ...metadata, status: result.status },
  );
}

export class WriteBuffer {
  private readonly storage: WriteStorage;
  private readonly options: WriteBufferOptions;
  private readonly runtime: Runtime;
  private readonly flushInterval: number;
  private readonly flushSize: number;
  private readonly capacity: number;
  private readonly pending: PendingWrite[] = [];
  private cancelFlush: (() => void) | undefined;
  private closed = false;
  private flushing = false;
  private error: EngineError | undefined;

  constructor(storage: WriteStorage, options: WriteBufferOptions = {}) {
    this.storage = storage;
    this.options = options;
    this.runtime = options.runtime ?? systemRuntime;
    this.flushInterval = optionInteger(
      options.flushIntervalMs ?? 5000,
      'Flush interval',
      1,
      5000,
    );
    this.flushSize = optionInteger(
      options.flushSize ?? 1000,
      'Flush size',
      1,
      1000,
    );
    this.capacity = optionInteger(
      options.maxPending ?? 10000,
      'Pending capacity',
      this.flushSize,
      10000,
    );
  }

  get pendingCount(): number {
    return this.pending.length;
  }

  get earliestTimestamp(): number | undefined {
    let earliest: number | undefined;
    for (const entry of this.pending)
      earliest = Math.min(
        earliest ?? entry.result.checkedAt,
        entry.result.checkedAt,
      );
    return earliest;
  }
  get failure(): EngineError | undefined {
    return this.error;
  }

  enqueue(
    key: string,
    input: ProbeResult,
    transition?: { previousHealth: MonitorHealth; state: TransitionState },
  ): void {
    if (this.closed)
      throw new EngineError('BUFFER_CLOSED', 'Write buffer is closed.');
    if (this.error) throw this.error;
    const result = copyProbeResult(input);
    if (result.status === 'CANCELLED') return;
    if (this.pending.length >= this.capacity) {
      this.flush();
      this.fail(
        new EngineError(
          'BUFFER_FULL',
          'Pending sample capacity was reached. Stop scheduling and inspect storage.',
        ),
      );
    }
    const entry: PendingWrite = transition
      ? {
          kind: 'transition',
          key,
          result,
          previousHealth: transition.previousHealth,
          state: Object.freeze({ ...transition.state }),
        }
      : { kind: 'check', key, result };
    this.pending.push(entry);
    if (transition || this.pending.length >= this.flushSize) {
      this.flush();
    } else if (!this.cancelFlush && !this.flushing) {
      this.cancelFlush = this.runtime.setTimer(() => {
        this.cancelFlush = undefined;
        try {
          this.flush();
        } catch {
          /* The owner is notified through onFailure. */
        }
      }, this.flushInterval);
    }
  }

  suspendTimer(): void {
    this.cancelFlush?.();
    this.cancelFlush = undefined;
  }

  flush(): void {
    if (this.closed)
      throw new EngineError('BUFFER_CLOSED', 'Write buffer is closed.');
    if (this.flushing) return;
    this.suspendTimer();
    this.flushing = true;
    try {
      while (this.pending.length > 0) {
        const first = this.pending[0];
        if (!first) break;
        if (first.kind === 'transition') {
          const commit = this.storage.commitTransition(
            first.key,
            first.result,
            first.state,
          );
          this.pending.shift();
          this.options.onCommitted?.([{ ...first, commit }]);
        } else {
          const batch: Ordinary[] = [];
          for (const write of this.pending) {
            if (write.kind !== 'check' || batch.length === this.flushSize)
              break;
            batch.push(write);
          }
          const ids = this.storage.appendChecks(batch);
          if (ids.length !== batch.length)
            throw new EngineError(
              'STORAGE_FAILED',
              'Storage returned an unexpected number of committed samples.',
            );
          this.pending.splice(0, batch.length);
          this.options.onCommitted?.(
            batch.map((write, index) => ({
              ...write,
              checkId: ids[index] as number,
            })),
          );
        }
      }
    } catch (cause) {
      this.fail(cause);
    } finally {
      this.flushing = false;
    }
  }

  close(): void {
    if (this.closed) return;
    try {
      this.flush();
    } finally {
      this.closed = true;
      this.suspendTimer();
    }
  }

  private fail(cause: unknown): never {
    if (!this.error) {
      this.error =
        cause instanceof EngineError
          ? cause
          : new EngineError(
              'STORAGE_FAILED',
              'A sample transaction failed. Scheduling must stop; pending samples were retained.',
              { cause },
            );
      this.suspendTimer();
      try {
        this.options.onFailure?.(this.error);
      } catch {
        /* Preserve the original failure for the caller. */
      }
    }
    throw this.error;
  }
}
