// Draws the hero's rotating dotted globe and simulates probes travelling from one Koru node to monitored endpoints.
import { useEffect, useRef } from 'react';
import { isLand } from './land-mask.ts';

export type ProbeStatus = 'UP' | 'DEGRADED' | 'DOWN';
export type ProbeProtocol = 'HTTP' | 'TCP' | 'DNS' | 'SSL';

export type ProbeEvent = {
  readonly id: number;
  readonly at: number;
  readonly monitor: string;
  readonly protocol: ProbeProtocol;
  readonly location: string;
  readonly status: ProbeStatus;
  readonly detail: string;
  readonly latencyMs: number | null;
};

type ProbeEndpoint = {
  readonly monitor: string;
  readonly protocol: ProbeProtocol;
  readonly location: string;
  readonly lat: number;
  readonly lon: number;
};

// Koru is a single process, so every simulated probe leaves from one node.
export const PROBE_ORIGIN = {
  code: 'FRA',
  lat: 50.11,
  lon: 8.68,
} as const;

export const PROBE_ENDPOINTS: readonly ProbeEndpoint[] = [
  {
    monitor: 'api-gateway',
    protocol: 'HTTP',
    location: 'Ashburn',
    lat: 39.04,
    lon: -77.49,
  },
  {
    monitor: 'checkout-api',
    protocol: 'HTTP',
    location: 'London',
    lat: 51.51,
    lon: -0.13,
  },
  {
    monitor: 'auth-service',
    protocol: 'HTTP',
    location: 'Stockholm',
    lat: 59.33,
    lon: 18.07,
  },
  {
    monitor: 'postgres-replica',
    protocol: 'TCP',
    location: 'Portland',
    lat: 45.52,
    lon: -122.68,
  },
  {
    monitor: 'edge-certificate',
    protocol: 'SSL',
    location: 'Istanbul',
    lat: 41.01,
    lon: 28.98,
  },
  {
    monitor: 'docs-site',
    protocol: 'HTTP',
    location: 'Toronto',
    lat: 43.65,
    lon: -79.38,
  },
  {
    monitor: 'redis-cache',
    protocol: 'TCP',
    location: 'Mumbai',
    lat: 19.08,
    lon: 72.88,
  },
  {
    monitor: 'search-api',
    protocol: 'HTTP',
    location: 'Tokyo',
    lat: 35.68,
    lon: 139.69,
  },
  {
    monitor: 'cdn-certificate',
    protocol: 'SSL',
    location: 'Seoul',
    lat: 37.57,
    lon: 126.98,
  },
  {
    monitor: 'resolver',
    protocol: 'DNS',
    location: 'Dubai',
    lat: 25.2,
    lon: 55.27,
  },
  {
    monitor: 'media-api',
    protocol: 'HTTP',
    location: 'São Paulo',
    lat: -23.55,
    lon: -46.63,
  },
  {
    monitor: 'queue-broker',
    protocol: 'TCP',
    location: 'Singapore',
    lat: 1.35,
    lon: 103.82,
  },
  {
    monitor: 'webhooks',
    protocol: 'HTTP',
    location: 'Denver',
    lat: 39.74,
    lon: -104.99,
  },
  {
    monitor: 'status-mirror',
    protocol: 'DNS',
    location: 'Sydney',
    lat: -33.87,
    lon: 151.21,
  },
];

const RESULT_DETAILS: Record<ProbeProtocol, Record<ProbeStatus, string>> = {
  HTTP: { UP: '200 OK', DEGRADED: '200 OK · slow', DOWN: 'timeout' },
  TCP: { UP: 'connected', DEGRADED: 'connected · slow', DOWN: 'timeout' },
  DNS: { UP: 'resolved', DEGRADED: 'resolved · slow', DOWN: 'timeout' },
  SSL: { UP: 'chain valid', DEGRADED: 'chain valid · slow', DOWN: 'timeout' },
};

export function describeProbeResult(
  protocol: ProbeProtocol,
  status: ProbeStatus,
): string {
  return RESULT_DETAILS[protocol][status];
}

