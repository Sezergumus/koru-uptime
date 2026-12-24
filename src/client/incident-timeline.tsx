// Renders a visual horizontal Gantt timeline of incidents highlighting cascading/correlated outages.
import { AlertTriangle, Clock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDurationSeconds, formatRelativeTime } from './formatters.ts';
import type { ClientIncident } from './types.ts';

export function IncidentTimeline(props: {
  readonly incidents: readonly ClientIncident[];
  readonly nowEpoch: number;
  readonly selectedIncidentId: number | null;
  readonly onSelectIncident: (id: number) => void;
}) {
  const { incidents, nowEpoch, selectedIncidentId, onSelectIncident } = props;
  const [hoveredId, setHoveredId] = useState<number | null>(null);

  // Time window: 7 days in seconds
  const windowSeconds = 7 * 86400;
  const windowStart = nowEpoch - windowSeconds;

  const relevantIncidents = useMemo(() => {
    return incidents
      .filter((inc) => {
        const end = inc.resolvedAt ?? nowEpoch;
        return end >= windowStart && inc.confirmedAt <= nowEpoch;
      })
      .slice(0, 10);
  }, [incidents, nowEpoch, windowStart]);

  // Check if any incidents overlap in time (cascade / correlated outages)
  const overlappingPairs = useMemo(() => {
    let count = 0;
    for (let i = 0; i < relevantIncidents.length; i++) {
      const a = relevantIncidents[i];
      if (!a) {
        continue;
      }
      const aEnd = a.resolvedAt ?? nowEpoch;
      for (let j = i + 1; j < relevantIncidents.length; j++) {
        const b = relevantIncidents[j];
        if (!b) {
          continue;
        }
        const bEnd = b.resolvedAt ?? nowEpoch;
        if (Math.max(a.confirmedAt, b.confirmedAt) < Math.min(aEnd, bEnd)) {
          count++;
        }
      }
    }
    return count;
  }, [nowEpoch, relevantIncidents]);

  if (relevantIncidents.length === 0) {
    return null;
  }

  const timeTicks = [
    { label: '7d ago', pct: 0 },
    { label: '5d ago', pct: 28.5 },
    { label: '3d ago', pct: 57.1 },
    { label: '24h ago', pct: 85.7 },
    { label: 'Now', pct: 100 },
  ];

  return (
    <div className="border-b border-white/[0.06] bg-[#0A0B0D] px-6 py-3.5 space-y-2.5 max-sm:px-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 whitespace-nowrap text-[12px] font-semibold text-[#EDEDEF]">
            <Clock className="h-3.5 w-3.5 text-[#8A8F98]" />
            7-Day Incident Cascade Timeline
          </span>
          {overlappingPairs > 0 ? (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-400">
              <AlertTriangle className="h-2.5 w-2.5" />
              <span>{overlappingPairs} Correlated Outages</span>
            </span>
          ) : null}
        </div>

        <span className="min-w-0 truncate text-[11px] text-[#7A8089] max-sm:hidden">
          Click any bar to inspect root cause
        </span>
      </div>

      {/* Timeline Ruler & Track */}
      <div className="relative pt-4 pb-1">
        {/* Vertical Grid Markers */}
        <div className="absolute inset-0 flex justify-between pointer-events-none">
          {timeTicks.map((tick) => (
            <div
              key={tick.label}
              style={{ left: `${tick.pct}%` }}
              className={`absolute top-0 bottom-0 flex flex-col ${
                tick.pct === 0
                  ? 'items-start'
                  : tick.pct === 100
                    ? '-translate-x-full items-end'
                    : '-translate-x-1/2 items-center'
              }`}
            >
              <div className="h-full w-px border-l border-dashed border-white/[0.05]" />
              <span
                className={`text-micro mt-1 whitespace-nowrap text-[10px] font-mono-tabular text-[#7A8089] ${
                  tick.pct > 80 && tick.pct < 100 ? 'max-sm:hidden' : ''
                }`}
              >
                {tick.label}
              </span>
            </div>
          ))}
        </div>

        {/* Incident Bars Stack */}
        <div className="relative space-y-1.5 pt-1 pb-4">
          {relevantIncidents.map((inc) => {
            const start = Math.max(windowStart, inc.confirmedAt);
            const end = Math.min(nowEpoch, inc.resolvedAt ?? nowEpoch);
            const leftPct = Math.max(
              0,
              Math.min(100, ((start - windowStart) / windowSeconds) * 100),
            );
            const durationPct = Math.max(
              1.2,
              Math.min(
                100 - leftPct,
                (Math.max(120, end - start) / windowSeconds) * 100,
              ),
            );

            const isOpen = inc.resolvedAt === null;
            const isSelected = inc.id === selectedIncidentId;
            const isHovered = inc.id === hoveredId;

            return (
              <button
                type="button"
                key={inc.id}
                className="group relative block h-4 w-full cursor-pointer rounded-[3px] text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                onMouseEnter={() => setHoveredId(inc.id)}
                onMouseLeave={() => setHoveredId(null)}
                onFocus={() => setHoveredId(inc.id)}
                onBlur={() => setHoveredId(null)}
                onClick={() => onSelectIncident(inc.id)}
                aria-label={`Inspect incident #${inc.id} on ${inc.monitorName}`}
              >
                <div
                  style={{
                    left: `${leftPct}%`,
                    width: `${durationPct}%`,
                  }}
                  className={`absolute top-0 bottom-0 rounded-[3px] transition-[background-color,opacity] duration-150 ${
                    isOpen
                      ? 'bg-[#EF4444]'
                      : isSelected || isHovered
                        ? 'bg-white/40'
                        : 'bg-white/15 hover:bg-white/25'
                  }`}
                />

                {/* Hover Tooltip Card */}
                {isHovered ? (
                  <div
                    style={{
                      left: `${Math.min(75, Math.max(5, leftPct))}%`,
                    }}
                    className="surface-popover surface-elevated-glass pointer-events-none absolute bottom-5 z-30 -translate-x-1/2 whitespace-nowrap rounded-[5px] border border-white/[0.12] px-2.5 py-1 text-[11px]"
                  >
                    <div className="font-medium text-[#EDEDEF]">
                      #{inc.id} · {inc.monitorName}
                    </div>
                    <div className="text-[10px] text-[#8A8F98]">
                      {isOpen ? (
                        <span className="text-rose-400 font-semibold">
                          Active now (
                          {formatRelativeTime(inc.confirmedAt, nowEpoch)})
                        </span>
                      ) : (
                        <span>
                          Duration: {formatDurationSeconds(end - start)} ·{' '}
                          {inc.errorCode}
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
