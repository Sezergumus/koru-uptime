// Runs a single monotonic scheduler loop with bounded concurrency and no per-key overlap.
import { EngineError, optionInteger } from './engineError.ts';
import { MinHeap } from './minHeap.ts';
import { type Runtime, systemRuntime } from './runtime.ts';

export type ScheduledMonitor = {
  readonly key: string;
  readonly intervalMs: number;
};
export type SchedulerOptions = {
  concurrency?: number;
  jitter?: number;
  initialSpreadMs?: number;
  random?: () => number;
  runtime?: Runtime;
  onFailure?: (error: EngineError) => void;
};
type Pending = ScheduledMonitor & { dueAt: number; order: number };
type Running = { controller: AbortController; promise: Promise<void> };

export class Scheduler {
  private readonly heap = new MinHeap<Pending>(
    (left, right) => left.dueAt - right.dueAt || left.order - right.order,
  );
  private readonly tasks: readonly ScheduledMonitor[];
  private readonly execute: (key: string, signal: AbortSignal) => Promise<void>;
  private readonly options: SchedulerOptions;
  private readonly runtime: Runtime;
  private readonly concurrency: number;
  private readonly jitter: number;
  private readonly spread: number;
  private readonly random: () => number;
  private readonly running = new Map<string, Running>();
  private cancelWake: (() => void) | undefined;
  private lifecycle: 'ready' | 'running' | 'stopped' = 'ready';
  private order = 0;
  private error: EngineError | undefined;

  constructor(
    tasks: readonly ScheduledMonitor[],
    execute: (key: string, signal: AbortSignal) => Promise<void>,
    options: SchedulerOptions = {},
  ) {
    this.tasks = tasks.map((task) => ({ ...task }));
    this.execute = execute;
    this.options = options;
    this.runtime = options.runtime ?? systemRuntime;
    this.concurrency = optionInteger(
      options.concurrency ?? 10,
      'Concurrency',
      1,
      1000,
    );
    this.spread = optionInteger(
      options.initialSpreadMs ?? 1000,
      'Initial spread',
      0,
      60_000,
    );
    this.jitter = options.jitter ?? 0.1;
    this.random = options.random ?? Math.random;
    if (!Number.isFinite(this.jitter) || this.jitter < 0 || this.jitter > 0.1) {
      throw new EngineError(
        'INVALID_OPTIONS',
        'Jitter must be between 0 and 0.1.',
      );
    }
    const keys = new Set<string>();
    for (const task of tasks) {
      if (!task.key || keys.has(task.key))
        throw new EngineError(
          'INVALID_OPTIONS',
          'Scheduled monitor keys must be nonempty and unique.',
        );
      optionInteger(task.intervalMs, 'Monitor interval', 1, 86_400_000);
      keys.add(task.key);
    }
  }

  get inFlightCount(): number {
    return this.running.size;
  }
  get pendingCount(): number {
    return this.heap.size;
  }
  get failure(): EngineError | undefined {
    return this.error;
  }

  start(): void {
    if (this.lifecycle !== 'ready')
      throw new EngineError(
        'ENGINE_STATE',
        'Scheduler can only be started once.',
      );
    const now = this.runtime.monotonic();
    for (const task of this.tasks) {
      this.heap.push({
        ...task,
        dueAt: now + Math.min(this.spread, task.intervalMs) * this.sample(),
        order: this.order++,
      });
    }
    this.lifecycle = 'running';
    this.pulse();
  }

  stopScheduling(): void {
    this.lifecycle = 'stopped';
    this.cancelWake?.();
    this.cancelWake = undefined;
    this.heap.clear();
  }

  abort(): void {
    for (const task of this.running.values()) task.controller.abort();
  }

  async waitForIdle(): Promise<void> {
    await Promise.all([...this.running.values()].map((task) => task.promise));
  }

  private sample(): number {
    const value = this.random();
    if (!Number.isFinite(value) || value < 0 || value >= 1)
      throw new EngineError(
        'INVALID_OPTIONS',
        'Random source must return a value in [0, 1).',
      );
    return value;
  }

  private pulse(): void {
    this.cancelWake?.();
    this.cancelWake = undefined;
    if (this.lifecycle !== 'running') return;
    try {
      while (
        this.lifecycle === 'running' &&
        this.running.size < this.concurrency
      ) {
        const task = this.heap.peek();
        const now = this.runtime.monotonic();
        if (!task || task.dueAt > now) break;
        this.heap.pop();
        const nextDue =
          now + task.intervalMs * (1 + (this.sample() * 2 - 1) * this.jitter);
        const active: Running = {
          controller: new AbortController(),
          promise: Promise.resolve(),
        };
        this.running.set(task.key, active);
        active.promise = Promise.resolve()
          .then(() => {
            if (!active.controller.signal.aborted)
              return this.execute(task.key, active.controller.signal);
          })
          .catch((cause: unknown) => this.fail(cause))
          .finally(() => {
            this.running.delete(task.key);
            if (this.lifecycle === 'running') {
              this.heap.push({
                ...task,
                dueAt: Math.max(nextDue, this.runtime.monotonic()),
                order: this.order++,
              });
              this.pulse();
            }
          });
      }
      const next = this.heap.peek();
      if (
        this.lifecycle === 'running' &&
        next &&
        this.running.size < this.concurrency
      ) {
        this.cancelWake = this.runtime.setTimer(
          () => {
            this.cancelWake = undefined;
            this.pulse();
          },
          Math.max(0, next.dueAt - this.runtime.monotonic()),
        );
      }
    } catch (cause) {
      this.fail(cause);
    }
  }

  private fail(cause: unknown): void {
    if (this.error) return;
    this.error =
      cause instanceof EngineError
        ? cause
        : new EngineError(
            'PROBE_FAILED',
            'Scheduled work failed. The scheduler has stopped.',
            { cause },
          );
    this.stopScheduling();
    this.abort();
    // A consumer callback must not turn an already handled task failure into an unhandled rejection.
    try {
      this.options.onFailure?.(this.error);
    } catch {
      /* Failure remains available through the scheduler. */
    }
  }
}