const DEG = Math.PI / 180;
const TILT = 14 * DEG;
const SIN_TILT = Math.sin(TILT);
const COS_TILT = Math.cos(TILT);
const START_ROTATION = 35 * DEG;
const ROTATION_PER_MS = (3 * DEG) / 1000;
const EARTH_RADIUS_KM = 6371;
const PATH_SEGMENTS = 64;
const TRAIL_LENGTH = 0.32;
const MAX_FLIGHTS = 8;
const DOME_TOP_PX = 40;
const MAX_CANVAS_PIXELS = 6_000_000;
const RIPPLE_MS = 950;
const LABEL_MS = 1900;

const STATUS_RGB: Record<ProbeStatus, string> = {
  UP: '16, 185, 129',
  DEGRADED: '245, 158, 11',
  DOWN: '239, 68, 68',
};
const REQUEST_RGB = '237, 237, 239';
const DOT_FILLS = [
  'rgba(167, 243, 208, 0.16)',
  'rgba(167, 243, 208, 0.3)',
  'rgba(167, 243, 208, 0.48)',
  'rgba(167, 243, 208, 0.7)',
] as const;
const LABEL_FONT = '500 10.5px "JetBrains Mono", ui-monospace, monospace';

type Route = {
  readonly endpoint: ProbeEndpoint;
  readonly angle: number;
  // Lifted great-circle samples in the globe's own frame: (PATH_SEGMENTS + 1) * 3 floats.
  readonly path: Float32Array;
};

type Flight = {
  readonly route: Route;
  readonly startedAt: number;
  readonly legMs: number;
  readonly status: ProbeStatus;
  readonly latencyMs: number | null;
  arrived: boolean;
};

type Ripple = {
  readonly path: Float32Array;
  readonly offset: number;
  readonly startedAt: number;
  readonly rgb: string;
  readonly size: number;
};

