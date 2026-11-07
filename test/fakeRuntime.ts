// Advances monotonic and wall clocks independently while draining promise continuations.
import type { Runtime } from '../src/core/runtime.ts';

export async function settle(): Promise<void> {
  for (let index = 0; index < 1024; index++) await Promise.resolve();
}

export function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

export class FakeRuntime implements Runtime {
  private milliseconds = 0;
  private offset = 0;
  private readonly epoch = Math.floor(Date.now() / 1000);
  private sequence = 0;
  private readonly timers = new Map<
    number,
    { due: number; callback: () => void }
  >();
  maxTimers = 0;

  monotonic(): number {
    return this.milliseconds;
  }
  wallTime(): number {
    return this.epoch + Math.floor(this.milliseconds / 1000) + this.offset;
  }
  get timerCount(): number {
    return this.timers.size;
  }
  shiftWall(seconds: number): void {
    this.offset += seconds;
  }
  jump(milliseconds: number): void {
    this.milliseconds += milliseconds;
  }

  setTimer(callback: () => void, delayMs: number): () => void {
    const id = this.sequence++;
    this.timers.set(id, {
      due: this.milliseconds + Math.max(0, delayMs),
      callback,
    });
    this.maxTimers = Math.max(this.maxTimers, this.timers.size);
    return () => {
      this.timers.delete(id);
    };
  }

  async advance(milliseconds: number): Promise<void> {
    const target = this.milliseconds + milliseconds;
    await settle();
    for (let steps = 0; steps < 10000; steps++) {
      const next = [...this.timers.entries()]
        .filter(([, timer]) => timer.due <= target)
        .sort(
          (left, right) => left[1].due - right[1].due || left[0] - right[0],
        )[0];
      if (!next) {
        this.milliseconds = target;
        await settle();
        if (![...this.timers.values()].some((timer) => timer.due <= target))
          return;
        continue;
      }
      this.milliseconds = Math.max(this.milliseconds, next[1].due);
      this.timers.delete(next[0]);
      next[1].callback();
      await settle();
    }
    throw new Error('Fake runtime exceeded its work bound.');
  }
}
