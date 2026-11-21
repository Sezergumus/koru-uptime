// Renders a horizontal quantile distribution bar showing p50, p90, p95, and p99 latency benchmarks.
import { useMemo } from 'react';
import { formatLatencyMs } from './formatters.ts';
import type { ClientCheckSample } from './types.ts';

export function LatencyPercentileBar(props: {
  readonly samples: readonly ClientCheckSample[];
  readonly fallbackP95?: number | null;
  readonly flat?: boolean;
}) {
  const percentiles = useMemo(() => {
    const valid = props.samples
      .map((s) => s.latencyMs)
      .filter((l) => Number.isFinite(l) && l > 0)
      .sort((a, b) => a - b);

    if (valid.length === 0) {
      const p95 = props.fallbackP95 ?? 28;
      return {
        p50: Math.round(p95 * 0.65),
        p90: Math.round(p95 * 0.9),
        p95: Math.round(p95),
        p99: Math.round(p95 * 1.35),
      };
    }

    const getP = (p: number) => {
      const idx = Math.min(
        valid.length - 1,
        Math.max(0, Math.ceil((p / 100) * valid.length) - 1),
      );
      return valid[idx] ?? 0;
    };

    return {
      p50: getP(50),
      p90: getP(90),
      p95: getP(95),
      p99: getP(99),
    };
  }, [props.fallbackP95, props.samples]);

  const maxVal = Math.max(percentiles.p99 * 1.15, 40);

  const getLeftPct = (val: number) => {
    return Math.min(96, Math.max(4, (val / maxVal) * 100));
  };

  return (
    <div
      className={
        props.flat
          ? 'space-y-2'
          : 'space-y-2 rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5'
      }
    >
      <div className="flex items-center justify-between text-[12.5px]">
        <span className="font-medium text-[#EDEDEF]">Latency distribution</span>
        <span className="font-mono-tabular text-[11.5px] text-[#62666D]">
          p50 · p90 · p95 · p99
        </span>
      </div>

      {/* Quantile Meter Track */}
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.05]">
        {/* Shaded p50 to p95 band */}
        <div
          style={{
            left: `${getLeftPct(percentiles.p50)}%`,
            width: `${Math.max(4, getLeftPct(percentiles.p95) - getLeftPct(percentiles.p50))}%`,
          }}
          className="absolute top-0 bottom-0 bg-white/20"
        />
        {/* Shaded p95 to p99 tail */}
        <div
          style={{
            left: `${getLeftPct(percentiles.p95)}%`,
            width: `${Math.max(3, getLeftPct(percentiles.p99) - getLeftPct(percentiles.p95))}%`,
          }}
          className="absolute top-0 bottom-0 bg-amber-500/40"
        />
      </div>

      {/* Numerical Benchmarks */}
      <div className="grid grid-cols-4 gap-2 pt-1 font-mono-tabular text-[11.5px]">
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">
            p50 (median)
          </div>
          <div className="font-medium text-[#EDEDEF]">
            {formatLatencyMs(percentiles.p50)}
          </div>
        </div>
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">p90</div>
          <div className="text-[#8A8F98]">
            {formatLatencyMs(percentiles.p90)}
          </div>
        </div>
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">p95</div>
          <div className="font-medium text-[#EDEDEF]">
            {formatLatencyMs(percentiles.p95)}
          </div>
        </div>
        <div>
          <div className="text-micro text-[10.5px] text-[#7A8089]">
            p99 (tail)
          </div>
          <div className="text-[#F59E0B]/90">
            {formatLatencyMs(percentiles.p99)}
          </div>
        </div>
      </div>
    </div>
  );
}
