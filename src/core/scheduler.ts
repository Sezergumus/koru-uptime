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
type Pending = ScheduledMonitor & {
  dueAt: number;
  order: number;
  generation: number;
};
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
  private readonly generations = new Map<string, number>();
  private readonly intervals = new Map<string, number>();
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
    return this.generations.size - this.running.size;
  }
  get concurrencyLimit(): number {
    return this.concurrency;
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
      this.generations.set(task.key, 1);
      this.intervals.set(task.key, task.intervalMs);
      this.heap.push({
        ...task,
        dueAt: now + Math.min(this.spread, task.intervalMs) * this.sample(),
        order: this.order++,
        generation: 1,
      });
    }
    this.lifecycle = 'running';
    this.pulse();
  }

  addOrUpdateTask(task: ScheduledMonitor, runImmediately = true): void {
    if (this.lifecycle !== 'running') return;
    optionInteger(task.intervalMs, 'Monitor interval', 1, 86_400_000);
    const generation = (this.generations.get(task.key) ?? 0) + 1;
    this.generations.set(task.key, generation);
    this.intervals.set(task.key, task.intervalMs);
    if (!this.running.has(task.key)) {
      const now = this.runtime.monotonic();
      const dueAt = runImmediately
        ? now
        : now + Math.min(this.spread, task.intervalMs) * this.sample();
      this.heap.push({
        key: task.key,
        intervalMs: task.intervalMs,
        dueAt,
        order: this.order++,
        generation,
      });
      this.pulse();
    }
  }

  removeTask(key: string): void {
    this.generations.delete(key);
    this.intervals.delete(key);
    const active = this.running.get(key);
    if (active) {
      active.controller.abort();
    }
    if (this.lifecycle === 'running') {
      this.pulse();
    }
  }

  triggerNow(key: string): boolean {
    if (this.lifecycle !== 'running') return false;
    const intervalMs = this.intervals.get(key);
    if (intervalMs === undefined) return false;
    if (this.running.has(key)) return false;
    const generation = (this.generations.get(key) ?? 0) + 1;
    this.generations.set(key, generation);
    this.heap.push({
      key,
      intervalMs,
      dueAt: this.runtime.monotonic(),
      order: this.order++,
      generation,
    });
    this.pulse();
    return true;
  }

  stopScheduling(): void {
    this.lifecycle = 'stopped';
    this.cancelWake?.();
    this.cancelWake = undefined;
    this.heap.clear();
    this.generations.clear();
    this.intervals.clear();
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

  private peekLive(): Pending | undefined {
    for (;;) {
      const top = this.heap.peek();
      if (!top) return undefined;
      if (this.generations.get(top.key) === top.generation) return top;
      this.heap.pop();
    }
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
        const task = this.peekLive();
        const now = this.runtime.monotonic();
        if (!task || task.dueAt > now) break;
        this.heap.pop();
        if (this.running.has(task.key)) continue;
        const intervalMs = this.intervals.get(task.key);
        if (intervalMs === undefined) continue;
        const nextDue =
          now + intervalMs * (1 + (this.sample() * 2 - 1) * this.jitter);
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
            const currentGeneration = this.generations.get(task.key);
            const currentInterval = this.intervals.get(task.key);
            if (
              this.lifecycle === 'running' &&
              currentGeneration !== undefined &&
              currentInterval !== undefined
            ) {
              this.heap.push({
                key: task.key,
                intervalMs: currentInterval,
                dueAt: Math.max(nextDue, this.runtime.monotonic()),
                order: this.order++,
                generation: currentGeneration,
              });
              this.pulse();
            }
          });
      }
      const next = this.peekLive();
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
