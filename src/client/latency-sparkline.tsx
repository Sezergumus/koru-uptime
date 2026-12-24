// Renders a 24-hour SVG p95 latency area sparkline with interactive hover readouts.
import { useId, useState } from 'react';
import { formatLatencyMs, formatUtcTimestamp } from './formatters.ts';
import type { HourlySummaryBucket } from './types.ts';

export function LatencySparkline(props: {
  readonly buckets: readonly HourlySummaryBucket[];
}) {
  const gradientId = useId();
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const buckets = props.buckets.slice(-24);
  if (buckets.length === 0) {
    return null;
  }

  const values = buckets.map((b) => b.p95 ?? b.avgMs ?? 0);
  const nonZero = values.filter((v) => v > 0);
  if (nonZero.length === 0) {
    return null;
  }

  const minVal = Math.min(...nonZero);
  const maxVal = Math.max(...nonZero);
  const latestVal = values[values.length - 1] ?? null;

  const width = 360;
  const height = 76;
  const padTop = 8;
  const padBottom = 8;
  const usableHeight = height - padTop - padBottom;
  const range = Math.max(maxVal - minVal * 0.7, 10);
  const baseMin = Math.max(0, minVal * 0.7);

  const baseline =
    values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length);
  const spikeThreshold = Math.max(baseline * 1.6, 50);

  const points = values.map((val, idx) => {
    const x =
      buckets.length <= 1 ? width / 2 : (idx / (buckets.length - 1)) * width;
    const normalized = val <= 0 ? 0 : (val - baseMin) / range;
    const y =
      height -
      padBottom -
      Math.min(1, Math.max(0.05, normalized)) * usableHeight;
    const bucket = buckets[idx];
    const hasError =
      bucket !== undefined &&
      (bucket.counts.DOWN > 0 || bucket.counts.DEGRADED > 0);
    const isSpike = val >= spikeThreshold || hasError;
    return { x, y, val, bucket, isSpike, hasError };
  });

  const polylinePoints = points
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const firstX = points[0]?.x.toFixed(1) ?? '0';
  const lastX = points[points.length - 1]?.x.toFixed(1) ?? String(width);
  const areaPoints = `${firstX},${height} ${polylinePoints} ${lastX},${height}`;

  const hoveredPoint =
    hoveredIndex !== null ? (points[hoveredIndex] ?? null) : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-[13px]">
        <span className="font-medium text-[#EDEDEF]">
          24-hour latency (p95)
        </span>
        {hoveredPoint?.bucket ? (
          <span className="font-mono-tabular text-[12px] text-[#EDEDEF]">
            {hoveredPoint.isSpike ? (
              <span className="mr-1.5 font-medium text-amber-400">
                Spike {formatLatencyMs(hoveredPoint.val)}
              </span>
            ) : null}
            {formatUtcTimestamp(hoveredPoint.bucket.bucketStart).slice(11, 16)}{' '}
            UTC · p95 {formatLatencyMs(hoveredPoint.bucket.p95)}
            {hoveredPoint.bucket.avgMs !== null
              ? ` · avg ${formatLatencyMs(hoveredPoint.bucket.avgMs)}`
              : ''}
          </span>
        ) : (
          <span className="font-mono-tabular text-[12px] text-[#8A8F98]">
            min {formatLatencyMs(minVal)} · max {formatLatencyMs(maxVal)} · now{' '}
            {formatLatencyMs(latestVal)}
          </span>
        )}
      </div>

      <div className="relative h-[80px] w-full overflow-hidden rounded-[6px] border border-white/[0.06] bg-[#08090A] px-2 py-1">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          className="h-full w-full overflow-visible"
        >
          <title>24-hour p95 latency trend with anomaly indicators</title>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#EDEDEF" stopOpacity="0.14" />
              <stop offset="100%" stopColor="#EDEDEF" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          <line
            x1="0"
            y1={height / 2}
            x2={width}
            y2={height / 2}
            stroke="rgba(255,255,255,0.04)"
            strokeDasharray="2 3"
          />

          <polygon points={areaPoints} fill={`url(#${gradientId})`} />

          <polyline
            fill="none"
            stroke="rgba(237,237,239,0.75)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polylinePoints}
          />

          {/* Anomaly & Spike highlight beacons */}
          {points
            .filter((p) => p.isSpike)
            .map((p) => (
              <g key={p.bucket?.bucketStart}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="5"
                  fill={p.hasError ? '#EF4444' : '#F59E0B'}
                  fillOpacity="0.28"
                />
                <circle
                  cx={p.x}
                  cy={p.y}
                  r="2.5"
                  fill={p.hasError ? '#EF4444' : '#F59E0B'}
                />
              </g>
            ))}

          {hoveredPoint ? (
            <g>
              <line
                x1={hoveredPoint.x}
                y1={0}
                x2={hoveredPoint.x}
                y2={height}
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="1"
              />
              <circle
                cx={hoveredPoint.x}
                cy={hoveredPoint.y}
                r="3"
                fill="#EDEDEF"
              />
            </g>
          ) : null}
        </svg>

        {/* Interactive 1:1 pointer tracking + keyboard accessible hit zones */}
        <div
          className="absolute inset-0 flex"
          onPointerMove={(event) => {
            if (event.pointerType === 'touch' && event.buttons === 0) {
              return;
            }
            const rect = event.currentTarget.getBoundingClientRect();
            if (rect.width <= 0 || buckets.length === 0) {
              return;
            }
            const ratio = Math.min(
              1,
              Math.max(0, (event.clientX - rect.left) / rect.width),
            );
            const idx = Math.min(
              buckets.length - 1,
              Math.round(ratio * (buckets.length - 1)),
            );
            setHoveredIndex(idx);
          }}
          onPointerLeave={() => setHoveredIndex(null)}
        >
          {buckets.map((bucket, idx) => (
            <button
              key={bucket.bucketStart}
              type="button"
              aria-label={`${formatUtcTimestamp(bucket.bucketStart)} p95 ${formatLatencyMs(bucket.p95)}`}
              onFocus={() => setHoveredIndex(idx)}
              onBlur={() => setHoveredIndex(null)}
              className="h-full flex-1 bg-transparent focus:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-white/30"
            />
          ))}
        </div>
      </div>
    </div>
  );
}
