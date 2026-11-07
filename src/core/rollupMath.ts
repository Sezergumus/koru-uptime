// Computes mergeable latency distributions and explicit time-weighted coverage.
import type { Aggregate, Histogram } from '../shared/rollupTypes.ts';

export const HOUR = 3600;
export const DAY = 86400;
export const HISTOGRAM_MAX = 300000;

export function bucketStart(at: number, size = HOUR): number {
  return Math.floor(at / size) * size;
}

export function emptyAggregate(seconds = 0): Aggregate {
  return {
    counts: { UP: 0, DEGRADED: 0, DOWN: 0 },
    seconds: {
      UP: 0,
      DEGRADED: 0,
      DOWN: 0,
      UNKNOWN: 0,
      UNOBSERVED: seconds,
      PAUSED: 0,
      MAINTENANCE: 0,
      ARCHIVED: 0,
    },
    latencyCount: 0,
    latencySum: 0,
    latencyMin: null,
    latencyMax: null,
    p95: null,
    p95Approximate: true,
    histogram: { version: 1, counts: [], overflowCount: 0, overflowMax: null },
  };
}

export function nearestRank(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? null;
}

export function addLatency(aggregate: Aggregate, latency: number): void {
  aggregate.latencyCount++;
  aggregate.latencySum += latency;
  if (!Number.isFinite(aggregate.latencySum))
    throw new RangeError('Latency sum overflow.');
  aggregate.latencyMin = Math.min(aggregate.latencyMin ?? latency, latency);
  aggregate.latencyMax = Math.max(aggregate.latencyMax ?? latency, latency);
  const histogram = aggregate.histogram;
  if (latency > HISTOGRAM_MAX) {
    histogram.overflowCount++;
    histogram.overflowMax = Math.max(histogram.overflowMax ?? latency, latency);
  } else {
    const edge = Math.ceil(latency);
    const existing = histogram.counts.find((entry) => entry[0] === edge);
    if (existing) existing[1]++;
    else histogram.counts.push([edge, 1]);
  }
}

export function histogramP95(histogram: Histogram): number | null {
  const count = histogram.counts.reduce(
    (sum, entry) => sum + entry[1],
    histogram.overflowCount,
  );
  if (!count) return null;
  const rank = Math.ceil(count * 0.95);
  let seen = 0;
  for (const [edge, frequency] of [...histogram.counts].sort(
    (a, b) => a[0] - b[0],
  )) {
    seen += frequency;
    if (seen >= rank) return edge;
  }
  // Overflow reports an upper bound; the 1 ms error guarantee does not apply here.
  return histogram.overflowMax;
}

export function mergeAggregates(aggregates: readonly Aggregate[]): Aggregate {
  const merged = emptyAggregate();
  const bins = new Map<number, number>();
  for (const item of aggregates) {
    if (item.histogram.version !== 1)
      throw new RangeError('Incompatible histogram version.');
    for (const key of ['UP', 'DEGRADED', 'DOWN'] as const)
      merged.counts[key] += item.counts[key];
    for (const key of Object.keys(
      merged.seconds,
    ) as (keyof Aggregate['seconds'])[])
      merged.seconds[key] += item.seconds[key];
    merged.latencyCount += item.latencyCount;
    merged.latencySum += item.latencySum;
    if (!Number.isFinite(merged.latencySum))
      throw new RangeError('Latency sum overflow.');
    if (item.latencyMin !== null)
      merged.latencyMin = Math.min(
        merged.latencyMin ?? item.latencyMin,
        item.latencyMin,
      );
    if (item.latencyMax !== null)
      merged.latencyMax = Math.max(
        merged.latencyMax ?? item.latencyMax,
        item.latencyMax,
      );
    for (const [edge, count] of item.histogram.counts)
      bins.set(edge, (bins.get(edge) ?? 0) + count);
    merged.histogram.overflowCount += item.histogram.overflowCount;
    if (item.histogram.overflowMax !== null)
      merged.histogram.overflowMax = Math.max(
        merged.histogram.overflowMax ?? item.histogram.overflowMax,
        item.histogram.overflowMax,
      );
  }
  merged.histogram.counts = [...bins].sort((a, b) => a[0] - b[0]);
  merged.p95 = histogramP95(merged.histogram);
  return merged;
}

export function averageLatency(aggregate: Aggregate): number | null {
  return aggregate.latencyCount
    ? aggregate.latencySum / aggregate.latencyCount
    : null;
}

export function uptime(aggregate: Aggregate): number | null {
  const total =
    aggregate.seconds.UP + aggregate.seconds.DEGRADED + aggregate.seconds.DOWN;
  return total ? aggregate.seconds.UP / total : null;
}
