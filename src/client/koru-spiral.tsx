// Renders the Koru mark as an engraving: 90 days of every monitor curl inward to the live status dot.
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { KORU_BRAND } from './brand.ts';
import {
  collectDays,
  DAY_SECONDS,
  type DayHealth,
  dayStateOf,
  describeDay,
} from './daily-health.ts';
import { classifyDailyBucketState, formatUtcDateShort } from './formatters.ts';
import type { ClientMonitor } from './types.ts';

type Cell = ReturnType<typeof dayStateOf>;
type Rgb = readonly [number, number, number];
type Spine = {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
  readonly girth: number;
};
export type KoruState = 'up' | 'degraded' | 'down' | 'idle';

const DAYS = 90;
const STEPS_PER_DAY = 5;
const STEPS = DAYS * STEPS_PER_DAY;
const LINES = 56;
const UNFURL_MS = 1700;
const RUN_MS = 1100;

const GROUND: Rgb = [10, 11, 13];
const SILVER: Rgb = [236, 238, 242];
const LIGHT: Record<KoruState, Rgb> = {
  up: [52, 211, 153],
  degraded: [245, 176, 65],
  down: [248, 96, 96],
  idle: [150, 156, 166],
};
const CELL_COLOR: Partial<Record<Cell, Rgb>> = {
  DOWN: [255, 92, 92],
  DEGRADED: [250, 180, 70],
};
const SEVERITY: readonly Cell[] = [
  'UNOBSERVED',
  'MAINTENANCE',
  'UP',
  'DEGRADED',
  'DOWN',
];

