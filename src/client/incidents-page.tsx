// Renders the Incidents list, right-click context menu, and timeline drawer.
import { ArrowUpRight, Copy, Eye, Play, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ContextMenuOverlay, type ContextMenuState } from './context-menu.tsx';
import {
  formatDurationSeconds,
  formatRelativeTime,
  formatUtcTimestamp,
} from './formatters.ts';
import { IncidentTimeline } from './incident-timeline.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

type IncidentStateFilter = 'all' | 'open' | 'resolved';

export function IncidentsPage() {
  const { incidents, nowEpoch, setSelectedMonitorKey, runCheckNow, pushToast } =
    useMonitorStore();
  const navigate = useNavigate();

  const [stateFilter, setStateFilter] = useState<IncidentStateFilter>('all');
  const [selectedIncidentId, setSelectedIncidentId] = useState<number | null>(
    null,
  );
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (stateFilter === 'open' && inc.resolvedAt !== null) {
        return false;
      }
      if (stateFilter === 'resolved' && inc.resolvedAt === null) {
        return false;
      }
      return true;
    });
  }, [incidents, stateFilter]);

  const selectedIncident = useMemo(
    () => incidents.find((inc) => inc.id === selectedIncidentId) ?? null,
    [incidents, selectedIncidentId],
  );

  const openCount = incidents.filter((inc) => inc.resolvedAt === null).length;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Page Header */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-6 py-4">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[#EDEDEF]">
              Incidents
            </h1>
            <p className="mt-0.5 text-[13px] text-[#8A8F98]">
              {openCount > 0
                ? `${openCount} active incident`
                : 'No active incidents'}{' '}
              · {incidents.length} recorded
            </p>
          </div>
        </div>

        {/* Simple Filter Bar */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/40 px-6">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All', count: incidents.length },
                { id: 'open', label: 'Open', count: openCount },
                {
                  id: 'resolved',
                  label: 'Resolved',
                  count: incidents.length - openCount,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStateFilter(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] font-medium transition-colors ${
                  stateFilter === tab.id
                    ? 'bg-[#141518] text-[#EDEDEF]'
                    : 'text-[#8A8F98] hover:text-[#EDEDEF]'
                }`}
              >
                <span>{tab.label}</span>
                <span className="font-mono-tabular text-[12px] text-[#62666D]">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-8 text-[12px] text-[#62666D]">
            <span className="w-[80px] text-right">Duration</span>
            <span className="w-[84px] text-right">Started</span>
          </div>
        </div>

        {/* Visual Cascade Gantt Timeline */}
        <IncidentTimeline
          incidents={incidents}
          nowEpoch={nowEpoch}
          selectedIncidentId={selectedIncidentId}
          onSelectIncident={(id) =>
            setSelectedIncidentId((prev) => (prev === id ? null : id))
          }
        />

        {/* Incident Rows */}
        <div
          role="listbox"
          aria-label="Incidents list"
          className="flex-1 overflow-y-auto"
        >
          {filteredIncidents.length === 0 ? (
            <div className="py-16 text-center text-[14px] text-[#62666D]">
              No incidents match this filter.
            </div>
          ) : (
            filteredIncidents.map((inc) => {
              const isOpen = inc.resolvedAt === null;
              const isSelected = inc.id === selectedIncidentId;
              const duration = (inc.resolvedAt ?? nowEpoch) - inc.confirmedAt;

              return (
                <div
                  key={inc.id}
                  role="option"
                  tabIndex={0}
                  aria-selected={isSelected}
                  onClick={() =>
                    setSelectedIncidentId(isSelected ? null : inc.id)
                  }
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      title: `Incident #${inc.id} · ${inc.monitorName}`,
                      items: [
                        {
                          id: 'inspect-inc',
                          label: 'Inspect incident timeline',
                          icon: Eye,
                          onSelect: () => setSelectedIncidentId(inc.id),
                        },
                        {
                          id: 'open-mon',
                          label: 'Open affected monitor',
                          icon: ArrowUpRight,
                          onSelect: () => {
                            setSelectedMonitorKey(inc.monitorKey);
                            navigate('/monitors');
                          },
                        },
                        {
                          id: 'run-check',
                          label: 'Run check on affected monitor',
                          icon: Play,
                          onSelect: () => runCheckNow(inc.monitorKey),
                        },
                        { kind: 'divider', id: 'div-inc' },
                        {
                          id: 'copy-summary',
                          label: 'Copy incident summary',
                          icon: Copy,
                          onSelect: () => {
                            void navigator.clipboard?.writeText(
                              `Incident #${inc.id} (${inc.monitorName}): ${inc.summary}`,
                            );
                            pushToast(
                              'info',
                              `Copied summary for incident #${inc.id} to clipboard.`,
                            );
                          },
                        },
                      ],
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedIncidentId(isSelected ? null : inc.id);
                    }
                  }}
                  className={`flex h-[48px] cursor-pointer items-center justify-between border-b border-white/[0.06] px-6 transition-colors select-none ${
                    isSelected
                      ? 'bg-[#141518] text-[#EDEDEF]'
                      : 'hover:bg-[#141518]/65'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5 pr-6">
                    <StatusDot state={isOpen ? 'DOWN' : 'UP'} pulse={isOpen} />
                    <span className="w-[220px] shrink-0 truncate text-[14px] font-medium text-[#EDEDEF]">
                      {inc.monitorName}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[#8A8F98]">
                      {inc.summary}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-8 font-mono-tabular text-[13px]">
                    <span className="w-[80px] text-right text-[#EDEDEF]">
                      {formatDurationSeconds(duration)}
                    </span>
                    <span
                      title={formatUtcTimestamp(inc.confirmedAt)}
                      className="w-[84px] text-right text-[#8A8F98]"
                    >
                      {formatRelativeTime(inc.confirmedAt, nowEpoch)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Incident Drawer */}
      {selectedIncident !== null ? (
        <aside className="flex h-full w-[440px] shrink-0 flex-col border-l border-white/[0.06] bg-[#0F1012]">
          <div className="border-b border-white/[0.06] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#8A8F98]">
                <StatusDot
                  state={selectedIncident.resolvedAt === null ? 'DOWN' : 'UP'}
                  pulse={selectedIncident.resolvedAt === null}
                />
                <span>
                  {selectedIncident.resolvedAt === null
                    ? 'Active incident'
                    : `Resolved (${selectedIncident.resolutionReason ?? 'recovered'})`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIncidentId(null)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <h2 className="text-[16px] font-semibold text-[#EDEDEF]">
                {selectedIncident.monitorName}
              </h2>
              <p className="mt-1 text-[13px] text-[#8A8F98]">
                {selectedIncident.summary}
              </p>
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedMonitorKey(selectedIncident.monitorKey);
                  navigate('/monitors');
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-white/[0.1] bg-[#141518] px-3 text-[13px] font-medium text-[#EDEDEF] hover:border-white/[0.18]"
              >
                <span>Open monitor</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-6">
            <div className="grid grid-cols-2 gap-4 border-b border-white/[0.06] pb-5 text-[13px]">
              <div>
                <div className="text-[12px] text-[#8A8F98]">Confirmed at</div>
                <div className="mt-1 font-mono-tabular text-[#EDEDEF]">
                  {formatUtcTimestamp(selectedIncident.confirmedAt)}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[#8A8F98]">Duration</div>
                <div className="mt-1 font-mono-tabular text-[#EDEDEF]">
                  {formatDurationSeconds(
                    (selectedIncident.resolvedAt ?? nowEpoch) -
                      selectedIncident.confirmedAt,
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-[13px] font-medium text-[#EDEDEF]">
                Timeline
              </div>
              <div className="space-y-2.5">
                {selectedIncident.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[13px]">
                      <span className="font-medium text-[#EDEDEF]">
                        {ev.title}
                      </span>
                      <span className="font-mono-tabular text-[12px] text-[#62666D]">
                        {formatRelativeTime(ev.timestamp, nowEpoch)}
                      </span>
                    </div>
                    <p className="text-[12.5px] text-[#8A8F98]">{ev.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>
      ) : null}

      <ContextMenuOverlay
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