type Label = {
  readonly path: Float32Array;
  readonly offset: number;
  readonly startedAt: number;
  readonly text: string;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

function toUnitVector(lat: number, lon: number): [number, number, number] {
  const cosLat = Math.cos(lat * DEG);
  return [
    cosLat * Math.sin(lon * DEG),
    Math.sin(lat * DEG),
    cosLat * Math.cos(lon * DEG),
  ];
}

function buildRoute(endpoint: ProbeEndpoint): Route {
  const [ax, ay, az] = toUnitVector(PROBE_ORIGIN.lat, PROBE_ORIGIN.lon);
  const [bx, by, bz] = toUnitVector(endpoint.lat, endpoint.lon);
  const angle = Math.acos(clamp(ax * bx + ay * by + az * bz, -1, 1));
  const sinAngle = Math.sin(angle) || 1;
  const lift = Math.min(0.13, 0.01 + 0.2 * angle);
  const path = new Float32Array((PATH_SEGMENTS + 1) * 3);
  for (let index = 0; index <= PATH_SEGMENTS; index++) {
    const t = index / PATH_SEGMENTS;
    const wa = Math.sin((1 - t) * angle) / sinAngle;
    const wb = Math.sin(t * angle) / sinAngle;
    const altitude = 1 + lift * Math.sin(Math.PI * t);
    path[index * 3] = (ax * wa + bx * wb) * altitude;
    path[index * 3 + 1] = (ay * wa + by * wb) * altitude;
    path[index * 3 + 2] = (az * wa + bz * wb) * altitude;
  }
  return { endpoint, angle, path };
}

function buildLandPoints(stepDeg: number): Float32Array {
  const south = -56;
  const north = 83;
  const rows = Math.floor((north - south) / stepDeg);
  const out: number[] = [];
  for (let row = 0; row <= rows; row++) {
    const lat = south + row * stepDeg;
    const cosLat = Math.cos(lat * DEG);
    const sinLat = Math.sin(lat * DEG);
    // Fewer dots per ring toward the poles keeps surface density even.
    const count = Math.max(1, Math.round((360 * cosLat) / stepDeg));
    const offset = row % 2 === 0 ? 0 : 180 / count;
    for (let k = 0; k < count; k++) {
      const lon = -180 + offset + (k * 360) / count;
      if (!isLand(lat, lon)) continue;
      out.push(
        cosLat * Math.sin(lon * DEG),
        sinLat,
        cosLat * Math.cos(lon * DEG),
      );
    }
  }
  return new Float32Array(out);
}

// Deterministic PRNG so the star field does not reshuffle on every resize.
function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Runs the globe simulation on a canvas sized to its host and returns a teardown function.
function mountProbeGlobe(
  canvas: HTMLCanvasElement,
  host: HTMLElement,
  ctx: CanvasRenderingContext2D,
  onProbe: (event: ProbeEvent) => void,
): () => void {
  const reducedMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches;
  const backdrop = document.createElement('canvas');
  const routes = PROBE_ENDPOINTS.map(buildRoute);
  const originPath = (routes[0] as Route).path;
  const flights: Flight[] = [];
  const ripples: Ripple[] = [];
  const labels: Label[] = [];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let radius = 0;
  let centerX = 0;
  let centerY = 0;
  let landStep = 0;
  let landPoints: Float32Array = new Float32Array(0);
  let rotation = START_ROTATION;
  let sinRotation = Math.sin(rotation);
  let cosRotation = Math.cos(rotation);
  let clock = 0;
  let lastFrameAt = 0;
  let nextSpawnAt = 350;
  let nextEventId = 1;
  let rafId = 0;
  let running = false;

  // Scratch output of project(); avoids allocating per point in the frame loop.
  let screenX = 0;
  let screenY = 0;
  let visible = false;

  function project(vx: number, vy: number, vz: number): void {
    const x = vx * cosRotation + vz * sinRotation;
    const z = -vx * sinRotation + vz * cosRotation;
    const y = vy * COS_TILT - z * SIN_TILT;
    const depth = vy * SIN_TILT + z * COS_TILT;
    screenX = centerX + x * radius;
    screenY = centerY - y * radius;
    // Lifted points behind the globe still show once they clear the limb.
    visible = depth > 0 || x * x + y * y > 1;
  }

  function projectSample(path: Float32Array, offset: number): void {
    project(
      path[offset] as number,
      path[offset + 1] as number,
      path[offset + 2] as number,
    );
  }

  function projectAlong(path: Float32Array, t: number): void {
    const position = clamp(t, 0, 1) * PATH_SEGMENTS;
    const index = Math.min(PATH_SEGMENTS - 1, Math.floor(position));
    const mix = position - index;
    const a = index * 3;
    const b = a + 3;
    project(
      (path[a] as number) * (1 - mix) + (path[b] as number) * mix,
      (path[a + 1] as number) * (1 - mix) + (path[b + 1] as number) * mix,
      (path[a + 2] as number) * (1 - mix) + (path[b + 2] as number) * mix,
    );
  }

  function paintBackdrop(): void {
    backdrop.width = canvas.width;
    backdrop.height = canvas.height;
    const paint = backdrop.getContext('2d');
    if (!paint) return;
    paint.setTransform(dpr, 0, 0, dpr, 0, 0);
    paint.clearRect(0, 0, width, height);

    const random = createSeededRandom(0x6b6f7275);
    const starCount = Math.round((width * height) / 5200);
    for (let index = 0; index < starCount; index++) {
      const x = random() * width;
      const y = random() * height;
      const size = 0.5 + random() * 1.1;
      paint.fillStyle = `rgba(237, 237, 239, ${(0.08 + random() * 0.5).toFixed(3)})`;
      paint.fillRect(x, y, size, size);
    }

    const halo = paint.createRadialGradient(
      centerX,
      centerY,
      radius * 0.97,
      centerX,
      centerY,
      radius * 1.34,
    );
    halo.addColorStop(0, 'rgba(16, 185, 129, 0.46)');
    halo.addColorStop(0.16, 'rgba(16, 185, 129, 0.2)');
    halo.addColorStop(0.5, 'rgba(16, 185, 129, 0.06)');
    halo.addColorStop(1, 'rgba(16, 185, 129, 0)');
    paint.fillStyle = halo;
    paint.beginPath();
    paint.arc(centerX, centerY, radius * 1.34, 0, Math.PI * 2);
    paint.fill();

    const body = paint.createRadialGradient(
      centerX,
      centerY,
      radius * 0.5,
      centerX,
      centerY,
      radius,
    );
    body.addColorStop(0, '#050607');
    body.addColorStop(0.6, '#06090a');
    body.addColorStop(0.86, '#0a1d17');
    body.addColorStop(0.955, '#0f4737');
    body.addColorStop(1, '#2bc48f');
    paint.fillStyle = body;
    paint.beginPath();
    paint.arc(centerX, centerY, radius, 0, Math.PI * 2);
    paint.fill();

    paint.strokeStyle = 'rgba(209, 250, 229, 0.85)';
    paint.lineWidth = 1.25;
    paint.beginPath();
    paint.arc(centerX, centerY, radius, 0, Math.PI * 2);
    paint.stroke();
  }

  function drawLand(): void {
    const far = new Path2D();
    const mid = new Path2D();
    const near = new Path2D();
    const front = new Path2D();
    const size = radius > 600 ? 1.6 : 1.3;
    const half = size / 2;
    for (let index = 0; index < landPoints.length; index += 3) {
      const vx = landPoints[index] as number;
      const vy = landPoints[index + 1] as number;
      const vz = landPoints[index + 2] as number;
      const z = -vx * sinRotation + vz * cosRotation;
      const depth = vy * SIN_TILT + z * COS_TILT;
      if (depth <= 0.03) continue;
      const y = centerY - (vy * COS_TILT - z * SIN_TILT) * radius;
      if (y > height + 2) continue;
      const x = centerX + (vx * cosRotation + vz * sinRotation) * radius;
      if (x < -2 || x > width + 2) continue;
      const bucket =
        depth > 0.75 ? front : depth > 0.5 ? near : depth > 0.25 ? mid : far;
      bucket.rect(x - half, y - half, size, size);
    }
    ctx.fillStyle = DOT_FILLS[0];
    ctx.fill(far);
    ctx.fillStyle = DOT_FILLS[1];
    ctx.fill(mid);
    ctx.fillStyle = DOT_FILLS[2];
    ctx.fill(near);
    ctx.fillStyle = DOT_FILLS[3];
    ctx.fill(front);
  }

  function strokeRoute(path: Float32Array, style: string): void {
    ctx.strokeStyle = style;
    ctx.lineWidth = 1;
    ctx.beginPath();
    let penDown = false;
    for (let index = 0; index <= PATH_SEGMENTS; index++) {
      projectSample(path, index * 3);
      if (!visible) {
        penDown = false;
      } else if (penDown) {
        ctx.lineTo(screenX, screenY);
      } else {
        ctx.moveTo(screenX, screenY);
        penDown = true;
      }
    }
    ctx.stroke();
  }

  function strokeTrail(path: Float32Array, head: number, rgb: string): void {
    const first = Math.max(
      0,
      Math.floor((head - TRAIL_LENGTH) * PATH_SEGMENTS),
    );
    const last = Math.min(
      PATH_SEGMENTS - 1,
      Math.ceil((head + TRAIL_LENGTH) * PATH_SEGMENTS),
    );
    ctx.lineWidth = 1.5;
    for (let index = first; index <= last; index++) {
      const middle = (index + 0.5) / PATH_SEGMENTS;
      const alpha = 1 - Math.abs(middle - head) / TRAIL_LENGTH;
      if (alpha <= 0.02) continue;
      projectSample(path, index * 3);
      if (!visible) continue;
      const fromX = screenX;
      const fromY = screenY;
      projectSample(path, index * 3 + 3);
      if (!visible) continue;
      ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.9).toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(fromX, fromY);
      ctx.lineTo(screenX, screenY);
      ctx.stroke();
    }
  }

  function drawHead(path: Float32Array, head: number, rgb: string): void {
    projectAlong(path, head);
    if (!visible) return;
    ctx.fillStyle = `rgba(${rgb}, 0.22)`;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = `rgba(${rgb}, 1)`;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawFlights(): void {
    for (const flight of flights) {
      const { path } = flight.route;
      const elapsed = clock - flight.startedAt;
      const outbound = elapsed < flight.legMs;
      const rgb = outbound ? REQUEST_RGB : STATUS_RGB[flight.status];
      const leg = clamp(
        (outbound ? elapsed : elapsed - flight.legMs) / flight.legMs,
        0,
        1,
      );
      const head = outbound ? easeInOut(leg) : 1 - easeInOut(leg);
      strokeRoute(path, `rgba(${rgb}, 0.1)`);
      strokeTrail(path, head, rgb);
      drawHead(path, head, rgb);
    }
  }

  function drawMarkers(): void {
    const lastOffset = PATH_SEGMENTS * 3;
    for (const route of routes) {
      projectSample(route.path, lastOffset);
      if (!visible) continue;
      ctx.fillStyle = 'rgba(237, 237, 239, 0.16)';
      ctx.beginPath();
      ctx.arc(screenX, screenY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(237, 237, 239, 0.9)';
      ctx.beginPath();
      ctx.arc(screenX, screenY, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    projectSample(originPath, 0);
    if (!visible) return;
    const pulse = reducedMotion ? 0.4 : (clock % 2400) / 2400;
    ctx.strokeStyle = `rgba(${STATUS_RGB.UP}, ${(0.5 * (1 - pulse)).toFixed(3)})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 6 + pulse * 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(${STATUS_RGB.UP}, 0.55)`;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(${STATUS_RGB.UP}, 1)`;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = LABEL_FONT;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(237, 237, 239, 0.82)';
    ctx.fillText(`koru · ${PROBE_ORIGIN.code}`, screenX + 12, screenY);
  }

  function drawRipples(): void {
    ctx.lineWidth = 1.25;
    for (const ripple of ripples) {
      const progress = (clock - ripple.startedAt) / RIPPLE_MS;
      projectSample(ripple.path, ripple.offset);
      if (!visible || progress >= 1) continue;
      const eased = 1 - (1 - progress) ** 3;
      ctx.strokeStyle = `rgba(${ripple.rgb}, ${(0.85 * (1 - progress)).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(screenX, screenY, 3 + eased * ripple.size, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  function drawLabels(): void {
    ctx.font = LABEL_FONT;
    ctx.textBaseline = 'middle';
    for (const label of labels) {
      const age = clock - label.startedAt;
      projectSample(label.path, label.offset);
      if (!visible || age >= LABEL_MS) continue;
      const alpha =
        Math.min(1, age / 160) * Math.min(1, (LABEL_MS - age) / 500);
      ctx.fillStyle = `rgba(237, 237, 239, ${(alpha * 0.86).toFixed(3)})`;
      ctx.fillText(label.text, screenX + 10, screenY - 10);
    }
  }

  function draw(): void {
    if (width === 0 || height === 0) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(backdrop, 0, 0, width, height);
    drawLand();
    if (reducedMotion) {
      // Without motion the routes themselves carry the idea.
      for (const route of routes) {
        // Skip endpoints on the far side; their routes would loop past the limb.
        projectSample(route.path, PATH_SEGMENTS * 3);
        if (!visible) continue;
        strokeRoute(route.path, `rgba(${STATUS_RGB.UP}, 0.3)`);
      }
    }
    drawFlights();
    drawMarkers();
    drawRipples();
    drawLabels();
  }

  function spawnFlight(): void {
    const lastOffset = PATH_SEGMENTS * 3;
    const idle = routes.filter(
      (route) => !flights.some((flight) => flight.route === route),
    );
    const inView = idle.filter((route) => {
      projectSample(route.path, lastOffset);
      return (
        visible &&
        screenX > 0 &&
        screenX < width &&
        screenY > 0 &&
        screenY < height * 0.72
      );
    });
    // Favour endpoints the visitor can currently see; the rest still report to the feed.
    const pool = inView.length > 0 && Math.random() < 0.85 ? inView : idle;
    const route = pool[Math.floor(Math.random() * pool.length)];
    if (!route) return;

    const roll = Math.random();
    const status: ProbeStatus =
      roll < 0.015 ? 'DOWN' : roll < 0.08 ? 'DEGRADED' : 'UP';
    const roundTrip =
      4 + route.angle * EARTH_RADIUS_KM * 0.021 + Math.random() * 9;
    const latencyMs =
      status === 'DOWN'
        ? null
        : Math.round(
            status === 'DEGRADED'
              ? roundTrip * 2.4 + 180 + Math.random() * 220
              : roundTrip,
          );
    flights.push({
      route,
      startedAt: clock,
      legMs: 620 + route.angle * 300,
      status,
      latencyMs,
      arrived: false,
    });
  }

  function emit(flight: Flight): void {
    const { endpoint } = flight.route;
    onProbe({
      id: nextEventId++,
      at: Date.now(),
      monitor: endpoint.monitor,
      protocol: endpoint.protocol,
      location: endpoint.location,
      status: flight.status,
      detail: describeProbeResult(endpoint.protocol, flight.status),
      latencyMs: flight.latencyMs,
    });
  }

  function advance(elapsedMs: number): void {
    clock += elapsedMs;
    rotation += ROTATION_PER_MS * elapsedMs;
    sinRotation = Math.sin(rotation);
    cosRotation = Math.cos(rotation);

    if (clock >= nextSpawnAt) {
      if (flights.length < MAX_FLIGHTS) spawnFlight();
      nextSpawnAt = clock + 460 + Math.random() * 640;
    }

    const lastOffset = PATH_SEGMENTS * 3;
    for (let index = flights.length - 1; index >= 0; index--) {
      const flight = flights[index] as Flight;
      const elapsed = clock - flight.startedAt;
      if (!flight.arrived && elapsed >= flight.legMs) {
        flight.arrived = true;
        ripples.push({
          path: flight.route.path,
          offset: lastOffset,
          startedAt: clock,
          rgb: STATUS_RGB[flight.status],
          size: 18,
        });
        labels.push({
          path: flight.route.path,
          offset: lastOffset,
          startedAt: clock,
          text:
            flight.latencyMs === null
              ? `${flight.route.endpoint.location} timeout`
              : `${flight.route.endpoint.location} ${flight.latencyMs}ms`,
        });
      }
      // A timed-out probe has no response leg to wait for.
      const finished =
        flight.status === 'DOWN' ? flight.arrived : elapsed >= flight.legMs * 2;
      if (!finished) continue;
      if (flight.status !== 'DOWN') {
        ripples.push({
          path: originPath,
          offset: 0,
          startedAt: clock,
          rgb: STATUS_RGB[flight.status],
          size: 10,
        });
      }
      flights.splice(index, 1);
      emit(flight);
    }

    while (ripples[0] && clock - ripples[0].startedAt >= RIPPLE_MS) {
      ripples.shift();
    }
    while (labels[0] && clock - labels[0].startedAt >= LABEL_MS) {
      labels.shift();
    }
  }

  function frame(now: number): void {
    // Clamp so a backgrounded tab resumes smoothly instead of replaying the gap.
    advance(Math.min(now - lastFrameAt, 50));
    lastFrameAt = now;
    draw();
    rafId = requestAnimationFrame(frame);
  }

  function start(): void {
    if (running || reducedMotion) return;
    running = true;
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(frame);
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(rafId);
  }

  function resize(): void {
    width = host.clientWidth;
    height = host.clientHeight;
    if (width === 0 || height === 0) return;
    dpr = clamp(
      Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(MAX_CANVAS_PIXELS / (width * height)),
      ),
      1,
      2,
    );
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    radius = clamp(width * 0.52, 400, 880);
    centerX = width / 2;
    centerY = DOME_TOP_PX + radius;

    // Aim for roughly 9 px between dots whatever the globe size.
    const step = Math.round(clamp(9 / (radius * DEG), 0.7, 1.5) * 20) / 20;
    if (step !== landStep) {
      landStep = step;
      landPoints = buildLandPoints(step);
    }
    paintBackdrop();
    if (!running) draw();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  const visibilityObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) start();
    else stop();
  });
  visibilityObserver.observe(host);
  resize();

  return () => {
    stop();
    resizeObserver.disconnect();
    visibilityObserver.disconnect();
  };
}

export function ProbeGlobe(props: {
  readonly onProbe: (event: ProbeEvent) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const onProbeRef = useRef(props.onProbe);

  useEffect(() => {
    onProbeRef.current = props.onProbe;
  }, [props.onProbe]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !host || !ctx) return;
    return mountProbeGlobe(canvas, host, ctx, (event) =>
      onProbeRef.current(event),
    );
  }, []);

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <canvas ref={canvasRef} className="h-full w-full" />
    </div>
  );
}