// The spine follows KORU_BRAND.spiralPath exactly: stem, outer arc, inner curl.
const SPINE: readonly Spine[] = (() => {
  const dense: { x: number; y: number }[] = [];
  for (let i = 0; i < 200; i += 1) {
    const t = i / 200;
    const u = 1 - t;
    dense.push({
      x: u * u * 4.8 + 2 * u * t * 5.5 + t * t * 5.5,
      y: u * u * 25 + 2 * u * t * 20.5 + t * t * 16,
    });
  }
  const arc = (cy: number, r: number, from: number, sweep: number) => {
    for (let i = 0; i < 1000; i += 1) {
      const a = ((from + (sweep * i) / 999) * Math.PI) / 180;
      dense.push({ x: 16 + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  };
  arc(16, 10.5, 180, 270);
  arc(20.5, 6, 90, 225);

  const lengths = [0];
  for (let i = 1; i < dense.length; i += 1) {
    const a = dense[i - 1];
    const b = dense[i];
    lengths.push(
      (lengths[i - 1] ?? 0) + (a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0),
    );
  }
  const total = lengths.at(-1) ?? 1;
  const points: { x: number; y: number }[] = [];
  let cursor = 0;
  for (let step = 0; step <= STEPS; step += 1) {
    const target = (step / STEPS) * total;
    while (cursor < dense.length - 1 && (lengths[cursor] ?? 0) < target) {
      cursor += 1;
    }
    points.push(dense[cursor] ?? { x: 0, y: 0 });
  }
  return points.map((p, step) => {
    const a = points[Math.max(0, step - 2)] ?? p;
    const b = points[Math.min(STEPS, step + 2)] ?? p;
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const s = step / STEPS;
    // The frond swells through the outer arc and rounds off at the tip.
    const swell =
      1.35 + 1.55 * Math.sin(Math.PI * Math.min(1, s * 1.18)) ** 1.4;
    const tip = Math.sqrt(1 - Math.max(0, (s - 0.945) / 0.055) ** 2);
    return {
      x: p.x,
      y: p.y,
      nx: (b.y - a.y) / length,
      ny: -(b.x - a.x) / length,
      girth: swell * tip,
    };
  });
})();

// Lines wrap a round stem, so they gather toward its edges like an engraving.
function linePoint(step: number, line: number) {
  const spine = SPINE[step] ?? SPINE[0];
  if (!spine) return { x: 0, y: 0, sin: 0, cos: 1, nx: 0, ny: 0 };
  const base = ((line + 0.5) / LINES - 0.5) * Math.PI * 0.97;
  const phi =
    base + 0.3 * Math.cos(base) * Math.sin((step / STEPS) * Math.PI * 3);
  const sin = Math.sin(phi);
  return {
    x: spine.x + spine.nx * sin * spine.girth,
    y: spine.y + spine.ny * sin * spine.girth,
    sin,
    cos: Math.cos(phi),
    nx: spine.nx,
    ny: spine.ny,
  };
}

function layoutFor(width: number, height: number) {
  const isPhone = width < 600;
  const scale = isPhone
    ? Math.min(width / 31, 12.5)
    : Math.min(height / 28.5, (width * 0.52) / 27);
  return {
    scale,
    left: (isPhone ? width * 0.5 : width * 0.74) - 16.2 * scale,
    top: (isPhone ? 172 : height * 0.5) - 15.6 * scale,
  };
}

function mix(a: Rgb, b: Rgb, amount: number): Rgb {
  const k = Math.max(0, Math.min(1, amount));
  return [
    a[0] + (b[0] - a[0]) * k,
    a[1] + (b[1] - a[1]) * k,
    a[2] + (b[2] - a[2]) * k,
  ];
}

const css = (c: Rgb) =>
  `rgb(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])})`;

// Every line shows one monitor; when monitors outnumber lines, a line shows its worst one.
function buildLines(
  monitors: readonly ClientMonitor[],
  today: number,
): Cell[][] {
  const firstDay = today - (DAYS - 1) * DAY_SECONDS;
  const histories = monitors.map((monitor) => {
    const cells: Cell[] = Array.from({ length: DAYS }, () => 'UNOBSERVED');
    for (const bucket of monitor.dailyRollups) {
      const index = (bucket.bucketStart - firstDay) / DAY_SECONDS;
      if (index >= 0 && index < DAYS) {
        cells[index] = classifyDailyBucketState(bucket);
      }
    }
    cells[DAYS - 1] = dayStateOf(monitor, today, today);
    return cells;
  });
  const count = histories.length;
  return Array.from({ length: LINES }, (_, line) => {
    const from = Math.floor((line * count) / LINES);
    const to = Math.max(from + 1, Math.floor(((line + 1) * count) / LINES));
    const members = histories.slice(from, to);
    return Array.from({ length: DAYS }, (_, day) =>
      members.reduce<Cell>((worst, cells) => {
        const cell = cells[day] ?? 'UNOBSERVED';
        return SEVERITY.indexOf(cell) > SEVERITY.indexOf(worst) ? cell : worst;
      }, 'UNOBSERVED'),
    );
  });
}

function prepare(canvas: HTMLCanvasElement, clear: boolean) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(canvas.offsetWidth * ratio);
  const height = Math.round(canvas.offsetHeight * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const layout = layoutFor(canvas.offsetWidth, canvas.offsetHeight);
  if (clear) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
  }
  ctx.setTransform(
    layout.scale * ratio,
    0,
    0,
    layout.scale * ratio,
    layout.left * ratio,
    layout.top * ratio,
  );
  return { ctx, px: 1 / layout.scale };
}

function engrave(
  canvas: HTMLCanvasElement,
  lines: readonly (readonly Cell[])[],
  state: KoruState,
  from: number,
  to: number,
) {
  const ready = prepare(canvas, from === 0);
  if (!ready) return;
  const { ctx, px } = ready;
  const { cx, cy } = KORU_BRAND.dotCenter;
  ctx.lineCap = 'butt';
  for (let step = from; step < to; step += 1) {
    const day = Math.floor(step / STEPS_PER_DAY);
    const age = step / STEPS;
    for (let line = 0; line < LINES; line += 1) {
      const a = linePoint(step, line);
      const b = linePoint(Math.min(STEPS, step + 1), line);
      const cell = lines[line]?.[day] ?? 'UNOBSERVED';
      // Key light from the upper left, plus the status dot lighting whatever faces it.
      const key = Math.max(
        0,
        a.sin * (a.nx * -0.5 + a.ny * -0.72) + a.cos * 0.42,
      );
      const dx = cx - a.x;
      const dy = cy - a.y;
      const distance = Math.hypot(dx, dy) || 1;
      const facing = Math.max(
        0,
        (a.sin * (a.nx * dx + a.ny * dy)) / distance + 0.25,
      );
      const glow = Math.min(1, facing * (6.2 / distance) ** 1.7);
      // The oldest days dissolve into the dark instead of ending in a cut.
      const fade = Math.min(1, (age / 0.13) ** 1.5);
      const observed = cell === 'UNOBSERVED' ? 0.42 : 1;
      const issue = CELL_COLOR[cell];
      let color = mix(
        GROUND,
        SILVER,
        (0.09 + 0.86 * key ** 1.35) * fade * observed,
      );
      color = mix(color, LIGHT[state], glow * 0.85 * fade);
      if (issue) color = mix(GROUND, issue, 0.88 + 0.12 * key);
      ctx.strokeStyle = css(color);
      ctx.lineWidth = (issue ? 2.6 : 0.75 + key * 0.45) * px;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      // Covering every step twice hides the seams that single butt joints leave.
      const reach = issue && (step + 1) % STEPS_PER_DAY === 0 ? 0 : 1;
      ctx.lineTo(b.x + (b.x - a.x) * reach, b.y + (b.y - a.y) * reach);
      ctx.stroke();
    }
  }
}

type Run = { readonly line: number; readonly startedAt: number };

function drawOverlay(
  canvas: HTMLCanvasElement,
  focusDay: number | null,
  runs: readonly Run[],
  now: number,
) {
  const ready = prepare(canvas, true);
  if (!ready) return;
  const { ctx, px } = ready;
  const trace = (line: number, from: number, to: number) => {
    ctx.beginPath();
    for (let step = Math.max(0, from); step <= Math.min(STEPS, to); step += 1) {
      const p = linePoint(step, line);
      ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
  };
  if (focusDay !== null) {
    ctx.lineWidth = 1.3 * px;
    for (let line = 0; line < LINES; line += 1) {
      const { cos } = linePoint(focusDay * STEPS_PER_DAY, line);
      ctx.strokeStyle = `rgba(255,255,255,${0.35 + cos * 0.6})`;
      trace(line, focusDay * STEPS_PER_DAY, (focusDay + 1) * STEPS_PER_DAY);
    }
  }
  ctx.lineCap = 'round';
  for (const run of runs) {
    const t = (now - run.startedAt) / RUN_MS;
    if (t < 0 || t > 1) continue;
    const head = Math.round(STEPS * (0.62 + 0.46 * (1 - (1 - t) ** 2)));
    for (let tail = 0; tail < 10; tail += 1) {
      const end = head - tail * 4;
      if (end - 4 > STEPS) continue;
      ctx.strokeStyle = `rgba(255,255,255,${(1 - tail / 10) ** 2 * 0.95})`;
      ctx.lineWidth = 1.5 * px;
      trace(run.line, end - 4, end);
    }
  }
}

function dayAt(width: number, height: number, px: number, py: number) {
  const { scale, left, top } = layoutFor(width, height);
  const x = (px - left) / scale;
  const y = (py - top) / scale;
  let best: number | null = null;
  let closest = 1.12;
  for (const [step, spine] of SPINE.entries()) {
    const ratio =
      Math.hypot(spine.x - x, spine.y - y) / Math.max(spine.girth, 0.8);
    if (ratio < closest) {
      closest = ratio;
      best = Math.min(DAYS - 1, Math.floor(step / STEPS_PER_DAY));
    }
  }
  return best;
}

const prefersStill = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;

export function KoruSpiral(props: {
  readonly monitors: readonly ClientMonitor[];
  readonly state: KoruState;
  readonly today: number;
  readonly selectedDay: number | null;
  readonly onSelectDay: (bucketStart: number) => void;
}) {
  const { monitors, state, today } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const unfurledRef = useRef(false);
  const runsRef = useRef<Run[]>([]);
  const frameRef = useRef(0);
  const checkedRef = useRef<ReadonlyMap<string, number | null>>(new Map());
  const focusRef = useRef<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hover, setHover] = useState<{
    readonly day: number;
    readonly x: number;
    readonly y: number;
  } | null>(null);

  // Live checks replace monitor objects constantly; redraw only when a cell really changes.
  const signature = JSON.stringify(
    useMemo(() => buildLines(monitors, today), [monitors, today]),
  );
  const lines = useMemo(() => JSON.parse(signature) as Cell[][], [signature]);
  const days = useMemo<readonly DayHealth[]>(
    () => collectDays(monitors, today, DAYS),
    [monitors, today],
  );
  const firstDay = today - (DAYS - 1) * DAY_SECONDS;
  const selected =
    props.selectedDay === null
      ? null
      : (props.selectedDay - firstDay) / DAY_SECONDS;
  const focusDay = hover?.day ?? selected;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: root.offsetWidth, height: root.offsetHeight }),
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || size.width === 0) return;
    if (unfurledRef.current || prefersStill()) {
      unfurledRef.current = true;
      engrave(canvas, lines, state, 0, STEPS);
      return;
    }
    let frame = 0;
    let drawn = 0;
    const startedAt = performance.now();
    const grow = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - startedAt) / UNFURL_MS));
      const target = Math.max(1, Math.round(STEPS * (1 - (1 - t) ** 2.4)));
      if (target > drawn) {
        engrave(canvas, lines, state, drawn, target);
        drawn = target;
      }
      if (t < 1) frame = requestAnimationFrame(grow);
      else unfurledRef.current = true;
    };
    frame = requestAnimationFrame(grow);
    return () => cancelAnimationFrame(frame);
  }, [lines, state, size]);

  useEffect(() => {
    focusRef.current = focusDay;
    if (overlayRef.current && size.width > 0) {
      drawOverlay(
        overlayRef.current,
        focusDay,
        runsRef.current,
        performance.now(),
      );
    }
  }, [focusDay, size]);

  // Each completed check sends one light along its line into the status dot.
  useEffect(() => {
    const previous = checkedRef.current;
    checkedRef.current = new Map(monitors.map((m) => [m.key, m.lastCheckedAt]));
    if (previous.size === 0 || document.hidden || prefersStill()) return;
    const now = performance.now();
    const fresh = monitors.flatMap((monitor, index) =>
      previous.has(monitor.key) &&
      previous.get(monitor.key) !== monitor.lastCheckedAt
        ? [
            {
              line: Math.min(
                LINES - 1,
                Math.floor(((index + 0.5) / monitors.length) * LINES),
              ),
              startedAt: now,
            },
          ]
        : [],
    );
    if (fresh.length === 0) return;
    runsRef.current = [...runsRef.current, ...fresh].slice(-24);
    cancelAnimationFrame(frameRef.current);
    const tick = (time: number) => {
      runsRef.current = runsRef.current.filter(
        (run) => time - run.startedAt < RUN_MS,
      );
      if (overlayRef.current) {
        drawOverlay(
          overlayRef.current,
          focusRef.current,
          runsRef.current,
          time,
        );
      }
      if (runsRef.current.length > 0) {
        frameRef.current = requestAnimationFrame(tick);
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [monitors]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  const locate = (event: React.MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const day = dayAt(box.width, box.height, x, y);
    return day === null ? null : { day, x, y };
  };

  const described = days[focusDay ?? DAYS - 1];
  const label = described
    ? `${formatUtcDateShort(described.bucketStart)}: ${describeDay(described)}`
    : '';
  const { scale, left, top } = layoutFor(size.width, size.height);
  const dot = KORU_BRAND.dotCenter;

  return (
    <div
      ref={rootRef}
      className="koru-stage"
      role="slider"
      tabIndex={0}
      aria-label="Daily health, last 90 days"
      aria-valuemin={1}
      aria-valuemax={DAYS}
      aria-valuenow={(focusDay ?? DAYS - 1) + 1}
      aria-valuetext={label}
      style={{ cursor: hover ? 'pointer' : undefined }}
      onKeyDown={(event) => {
        const move = {
          ArrowLeft: -1,
          ArrowDown: -1,
          ArrowRight: 1,
          ArrowUp: 1,
        }[event.key];
        if (move === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        const next = Math.max(0, Math.min(DAYS - 1, (selected ?? DAYS) + move));
        if (next !== selected) {
          props.onSelectDay(firstDay + next * DAY_SECONDS);
        }
      }}
      onPointerMove={(event) => setHover(locate(event))}
      onPointerLeave={() => setHover(null)}
      onClick={(event) => {
        const hit = locate(event);
        if (hit) props.onSelectDay(firstDay + hit.day * DAY_SECONDS);
      }}
    >
      {size.width > 0 ? (
        <span
          className="koru-dot"
          style={{
            left: left + dot.cx * scale,
            top: top + dot.cy * scale,
            width: dot.r * 2 * scale,
            height: dot.r * 2 * scale,
          }}
        />
      ) : null}
      <canvas ref={baseRef} />
      <canvas ref={overlayRef} />
      {hover ? (
        <div className="koru-tip" style={{ left: hover.x, top: hover.y }}>
          {label}
        </div>
      ) : null}
    </div>
  );
}
