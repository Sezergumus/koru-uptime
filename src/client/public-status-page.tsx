// Renders the opt-in sanitized public /status page with zero target URLs, IPs, or raw error payloads.
import { Code2, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import {
  formatDurationSeconds,
  formatUptimePct,
  formatUtcDateShort,
  formatUtcTimestamp,
  toPublicStatusSnapshot,
} from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusBadge, StatusDot } from './status-dot.tsx';

export function PublicStatusPage() {
  const { monitors, incidents, nowEpoch } = useMonitorStore();
  const [showRawPayload, setShowRawPayload] = useState(false);

  const snapshot = useMemo(
    () => toPublicStatusSnapshot(monitors, incidents, nowEpoch),
    [incidents, monitors, nowEpoch],
  );

  const groupedMonitors = useMemo(() => {
    const map = new Map<string, typeof snapshot.monitors>();
    for (const m of snapshot.monitors) {
      const existing = map.get(m.group) ?? [];
      map.set(m.group, [...existing, m]);
    }
    return Array.from(map.entries());
  }, [snapshot.monitors]);

  const rawJson = useMemo(() => JSON.stringify(snapshot, null, 2), [snapshot]);

  const bannerDotState =
    snapshot.overallState === 'OUTAGE'
      ? 'DOWN'
      : snapshot.overallState === 'DEGRADED'
        ? 'DEGRADED'
        : snapshot.overallState === 'MAINTENANCE'
          ? 'MAINTENANCE'
          : 'UP';

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Sanitization Verification Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-white/[0.06] bg-[#0F1012] px-3.5 py-2 text-[11.5px]">
          <div className="flex items-center gap-2 text-[#8A8F98]">
            <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            <span>
              Public{' '}
              <code className="font-mono-tabular text-[#EDEDEF]">/status</code>{' '}
              preview ·{' '}
              <strong className="font-medium text-[#EDEDEF]">
                {snapshot.monitors.length}
              </strong>{' '}
              of {monitors.length} monitors published. Target URLs, IPs, ports,
              headers, and error bodies are stripped.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowRawPayload(!showRawPayload)}
            className="inline-flex h-6 items-center gap-1.5 rounded-[4px] border border-white/[0.08] bg-[#08090A] px-2 font-mono-tabular text-[11px] text-[#EDEDEF] hover:border-white/20"
          >
            <Code2 className="h-3 w-3 text-[#8A8F98]" />
            <span>
              {showRawPayload ? 'Hide JSON' : 'Inspect sanitized JSON'}
            </span>
          </button>
        </div>

        {showRawPayload ? (
          <div className="rounded-[6px] border border-white/[0.08] bg-[#0F1012] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-[#8A8F98]">
              <span>
                Sanitized public payload (verified free of URLs, private IPs,
                and secrets)
              </span>
              <CopyButton value={rawJson} label="Copy JSON" />
            </div>
            <pre className="max-h-64 overflow-auto rounded-[4px] border border-white/[0.06] bg-[#08090A] p-3 font-mono-tabular text-[11px] text-[#8A8F98]">
              {rawJson}
            </pre>
          </div>
        ) : null}

        {/* Overall Headline Banner */}
        <div className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-[#0F1012] p-5">
          <div className="flex items-center gap-3">
            <StatusDot
              state={bannerDotState}
              pulse={bannerDotState === 'DOWN'}
              size="md"
            />
            <div>
              <h1 className="text-[16px] font-semibold tracking-tight text-[#EDEDEF]">
                {snapshot.headline}
              </h1>
              <p className="mt-0.5 font-mono-tabular text-[11.5px] text-[#8A8F98]">
                Generated {formatUtcTimestamp(snapshot.generatedAt)} ·
                Time-weighted UTC availability
              </p>
            </div>
          </div>
          <StatusBadge state={bannerDotState} />
        </div>

        {/* Grouped Published Monitors */}
        <div className="space-y-4">
          {groupedMonitors.map(([groupName, groupList]) => (
            <section
              key={groupName}
              className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#08090A]/40 px-4 py-2.5">
                <h2 className="text-[12.5px] font-medium text-[#EDEDEF]">
                  {groupName}
                </h2>
                <span className="font-mono-tabular text-[11px] text-[#62666D]">
                  {groupList.length} services
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {groupList.map((m) => (
                  <div key={m.key} className="p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <StatusDot state={m.state} pulse={m.state === 'DOWN'} />
                        <span className="text-[13px] font-medium text-[#EDEDEF]">
                          {m.name}
                        </span>
                        <span className="rounded-[4px] border border-white/[0.06] bg-[#08090A] px-1.5 py-0.2 font-mono-tabular text-[10px] text-[#8A8F98]">
                          {m.protocol}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono-tabular text-[12px]">
                        <span className="text-[#8A8F98]">
                          {formatUptimePct(m.ninetyDayUptimePct)}
                        </span>
                        <span
                          className={
                            m.state === 'DOWN'
                              ? 'text-[#EF4444]'
                              : m.state === 'DEGRADED'
                                ? 'text-[#F59E0B]'
                                : m.state === 'MAINTENANCE'
                                  ? 'text-[#6366F1]'
                                  : 'text-[#10B981]'
                          }
                        >
                          {m.state}
                        </span>
                      </div>
                    </div>

                    {/* 90-day sanitized bar */}
                    <div className="flex h-5 w-full items-center gap-[1.5px]">
                      {m.dailyStates.map((day) => {
                        const color =
                          day.state === 'DOWN'
                            ? 'bg-[#EF4444]'
                            : day.state === 'DEGRADED'
                              ? 'bg-[#F59E0B]'
                              : day.state === 'MAINTENANCE'
                                ? 'bg-[#6366F1]'
                                : day.state === 'UP'
                                  ? 'bg-[#10B981]'
                                  : 'bg-white/[0.08]';
                        return (
                          <span
                            key={day.bucketStart}
                            title={`${formatUtcDateShort(day.bucketStart)} · ${day.state} (${formatUptimePct(day.uptimePct)})`}
                            className={`h-4 flex-1 rounded-[1px] opacity-85 hover:opacity-100 ${color}`}
                          />
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Sanitized Public Incident History */}
        <section className="space-y-2.5">
          <h2 className="text-[13px] font-medium text-[#EDEDEF]">
            Recent Public Incident History
          </h2>
          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            {snapshot.incidents.map((inc) => {
              const isOpen = inc.resolvedAt === null;
              const duration = (inc.resolvedAt ?? nowEpoch) - inc.confirmedAt;
              return (
                <div
                  key={inc.id}
                  className="flex items-center justify-between px-4 py-3 text-[12px]"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <StatusDot
                        state={isOpen ? 'DOWN' : 'UP'}
                        pulse={isOpen}
                      />
                      <span className="font-medium text-[#EDEDEF]">
                        {inc.monitorName}
                      </span>
                      <span className="font-mono-tabular text-[11px] text-[#62666D]">
                        {formatUtcTimestamp(inc.confirmedAt)}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#8A8F98]">
                      {inc.publicNote}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-[11.5px] text-[#8A8F98]">
                    {formatDurationSeconds(duration)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
