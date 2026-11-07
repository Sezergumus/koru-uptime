// Keeps scheduling on monotonic time while allowing deterministic clock-based tests.
export type Runtime = {
  monotonic(): number;
  wallTime(): number;
  setTimer(callback: () => void, delayMs: number): () => void;
};

export const systemRuntime: Runtime = {
  monotonic: () => performance.now(),
  wallTime: () => Math.floor(Date.now() / 1000),
  setTimer(callback, delayMs) {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
};
