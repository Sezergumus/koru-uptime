// Renders the Koru mark as an engraving: 90 days of every monitor curl inward to the live status dot.
import type React from 'react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { KORU_BRAND } from './brand.ts';
import { DAY_SECONDS } from './daily-health.ts';
import { formatUtcDateShort } from './formatters.ts';
import {
  KORU_DAYS,
  type KoruCell,
  type KoruRow,
  type KoruState,
  stateOn,
} from './koru-history.ts';

type Rgb = readonly [number, number, number];
type Spine = {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
  readonly girth: number;
};

const DAYS = KORU_DAYS;
const STEPS_PER_DAY = 5;
const STEPS = DAYS * STEPS_PER_DAY;
const LINES = 56;
const UNFURL_MS = 1050;
const IGNITE_MS = 750;
const LANDING_STEPS = 110;
const RUN_MS = 1100;
const WAVE_MS = 1700;

const GROUND: Rgb = [10, 11, 13];
const SILVER: Rgb = [236, 238, 242];
const LIGHT: Record<KoruState, Rgb> = {
  up: [52, 211, 153],
  degraded: [245, 176, 65],
  down: [248, 96, 96],
  maintenance: [129, 132, 255],
  idle: [150, 156, 166],
};
const GRAVITY: Record<KoruState, number> = {
  up: 0,
  maintenance: 1,
  degraded: 2,
  down: 3,
  idle: 4,
};
const CELL_COLOR: Partial<Record<KoruCell, Rgb>> = {
  DOWN: [255, 92, 92],
  DEGRADED: [250, 180, 70],
};
const SEVERITY: readonly KoruCell[] = [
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
function computePoint(step: number, line: number) {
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

type LinePoint = ReturnType<typeof computePoint> & {
  readonly key: number;
  readonly glow: number;
};

// The shape and its light never change, so both are worked out once.
const POINTS: readonly LinePoint[] = Array.from(
  { length: (STEPS + 1) * LINES },
  (_, index) => {
    const p = computePoint(Math.floor(index / LINES), index % LINES);
    const dx = KORU_BRAND.dotCenter.cx - p.x;
    const dy = KORU_BRAND.dotCenter.cy - p.y;
    const distance = Math.hypot(dx, dy) || 1;
    const facing = Math.max(
      0,
      (p.sin * (p.nx * dx + p.ny * dy)) / distance + 0.25,
    );
    return {
      ...p,
      // Key light from the upper left, plus the status dot lighting whatever faces it.
      key: Math.max(0, p.sin * (p.nx * -0.5 + p.ny * -0.72) + p.cos * 0.42),
      glow: Math.min(1, facing * (6.2 / distance) ** 1.7),
    };
  },
);

const linePoint = (step: number, line: number) =>
  POINTS[step * LINES + line] as LinePoint;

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

// Every line shows one monitor; when monitors outnumber lines, a line shares several.
function membersOf(line: number, count: number): readonly [number, number] {
  const from = Math.floor((line * count) / LINES);
  return [from, Math.max(from + 1, Math.floor(((line + 1) * count) / LINES))];
}

// A shared line always shows its worst monitor.
function buildLines(rows: readonly KoruRow[]): KoruCell[][] {
  return Array.from({ length: LINES }, (_, line) => {
    const members = rows.slice(...membersOf(line, rows.length));
    return Array.from({ length: DAYS }, (_, day) =>
      members.reduce<KoruCell>((worst, row) => {
        const cell = row.cells[day] ?? 'UNOBSERVED';
        return SEVERITY.indexOf(cell) > SEVERITY.indexOf(worst) ? cell : worst;
      }, 'UNOBSERVED'),
    );
  });
}

type Size = { readonly width: number; readonly height: number };

// The size is passed in, because measuring the page here would force a layout on every frame.
function prepare(canvas: HTMLCanvasElement, size: Size, clear: boolean) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(size.width * ratio);
  const height = Math.round(size.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const layout = layoutFor(size.width, size.height);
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
  size: Size,
  lines: readonly (readonly KoruCell[])[],
  state: KoruState,
  from: number,
  to: number,
  clear: boolean,
  only?: ReadonlySet<number>,
) {
  const ready = prepare(canvas, size, clear);
  if (!ready) return;
  const { ctx, px } = ready;
  ctx.lineCap = 'butt';
  for (let step = from; step < to; step += 1) {
    const day = Math.floor(step / STEPS_PER_DAY);
    const age = step / STEPS;
    for (let line = 0; line < LINES; line += 1) {
      if (only && !only.has(line)) continue;
      const a = linePoint(step, line);
      const b = linePoint(Math.min(STEPS, step + 1), line);
      const cell = lines[line]?.[day] ?? 'UNOBSERVED';
      const { key, glow } = a;
      // The oldest days dissolve into the dark instead of ending in a cut.
      const fade = Math.min(1, (age / 0.13) ** 1.5);
      const observed = cell === 'UNOBSERVED' ? 0.42 : 1;
      const issue = CELL_COLOR[cell];
      let color = mix(
        GROUND,
        SILVER,
        (only ? 0.5 + 0.5 * key : 0.09 + 0.86 * key ** 1.35) * fade * observed,
      );
      color = mix(color, LIGHT[state], glow * 0.85 * fade);
      if (issue) color = mix(GROUND, issue, 0.88 + 0.12 * key);
      // Fading through transparency lets the light behind the stem through.
      ctx.globalAlpha = issue ? 1 : fade;
      ctx.strokeStyle = css(color);
      ctx.lineWidth = (issue ? 2.6 : (only ? 1.1 : 0.75) + key * 0.45) * px;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      // Covering every step twice hides the seams that single butt joints leave.
      const reach = issue && (step + 1) % STEPS_PER_DAY === 0 ? 0 : 1;
      ctx.lineTo(b.x + (b.x - a.x) * reach, b.y + (b.y - a.y) * reach);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

type Run = { readonly line: number; readonly startedAt: number };
type Overlay = {
  runs: readonly Run[];
  wave: { readonly step: number; readonly state: KoruState } | null;
  focusDay: number | null;
  pastDay: number | null;
  lines: readonly (readonly KoruCell[])[];
};

function drawOverlay(
  canvas: HTMLCanvasElement,
  size: Size,
  overlay: Overlay,
  now: number,
) {
  const ready = prepare(canvas, size, true);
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

  // While looking at a past day, everything after it has not happened yet.
  if (overlay.pastDay !== null) {
    const from = (overlay.pastDay + 1) * STEPS_PER_DAY;
    ctx.beginPath();
    for (const side of [1, -1]) {
      for (let i = 0; i <= STEPS - from; i += 1) {
        const spine = SPINE[side === 1 ? from + i : STEPS - i];
        if (!spine) continue;
        const reach = side * (spine.girth + 2 * px);
        ctx.lineTo(spine.x + spine.nx * reach, spine.y + spine.ny * reach);
      }
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(10,11,13,0.8)';
    ctx.fill();
  }

  const day = overlay.focusDay ?? overlay.pastDay;
  if (day !== null) {
    for (let line = 0; line < LINES; line += 1) {
      const { cos } = linePoint(day * STEPS_PER_DAY, line);
      const issue = CELL_COLOR[overlay.lines[line]?.[day] ?? 'UNOBSERVED'];
      ctx.lineWidth = (issue ? 2.8 : 1.3) * px;
      const [red, green, blue] = issue ?? [255, 255, 255];
      ctx.strokeStyle = `rgba(${red},${green},${blue},${issue ? 1 : 0.2 + cos * 0.5})`;
      trace(line, day * STEPS_PER_DAY, (day + 1) * STEPS_PER_DAY);
    }
  }

  if (overlay.wave) {
    const { step, state } = overlay.wave;
    const [red, green, blue] = mix(LIGHT[state], [255, 255, 255], 0.55);
    const width = 26;
    ctx.lineWidth = 1.5 * px;
    for (let offset = -width; offset < width; offset += 2) {
      const strength =
        (1 - Math.abs(offset) / width) ** 2 *
        Math.max(0, Math.min(1, (step + offset) / 60));
      for (let line = 0; line < LINES; line += 1) {
        const at = step + offset;
        if (at < 0 || at >= STEPS) continue;
        const { cos } = linePoint(at, line);
        ctx.strokeStyle = `rgba(${red},${green},${blue},${strength * (0.35 + cos * 0.65)})`;
        trace(line, at, at + 2);
      }
    }
  }

  ctx.lineCap = 'round';
  for (const run of overlay.runs) {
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

type Hit = { readonly day: number; readonly line: number };

// While dragging, only days near the current one count, so the pointer never jumps between coils.
function hitTest(
  width: number,
  height: number,
  px: number,
  py: number,
  dragDay: number | null,
): Hit | null {
  const { scale, left, top } = layoutFor(width, height);
  const x = (px - left) / scale;
  const y = (py - top) / scale;
  let best: number | null = null;
  let closest = dragDay === null ? 1.12 : Number.POSITIVE_INFINITY;
  for (const [step, spine] of SPINE.entries()) {
    if (dragDay !== null && Math.abs(step / STEPS_PER_DAY - dragDay) > 14) {
      continue;
    }
    const ratio =
      Math.hypot(spine.x - x, spine.y - y) / Math.max(spine.girth, 0.8);
    if (ratio < closest) {
      closest = ratio;
      best = step;
    }
  }
  const spine = best === null ? undefined : SPINE[best];
  if (best === null || !spine) return null;
  const across =
    ((x - spine.x) * spine.nx + (y - spine.y) * spine.ny) / spine.girth;
  let line = 0;
  for (let i = 1; i < LINES; i += 1) {
    if (
      Math.abs(linePoint(best, i).sin - across) <
      Math.abs(linePoint(best, line).sin - across)
    ) {
      line = i;
    }
  }
  return { day: Math.min(DAYS - 1, Math.floor(best / STEPS_PER_DAY)), line };
}

const prefersStill = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches;

// Moves the dot along the spine and then in a closing turn to its resting place in the center.
function placeDot(
  dot: HTMLElement | null,
  travelled: number | null,
  scale: number,
) {
  if (!dot) return;
  if (travelled === null) {
    dot.style.transform = '';
    dot.style.zIndex = '';
    return;
  }
  const { cx, cy } = KORU_BRAND.dotCenter;
  const at = SPINE[Math.min(STEPS, Math.floor(travelled))] ?? SPINE.at(-1);
  if (!at) return;
  const landing = Math.max(0, (travelled - STEPS) / LANDING_STEPS);
  const angle = landing * Math.PI * 0.9;
  const reach = (1 - landing) * scale;
  const dx = at.x - cx;
  const dy = at.y - cy;
  const x = (dx * Math.cos(angle) - dy * Math.sin(angle)) * reach;
  const y = (dx * Math.sin(angle) + dy * Math.cos(angle)) * reach;
  const grown = 0.3 + 0.7 * landing ** 1.5;
  dot.style.zIndex = '1';
  dot.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${grown})`;
}

// The change of color passes through white heat, so red never fades to green through brown.
function flare(dot: HTMLElement | null, light: HTMLElement | null) {
  light?.animate(
    [{ opacity: 0 }, { opacity: 0.95, offset: 0.3 }, { opacity: 0 }],
    { duration: 700, easing: 'ease-out' },
  );
  const rest = 'translate(-50%, -50%)';
  dot?.animate(
    [
      { transform: `${rest} scale(1)` },
      { transform: `${rest} scale(1.12)`, offset: 0.3 },
      { transform: `${rest} scale(1)` },
    ],
    { duration: 700, easing: 'ease-out' },
  );
}

const CELL_LABEL: Record<KoruCell, string> = {
  UP: 'up',
  DEGRADED: 'degraded',
  DOWN: 'down',
  MAINTENANCE: 'maintenance',
  UNOBSERVED: 'no data',
};

export function KoruSpiral(props: {
  readonly rows: readonly KoruRow[];
  readonly state: KoruState;
  readonly today: number;
  readonly selectedDay?: number | null;
  readonly highlight?: ReadonlySet<string> | null;
  // Without a handler the mark is a still picture, as on the sign-in page.
  readonly onSelectDay?: (day: number | null) => void;
  // Shows the finished mark at once instead of drawing it.
  readonly opensStill?: boolean;
}) {
  const { rows, state, today, onSelectDay, opensStill = false } = props;
  const highlight = props.highlight ?? null;
  const rootRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const overlayState = useRef<Overlay>({
    runs: [],
    wave: null,
    focusDay: null,
    pastDay: null,
    lines: [],
  });
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const dotRef = useRef<HTMLSpanElement>(null);
  const flareRef = useRef<HTMLSpanElement>(null);
  const openedAtRef = useRef<number | null>(null);
  const unfurledRef = useRef(false);
  const paintedRef = useRef(state);
  const wasPastRef = useRef(false);
  const frameRef = useRef(0);
  const dragRef = useRef<number | null>(null);
  const checkedRef = useRef<ReadonlyMap<string, number | null>>(new Map());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [lit, setLit] = useState<KoruState>(() =>
    prefersStill() ? state : 'idle',
  );
  const [hover, setHover] = useState<
    (Hit & { readonly x: number; readonly y: number }) | null
  >(null);

  // Live checks replace rows constantly; redraw only when a cell really changes.
  const signature = JSON.stringify(useMemo(() => buildLines(rows), [rows]));
  const lines = useMemo(
    () => JSON.parse(signature) as KoruCell[][],
    [signature],
  );
  const firstDay = today - (DAYS - 1) * DAY_SECONDS;
  const pastDay =
    props.selectedDay === null || props.selectedDay === undefined
      ? null
      : (props.selectedDay - firstDay) / DAY_SECONDS;
  const isPast = pastDay !== null;
  const hoverDay = hover?.day ?? null;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: root.offsetWidth, height: root.offsetHeight }),
    );
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  // Dragging through days switches the light often, so each finished engraving is kept.
  const prints = useMemo(() => {
    const kept = new Map<KoruState, HTMLCanvasElement>();
    return {
      get(light: KoruState) {
        const found = kept.get(light);
        if (found) return found;
        const print = document.createElement('canvas');
        engrave(print, size, lines, light, 0, STEPS, true);
        kept.set(light, print);
        return print;
      },
    };
  }, [lines, size]);

  const paint = useCallback(
    (canvas: HTMLCanvasElement, light: KoruState) => {
      const print = prints.get(light);
      const ready = prepare(canvas, size, true);
      if (!ready) return;
      ready.ctx.setTransform(1, 0, 0, 1, 0, 0);
      ready.ctx.drawImage(print, 0, 0);
    },
    [prints, size],
  );

  // The pointer over the mark announces a drag, so its lights are prepared one per pause.
  const isPointed = hover !== null;
  useEffect(() => {
    if (!isPointed || size.width === 0) return;
    const days = Array.from({ length: DAYS }, (_, i) =>
      stateOn(rowsRef.current, firstDay + i * DAY_SECONDS, today),
    );
    const lights = [...new Set(days)];
    let timer = 0;
    const next = () => {
      const light = lights.pop();
      if (!light) return;
      prints.get(light);
      timer = window.setTimeout(next, 60);
    };
    timer = window.setTimeout(next, 60);
    return () => window.clearTimeout(timer);
  }, [firstDay, isPointed, prints, size, today]);

  useLayoutEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || size.width === 0) return;
    const previous = paintedRef.current;
    const isTimeTravel = isPast || wasPastRef.current;
    wasPastRef.current = isPast;
    paintedRef.current = state;
    const isFirst = !unfurledRef.current;

    const settle = () => {
      unfurledRef.current = true;
      placeDot(dotRef.current, null, 0);
      paint(canvas, state);
      setLit(state);
    };
    if (
      prefersStill() ||
      document.hidden ||
      (isFirst ? isPast || opensStill : previous === state || isTimeTravel)
    ) {
      settle();
      return;
    }

    let frame = 0;
    let drawn = 0;
    // Trouble travels inward to the dot; recovery spreads out from it.
    const spread = (t: number, isOutward: boolean, now: number) => {
      if (drawn === 0 && isOutward) {
        setLit(state);
        flare(dotRef.current, flareRef.current);
      }
      const reached = Math.max(1, Math.round(STEPS * t * t * (3 - 2 * t)));
      if (reached > drawn) {
        engrave(
          canvas,
          size,
          lines,
          state,
          isOutward ? STEPS - reached : drawn,
          isOutward ? STEPS - drawn : reached,
          false,
        );
        drawn = reached;
      }
      overlayState.current.wave =
        t < 1 ? { step: isOutward ? STEPS - reached : reached, state } : null;
      if (overlayRef.current) {
        drawOverlay(overlayRef.current, size, overlayState.current, now);
      }
      if (t < 1) return;
      settle();
      if (!isOutward) flare(dotRef.current, flareRef.current);
    };

    const { scale } = layoutFor(size.width, size.height);
    // New data may restart this effect mid-opening, which then continues where it was.
    if (isFirst) openedAtRef.current ??= performance.now();
    const startedAt = (isFirst && openedAtRef.current) || performance.now();
    let front = 0;
    // The dot leads the line that draws the koru, lands in its center, and lights it.
    const open = (elapsed: number, now: number) => {
      const t = Math.min(1, elapsed / UNFURL_MS);
      const travelled = (1 - (1 - t) ** 1.5) * (STEPS + LANDING_STEPS);
      const next = Math.min(STEPS, Math.max(1, Math.round(travelled)));
      if (next > front) {
        engrave(canvas, size, lines, 'idle', front, next, front === 0);
        front = next;
      }
      placeDot(dotRef.current, t < 1 ? travelled : null, scale);
      if (t < 1) return true;
      if (state === 'idle') {
        settle();
        return false;
      }
      const lighting = Math.min(1, (elapsed - UNFURL_MS) / IGNITE_MS);
      spread(lighting, true, now);
      return lighting < 1;
    };
    const step = (now: number) => {
      const elapsed = Math.max(0, now - startedAt);
      let isRunning: boolean;
      if (isFirst) {
        isRunning = open(elapsed, now);
      } else {
        const t = Math.min(1, elapsed / WAVE_MS);
        spread(t, GRAVITY[state] < GRAVITY[previous], now);
        isRunning = t < 1;
      }
      if (isRunning) frame = requestAnimationFrame(step);
    };
    step(performance.now());
    return () => {
      cancelAnimationFrame(frame);
      overlayState.current.wave = null;
    };
  }, [lines, opensStill, paint, state, size, isPast]);

  useEffect(() => {
    overlayState.current.focusDay = hoverDay;
    overlayState.current.pastDay = pastDay;
    overlayState.current.lines = lines;
    if (overlayRef.current && size.width > 0) {
      drawOverlay(
        overlayRef.current,
        size,
        overlayState.current,
        performance.now(),
      );
    }
  }, [hoverDay, lines, pastDay, size]);

  // Pointing at a monitor elsewhere on the page lifts its own lines out of the mark.
  const highlighted = useMemo(() => {
    if (!highlight) return null;
    const found = new Set<number>();
    for (let line = 0; line < LINES; line += 1) {
      const members = rows.slice(...membersOf(line, rows.length));
      if (members.some((row) => highlight.has(row.key))) found.add(line);
    }
    return [...found].join(',');
  }, [highlight, rows]);

  useEffect(() => {
    if (!highlighted || !focusRef.current || size.width === 0) return;
    engrave(
      focusRef.current,
      size,
      lines,
      state,
      0,
      STEPS,
      true,
      new Set(highlighted.split(',').map(Number)),
    );
  }, [highlighted, lines, state, size]);

  // Each completed check sends one light along its line into the status dot.
  useEffect(() => {
    const previous = checkedRef.current;
    checkedRef.current = new Map(rows.map((row) => [row.key, row.checkedAt]));
    if (previous.size === 0 || document.hidden || prefersStill()) return;
    const now = performance.now();
    const fresh = rows.flatMap((row, index) =>
      previous.has(row.key) && previous.get(row.key) !== row.checkedAt
        ? [
            {
              line: Math.min(
                LINES - 1,
                Math.floor(((index + 0.5) / rows.length) * LINES),
              ),
              startedAt: now,
            },
          ]
        : [],
    );
    if (fresh.length === 0) return;
    overlayState.current.runs = [...overlayState.current.runs, ...fresh].slice(
      -24,
    );
    cancelAnimationFrame(frameRef.current);
    const tick = (time: number) => {
      const overlay = overlayState.current;
      overlay.runs = overlay.runs.filter(
        (run) => time - run.startedAt < RUN_MS,
      );
      if (overlayRef.current)
        drawOverlay(overlayRef.current, size, overlay, time);
      if (overlay.runs.length > 0) {
        frameRef.current = requestAnimationFrame(tick);
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [rows, size]);

  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);

  const select = (day: number) =>
    onSelectDay?.(day >= DAYS - 1 ? null : firstDay + day * DAY_SECONDS);

  const locate = (event: React.PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const hit = hitTest(box.width, box.height, x, y, dragRef.current);
    return hit && { ...hit, x, y };
  };

  const dayLabel = (day: number) =>
    formatUtcDateShort(firstDay + day * DAY_SECONDS);
  const [from, to] = membersOf(hover?.line ?? 0, rows.length);
  const pointed = hover ? rows.slice(from, to) : [];
  const { scale, left, top } = layoutFor(size.width, size.height);
  const dot = KORU_BRAND.dotCenter;

  const layers = (
    <>
      {/* The dot is the only lamp in the room, so it also lights what is behind the koru. */}
      {size.width > 0 ? (
        <span
          className="koru-light"
          style={
            {
              '--x': `${left + dot.cx * scale}px`,
              '--y': `${top + dot.cy * scale}px`,
              '--reach': `${scale * 40}px`,
            } as React.CSSProperties
          }
        />
      ) : null}
      {size.width > 0 ? (
        <span
          ref={dotRef}
          className="koru-dot"
          style={{
            left: left + dot.cx * scale,
            top: top + dot.cy * scale,
            width: dot.r * 2 * scale,
            height: dot.r * 2 * scale,
          }}
        >
          <span ref={flareRef} className="koru-flare" />
        </span>
      ) : null}
      <canvas ref={baseRef} className="koru-base" />
      <canvas ref={focusRef} className="koru-focus" />
      <canvas ref={overlayRef} />
    </>
  );

  if (!onSelectDay) {
    return (
      <div
        ref={rootRef}
        className="koru-stage"
        data-state={lit}
        aria-hidden="true"
      >
        {layers}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="koru-stage"
      data-state={lit}
      data-highlight={highlighted ? '' : undefined}
      role="slider"
      tabIndex={0}
      aria-label="Day shown, last 90 days"
      aria-valuemin={1}
      aria-valuemax={DAYS}
      aria-valuenow={(pastDay ?? DAYS - 1) + 1}
      aria-valuetext={pastDay === null ? 'Now' : dayLabel(pastDay)}
      style={{ cursor: hover ? 'pointer' : undefined }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && isPast) {
          event.stopPropagation();
          onSelectDay(null);
          return;
        }
        const move = {
          ArrowLeft: -1,
          ArrowDown: -1,
          ArrowRight: 1,
          ArrowUp: 1,
        }[event.key];
        if (move === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        select(Math.max(0, (pastDay ?? DAYS - 1) + move));
      }}
      onPointerDown={(event) => {
        const hit = locate(event);
        if (!hit || event.button !== 0) return;
        dragRef.current = hit.day;
        event.currentTarget.setPointerCapture(event.pointerId);
        select(hit.day);
      }}
      onPointerMove={(event) => {
        const hit = locate(event);
        setHover(hit);
        if (dragRef.current !== null && hit && hit.day !== dragRef.current) {
          dragRef.current = hit.day;
          select(hit.day);
        }
      }}
      onPointerUp={() => {
        dragRef.current = null;
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setHover(null);
      }}
      onPointerLeave={() => setHover(null)}
    >
      {layers}
      {hover && pointed[0] ? (
        <div className="koru-tip" style={{ left: hover.x, top: hover.y }}>
          <b>
            {pointed[0].name}
            {pointed.length > 1 ? ` and ${pointed.length - 1} more` : ''}
          </b>
          <span>
            {dayLabel(hover.day)},{' '}
            {CELL_LABEL[lines[hover.line]?.[hover.day] ?? 'UNOBSERVED']}
          </span>
        </div>
      ) : null}
    </div>
  );
}
