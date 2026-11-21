// Renders the sanitized public /status page grouped by project with monochrome availability bars.
import { FolderGit2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { fetchPublicStatusApi } from './api.ts';
import { KORU_BRAND } from './brand.ts';
import {
  formatDurationSeconds,
  formatUptimePct,
  formatUtcDateShort,
  formatUtcTimestamp,
  toPublicStatusSnapshot,
} from './formatters.ts';
import { KoruLogo } from './koru-logo.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusBadge, StatusDot } from './status-dot.tsx';
import type { PublicStatusSnapshot } from './types.ts';

export function PublicStatusPage() {
  const { backendMode, monitors, incidents, nowEpoch } = useMonitorStore();
  const [liveSnapshot, setLiveSnapshot] = useState<PublicStatusSnapshot | null>(
    null,
  );

  useEffect(() => {
    if (backendMode !== 'live') return;
    let active = true;
    void fetchPublicStatusApi()
      .then((snap) => {
        if (active) setLiveSnapshot(snap);
      })
      .catch(() => undefined);

    const source = new EventSource('/api/public/events');
    source.addEventListener('statusUpdate', (event) => {
      if (!active) return;
      const snap = JSON.parse(
        (event as MessageEvent<string>).data,
      ) as PublicStatusSnapshot;
      setLiveSnapshot(snap);
    });
    return () => {
      active = false;
      source.close();
    };
  }, [backendMode]);

  const previewSnapshot = useMemo(
    () => toPublicStatusSnapshot(monitors, incidents, nowEpoch),
    [incidents, monitors, nowEpoch],
  );
  const snapshot =
    backendMode === 'live' && liveSnapshot ? liveSnapshot : previewSnapshot;
  const effectiveNow =
    backendMode === 'live' && liveSnapshot
      ? liveSnapshot.generatedAt
      : nowEpoch;

  const groupedByProject = useMemo(() => {
    const map = new Map<string, typeof snapshot.monitors>();
    for (const m of snapshot.monitors) {
      const existing = map.get(m.project) ?? [];
      map.set(m.project, [...existing, m]);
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
        <header className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <KoruLogo
              state={bannerDotState}
              size={20}
              className="shrink-0 text-[#EDEDEF]"
            />
            <span className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
              {KORU_BRAND.name}
            </span>
          </div>
          <span className="text-[12.5px] text-[#7A8089]">System Status</span>
        </header>

        {/* Overall Headline Banner */}
        <div className="flex items-center justify-between rounded-[6px] border border-white/[0.08] bg-[#0F1012] p-5">
          <div className="flex items-center gap-3.5">
            <StatusDot
              state={bannerDotState}
              pulse={bannerDotState === 'DOWN'}
              size="md"
            />
            <div>
              <h1 className="heading-display text-[17px] font-semibold text-[#EDEDEF]">
                {snapshot.headline}
              </h1>
              <p className="mt-0.5 text-[12.5px] text-[#8A8F98]">
                Updated {formatUtcTimestamp(snapshot.generatedAt)}
              </p>
            </div>
          </div>
          <StatusBadge state={bannerDotState} />
        </div>

        {/* Grouped Projects & Endpoints */}
        <div className="space-y-5">
          {groupedByProject.map(([projectName, projectList]) => (
            <section
              key={projectName}
              className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] overflow-hidden"
            >
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3">
                <div className="flex items-center gap-2">
                  <FolderGit2 className="h-3.5 w-3.5 text-[#8A8F98]" />
                  <h2 className="text-[14px] font-medium text-[#EDEDEF]">
                    {projectName}
                  </h2>
                  <span className="rounded-full bg-white/[0.04] px-2 py-0.5 font-mono-tabular text-[11px] text-[#62666D]">
                    {projectList.length}{' '}
                    {projectList.length === 1 ? 'path' : 'paths'}
                  </span>
                </div>
                <span className="text-[12.5px] text-[#62666D]">
                  90-day availability
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {projectList.map((m) => (
                  <div key={m.key} className="px-5 py-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <StatusDot state={m.state} pulse={m.state === 'DOWN'} />
                        <span className="text-[14px] font-medium text-[#EDEDEF]">
                          {m.name}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-[#62666D]">
                          {m.protocol === 'HEARTBEAT' ? 'CRON' : m.protocol}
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
              const duration =
                (inc.resolvedAt ?? effectiveNow) - inc.confirmedAt;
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

        <footer className="flex items-center justify-between border-t border-white/[0.06] pt-4 text-[12px] text-[#62666D]">
          <span className="inline-flex items-center gap-2">
            <KoruLogo monochrome size={14} className="text-[#62666D]" />
            <span>{KORU_BRAND.name}</span>
          </span>
          <span>{KORU_BRAND.tagline}</span>
        </footer>
      </div>
    </div>
  );
}
