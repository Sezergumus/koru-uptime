// Derives per-day health for a set of monitors, including the current unfinished day.
import { classifyDailyBucketState } from './formatters.ts';
import type { ClientMonitor } from './types.ts';

export const DAY_SECONDS = 86_400;

export type DayHealth = {
  readonly bucketStart: number;
  readonly down: number;
  readonly degraded: number;
  readonly observed: number;
};

export function startOfUtcDay(epoch: number): number {
  return Math.floor(epoch / DAY_SECONDS) * DAY_SECONDS;
}

// The server publishes a daily bucket only after the day ends, so today falls back to live health.
export function dayStateOf(
  monitor: ClientMonitor,
  bucketStart: number,
  today: number,
) {
  const bucket = monitor.dailyRollups.find(
    (b) => b.bucketStart === bucketStart,
  );
  if (bucket) {
    return classifyDailyBucketState(bucket);
  }
  return bucketStart === today &&
    monitor.mode === 'ACTIVE' &&
    monitor.health !== 'UNKNOWN'
    ? monitor.health
    : 'UNOBSERVED';
}

// Always returns `count` calendar days ending today, so new installs keep the full shape.
export function collectDays(
  monitors: readonly ClientMonitor[],
  today: number,
  count: number,
): DayHealth[] {
  return Array.from({ length: count }, (_, index) => {
    const bucketStart = today - (count - 1 - index) * DAY_SECONDS;
    const states = monitors.map((m) => dayStateOf(m, bucketStart, today));
    const down = states.filter((s) => s === 'DOWN').length;
    const degraded = states.filter((s) => s === 'DEGRADED').length;
    const up = states.filter((s) => s === 'UP').length;
    return { bucketStart, down, degraded, observed: down + degraded + up };
  });
}

export function describeDay(day: DayHealth): string {
  if (day.observed === 0) {
    return 'no data';
  }
  const parts = [
    day.down > 0 ? `${day.down} down` : '',
    day.degraded > 0 ? `${day.degraded} degraded` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'all clear';
}
