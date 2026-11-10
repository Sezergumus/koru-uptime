// Renders the sanitized public /status page with calm monochrome bars and clear typography.
import { useMemo } from 'react';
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

  const bannerDotState =
    snapshot.overallState === 'OUTAGE'
      ? 'DOWN'
      : snapshot.overallState === 'DEGRADED'
        ? 'DEGRADED'
        : snapshot.overallState === 'MAINTENANCE'
          ? 'MAINTENANCE'
          : 'UP';

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="mx-auto max-w-3xl space-y-8">
        {/* Overall Headline Banner */}
        <div className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-[#0F1012] p-5">
          <div className="flex items-center gap-3.5">
            <StatusDot
              state={bannerDotState}
              pulse={bannerDotState === 'DOWN'}
              size="md"
            />
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-[#EDEDEF]">
                {snapshot.headline}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[#8A8F98]">
                Updated {formatUtcTimestamp(snapshot.generatedAt)}
              </p>
            </div>
          </div>
          <StatusBadge state={bannerDotState} />
        </div>

        {/* Grouped Services */}
        <div className="space-y-5">
          {groupedMonitors.map(([groupName, groupList]) => (
            <section
              key={groupName}
              className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3">
                <h2 className="text-[14px] font-medium text-[#EDEDEF]">
                  {groupName}
                </h2>
                <span className="text-[12.5px] text-[#62666D]">
                  90-day availability
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {groupList.map((m) => (
                  <div key={m.key} className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <StatusDot state={m.state} pulse={m.state === 'DOWN'} />
                        <span className="text-[14px] font-medium text-[#EDEDEF]">
                          {m.name}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[13px] text-[#8A8F98]">
                        {formatUptimePct(m.ninetyDayUptimePct)}
                      </span>
                    </div>

                    {/* 90-day bar: neutral gray when UP, colored only when degraded/down */}
                    <div className="flex h-5 w-full items-center gap-[2px]">
                      {m.dailyStates.map((day) => {
                        const color =
                          day.state === 'DOWN'
                            ? 'bg-[#EF4444]'
                            : day.state === 'DEGRADED'
                              ? 'bg-[#F59E0B]'
                              : day.state === 'MAINTENANCE'
                                ? 'bg-[#6366F1]/70'
                                : day.state === 'UP'
                                  ? 'bg-white/[0.16]'
                                  : 'bg-white/[0.05]';
                        return (
                          <span
                            key={day.bucketStart}
                            title={`${formatUtcDateShort(day.bucketStart)} · ${formatUptimePct(day.uptimePct)}`}
                            className={`h-4 flex-1 rounded-[1.5px] ${color}`}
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

        {/* Public Incident History */}
        <section className="space-y-3">
          <h2 className="text-[14px] font-medium text-[#EDEDEF]">
            Past Incidents
          </h2>
          <div className="divide-y divide-white/[0.06] rounded-[6px] border border-white/[0.06] bg-[#0F1012]">
            {snapshot.incidents.map((inc) => {
              const isOpen = inc.resolvedAt === null;
              const duration = (inc.resolvedAt ?? nowEpoch) - inc.confirmedAt;
              return (
                <div
                  key={inc.id}
                  className="flex items-center justify-between px-5 py-3.5 text-[13.5px]"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2.5">
                      <StatusDot
                        state={isOpen ? 'DOWN' : 'UP'}
                        pulse={isOpen}
                      />
                      <span className="font-medium text-[#EDEDEF]">
                        {inc.monitorName}
                      </span>
                    </div>
                    <p className="text-[13px] text-[#8A8F98]">
                      {inc.publicNote}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-[13px] text-[#8A8F98]">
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
