// Renders the last 90 days as a koru spiral: one bar per day, oldest at the center, today at the tip.
import { useMemo, useState } from 'react';
import { classifyDailyBucketState, formatUtcDateShort } from './formatters.ts';
import type { ClientMonitor } from './types.ts';

type SpiralDay = {
  readonly bucketStart: number;
  readonly down: number;
  readonly degraded: number;
  readonly observed: number;
};

const SIZE = 300;
const CENTER = SIZE / 2;
const INNER_RADIUS = 20;
const OUTER_RADIUS = 132;
const TURNS = 2.75;

const DAY_SECONDS = 86_400;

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
): SpiralDay[] {
  return Array.from({ length: count }, (_, index) => {
    const bucketStart = today - (count - 1 - index) * DAY_SECONDS;
    const states = monitors.map((m) => dayStateOf(m, bucketStart, today));
    const down = states.filter((s) => s === 'DOWN').length;
    const degraded = states.filter((s) => s === 'DEGRADED').length;
    const up = states.filter((s) => s === 'UP').length;
    return { bucketStart, down, degraded, observed: down + degraded + up };
  });
}

// Squared radius grows linearly, which spaces days evenly along the curve.
function placeDay(index: number, total: number) {
  const progress = total <= 1 ? 1 : index / (total - 1);
  const radius = Math.sqrt(
    INNER_RADIUS ** 2 + progress * (OUTER_RADIUS ** 2 - INNER_RADIUS ** 2),
  );
  const turn = (radius - INNER_RADIUS) / (OUTER_RADIUS - INNER_RADIUS);
  const angle = turn * TURNS * Math.PI * 2 - Math.PI * 0.7;
  return { progress, radius, angle };
}

function describeDay(day: SpiralDay): string {
  if (day.observed === 0) {
    return 'no data';
  }
  const parts = [
    day.down > 0 ? `${day.down} down` : '',
    day.degraded > 0 ? `${day.degraded} degraded` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'all clear';
}

export function KoruSpiral(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly today: number;
  readonly selectedDay: number | null;
  readonly onSelectDay: (bucketStart: number) => void;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const days = useMemo(
    () => collectDays(props.monitors, props.today, 90),
    [props.monitors, props.today],
  );
  const affected = days.filter((d) => d.down + d.degraded > 0).length;
  const hoveredDay = hovered === null ? undefined : days[hovered];

  return (
    <div className="koru-spiral">
      {/* biome-ignore lint/a11y/useSemanticElements: fieldset cannot be used inside SVG */}
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        role="group"
        onPointerLeave={() => setHovered(null)}
      >
        <title>{`Last ${days.length} days: ${affected} with an outage or degradation`}</title>
        {days.map((day, index) => {
          const { progress, radius, angle } = placeDay(index, days.length);
          const color =
            day.down > 0
              ? 'var(--state-down)'
              : day.degraded > 0
                ? 'var(--state-degraded)'
                : day.observed > 0
                  ? 'var(--state-up)'
                  : 'rgba(255,255,255,0.3)';
          const hasIssue = day.down + day.degraded > 0;
          const isToday = index === days.length - 1;
          const length = 9 + progress * 15 + (hasIssue ? 6 : 0);
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const inner = radius - length / 2;
          const outer = radius + length / 2;
          const line = {
            x1: CENTER + cos * inner,
            y1: CENTER + sin * inner,
            x2: CENTER + cos * outer,
            y2: CENTER + sin * outer,
          };
          return (
            // biome-ignore lint/a11y/useSemanticElements: SVG has no native button
            <g
              key={day.bucketStart}
              className="koru-day"
              style={{ animationDelay: `${index * 7}ms` }}
              onPointerEnter={() => setHovered(index)}
              role="button"
              tabIndex={hasIssue ? 0 : -1}
              aria-label={`${formatUtcDateShort(day.bucketStart)}: ${describeDay(day)}`}
              aria-pressed={props.selectedDay === day.bucketStart}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              onClick={() => props.onSelectDay(day.bucketStart)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  props.onSelectDay(day.bucketStart);
                }
              }}
            >
              <line {...line} stroke="transparent" strokeWidth={13} />
              {hasIssue || isToday ? (
                <line
                  {...line}
                  stroke={color}
                  strokeOpacity={0.22}
                  strokeWidth={13}
                  strokeLinecap="round"
                />
              ) : null}
              <line
                {...line}
                stroke={
                  hovered === index || props.selectedDay === day.bucketStart
                    ? '#fff'
                    : color
                }
                strokeOpacity={hasIssue ? 1 : 0.4 + progress * 0.55}
                strokeWidth={3 + progress * 2.4}
                strokeLinecap="round"
              />
            </g>
          );
        })}
      </svg>
      <div className="koru-spiral-caption">
        {hoveredDay
          ? `${formatUtcDateShort(hoveredDay.bucketStart)} · ${describeDay(hoveredDay)}`
          : `${days.length} days, today at the tip`}
      </div>
    </div>
  );
}
