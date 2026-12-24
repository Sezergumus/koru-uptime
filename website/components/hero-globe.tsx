// Renders the landing hero: headline over the probe globe with a live stream of simulated probe results.
import { ArrowRight } from 'lucide-react';
import {
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { KoruMark } from './koru-mark.tsx';
import {
  describeProbeResult,
  PROBE_ENDPOINTS,
  PROBE_ORIGIN,
  type ProbeEvent,
  ProbeGlobe,
  type ProbeStatus,
} from './probe-globe.tsx';

const VISIBLE_ROWS = 7;
const ROW_HEIGHT_PX = 40;
const HISTORY_LIMIT = 40;

const STATUS_DOT: Record<ProbeStatus, string> = {
  UP: 'bg-[#10B981]',
  DEGRADED: 'bg-[#F59E0B]',
  DOWN: 'bg-[#EF4444]',
};

const ROW_GRID =
  'grid grid-cols-[minmax(0,1fr)_104px_60px] items-center gap-3 px-4 sm:grid-cols-[84px_minmax(0,1.25fr)_56px_minmax(0,0.9fr)_minmax(0,1fr)_72px] sm:gap-4 sm:px-5';

// Seed latencies so the panel is populated before the first simulated probe returns.
const SEED_LATENCIES_MS = [96, 14, 21, 163, 38, 104, 127] as const;

function buildSeedFeed(now: number): ProbeEvent[] {
  return SEED_LATENCIES_MS.flatMap((latencyMs, index) => {
    const endpoint = PROBE_ENDPOINTS[index];
    if (!endpoint) return [];
    return [
      {
        id: -index,
        at: now - (index + 1) * 900,
        monitor: endpoint.monitor,
        protocol: endpoint.protocol,
        location: endpoint.location,
        status: 'UP' as const,
        detail: describeProbeResult(endpoint.protocol, 'UP'),
        latencyMs,
      },
    ];
  });
}

function formatUtcTime(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(11, 19);
}

// Nearest-rank p95 over successful probes, matching how Koru reports percentiles.
function nearestRankP95(events: readonly ProbeEvent[]): number | null {
  const latencies = events
    .flatMap((event) =>
      event.status === 'DOWN' || event.latencyMs === null
        ? []
        : [event.latencyMs],
    )
    .sort((a, b) => a - b);
  if (latencies.length === 0) return null;
  return latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null;
}

function FeedStat(props: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-[11.5px] text-[#7A8089]">{props.label}</span>
      <span className="font-mono-tabular text-[12.5px] text-[#EDEDEF]">
        {props.value}
      </span>
    </div>
  );
}

function ProbeFeedPanel(props: {
  readonly feed: readonly ProbeEvent[];
  readonly checkCount: number;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const newestId = props.feed[0]?.id;
  const previousNewestId = useRef(newestId);

  // Slide the whole list down by one row so a new result enters without a jump.
  useLayoutEffect(() => {
    if (previousNewestId.current === newestId) return;
    previousNewestId.current = newestId;
    listRef.current?.animate(
      [
        { transform: `translateY(-${ROW_HEIGHT_PX}px)` },
        { transform: 'translateY(0)' },
      ],
      { duration: 320, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
    );
  }, [newestId]);

  const p95 = nearestRankP95(props.feed);

  return (
    <div
      role="img"
      aria-label="Simulated stream of probe results from one Koru node to endpoints around the world"
      className="probe-panel relative z-10 mx-auto mt-14 max-w-4xl overflow-hidden rounded-2xl sm:mt-16"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/[0.07] px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <KoruMark size={18} />
          <span className="text-[13.5px] font-medium tracking-[-0.01em] text-[#EDEDEF]">
            Live probe stream
          </span>
          <span className="font-mono-tabular rounded-full border border-white/[0.1] px-2 py-0.5 text-[10.5px] text-[#8A8F98]">
            simulated
          </span>
        </div>
        <div className="flex items-center gap-5">
          <FeedStat
            label="checks"
            value={props.checkCount.toLocaleString('en-US')}
          />
          <FeedStat label="p95" value={p95 === null ? 'n/a' : `${p95} ms`} />
          <div className="hidden sm:block">
            <FeedStat label="node" value={PROBE_ORIGIN.code} />
          </div>
        </div>
      </div>

      <div
        className={`${ROW_GRID} font-mono-tabular h-9 border-b border-white/[0.05] text-[10.5px] tracking-[0.08em] text-[#7A8089] uppercase`}
      >
        <span className="hidden sm:block">Time utc</span>
        <span>Monitor</span>
        <span className="hidden sm:block">Type</span>
        <span className="hidden sm:block">Endpoint</span>
        <span>Result</span>
        <span className="text-right">Latency</span>
      </div>

      <div
        className="probe-feed-mask overflow-hidden"
        style={{ height: VISIBLE_ROWS * ROW_HEIGHT_PX }}
      >
        <div ref={listRef}>
          {props.feed.slice(0, VISIBLE_ROWS + 1).map((event) => (
            <div
              key={event.id}
              className={`${ROW_GRID} border-b border-white/[0.04] text-[12.5px]`}
              style={{ height: ROW_HEIGHT_PX }}
            >
              <span className="font-mono-tabular hidden text-[#7A8089] sm:block">
                {formatUtcTime(event.at)}
              </span>
              <span className="font-mono-tabular truncate text-[#EDEDEF]">
                {event.monitor}
              </span>
              <span className="font-mono-tabular hidden text-[11px] text-[#8A8F98] sm:block">
                {event.protocol}
              </span>
              <span className="hidden truncate text-[#8A8F98] sm:block">
                {event.location}
              </span>
              <span className="flex min-w-0 items-center gap-2 text-[#A1A6B0]">
                <span
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT[event.status]}`}
                />
                <span className="font-mono-tabular truncate text-[11.5px]">
                  {event.detail}
                </span>
              </span>
              <span className="font-mono-tabular text-right text-[#EDEDEF]">
                {event.latencyMs === null ? '--' : `${event.latencyMs} ms`}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function HeroGlobe(props: { readonly children?: ReactNode }) {
  const [feed, setFeed] = useState<readonly ProbeEvent[]>(() =>
    buildSeedFeed(Date.now()),
  );
  const [checkCount, setCheckCount] = useState(0);

  const handleProbe = useCallback((event: ProbeEvent) => {
    setFeed((previous) => [event, ...previous].slice(0, HISTORY_LIMIT));
    setCheckCount((count) => count + 1);
  }, []);

  return (
    <section
      id="overview"
      className="hero-globe relative isolate overflow-hidden border-b border-white/[0.06]"
    >
      <ProbeGlobe onProbe={handleProbe} />
      <div
        aria-hidden="true"
        className="hero-globe-fade pointer-events-none absolute inset-x-0 bottom-0 h-80"
      />

      <div className="relative mx-auto max-w-6xl px-6 pt-24 pb-10 sm:pt-28 lg:pt-32 lg:pb-14">
        <div className="hero-copy relative z-10 mx-auto max-w-3xl text-center">
          <div className="inline-flex items-center gap-2.5 rounded-full border border-white/[0.12] bg-[#0F1012]/80 py-1 pr-3.5 pl-1.5 backdrop-blur-md">
            <span className="font-mono-tabular rounded-full bg-[#EDEDEF] px-2.5 py-0.5 text-[11px] font-semibold text-[#08090A]">
              v0.1.1
            </span>
            <span className="text-[12.5px] text-[#A1A6B0]">
              Single-process Node.js monitoring
            </span>
          </div>

          <h1 className="mt-7 text-[2.9rem] leading-[1.02] font-semibold tracking-[-0.04em] text-[#EDEDEF] sm:text-[4.25rem] lg:text-[4.9rem]">
            Quiet until
            <span className="font-serif-display block font-normal tracking-[-0.02em] italic">
              something breaks.
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-xl text-[15.5px] leading-[1.6] text-[#A1A6B0] sm:text-[16.5px]">
            Self-hosted uptime monitoring for HTTP, TCP, DNS, SSL, and cron
            jobs. One Node.js process. SQLite built in.
          </p>

          <div className="mt-9 flex flex-wrap items-center justify-center gap-3.5">
            <a
              href="#quickstart"
              className="cta-solid inline-flex items-center gap-2 rounded-xl px-6 py-3 text-[14px] font-medium"
            >
              Get Started
              <ArrowRight className="h-4 w-4" />
            </a>
            <a
              href="#product"
              className="cta-glass pressable inline-flex items-center rounded-xl px-6 py-3 text-[14px] font-medium text-[#EDEDEF]"
            >
              Explore the UI
            </a>
          </div>

          <p className="font-mono-tabular mt-7 text-[12px] text-[#8A8F98]">
            92.4 MB RSS · 200 monitors benchmarked · zero external DB
          </p>
        </div>

        <ProbeFeedPanel feed={feed} checkCount={checkCount} />

        {props.children}
      </div>
    </section>
  );
}
