// Renders the Incidents timeline and table with anti-flapping confirmation details and resolution reasons.
import { ArrowUpRight, CheckCircle2, Clock, X, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ResolutionReason } from '../shared/storageTypes.ts';
import {
  formatDurationSeconds,
  formatRelativeTime,
  formatUtcTimestamp,
} from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

type IncidentStateFilter = 'all' | 'open' | 'resolved';

export function IncidentsPage() {
  const {
    incidents,
    nowEpoch,
    setSelectedMonitorKey,
    simulateOutageTransition,
  } = useMonitorStore();
  const navigate = useNavigate();

  const [stateFilter, setStateFilter] = useState<IncidentStateFilter>('all');
  const [reasonFilter, setReasonFilter] = useState<'all' | ResolutionReason>(
    'all',
  );
  const [selectedIncidentId, setSelectedIncidentId] = useState<number | null>(
    incidents[0]?.id ?? null,
  );

  const filteredIncidents = useMemo(() => {
    return incidents.filter((inc) => {
      if (stateFilter === 'open' && inc.resolvedAt !== null) {
        return false;
      }
      if (stateFilter === 'resolved' && inc.resolvedAt === null) {
        return false;
      }
      if (reasonFilter !== 'all' && inc.resolutionReason !== reasonFilter) {
        return false;
      }
      return true;
    });
  }, [incidents, reasonFilter, stateFilter]);

  const selectedIncident = useMemo(
    () => incidents.find((inc) => inc.id === selectedIncidentId) ?? null,
    [incidents, selectedIncidentId],
  );

  const openCount = incidents.filter((inc) => inc.resolvedAt === null).length;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      {/* Main Incident List */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Subheader Filters */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#08090A] px-4 py-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: `All (${incidents.length})` },
                { id: 'open', label: `Open (${openCount})` },
                {
                  id: 'resolved',
                  label: `Resolved (${incidents.length - openCount})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStateFilter(tab.id)}
                className={`h-7 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors ${
                  stateFilter === tab.id
                    ? 'bg-[#141518] text-[#EDEDEF]'
                    : 'text-[#8A8F98] hover:bg-[#141518]/50 hover:text-[#EDEDEF]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-[#62666D]">
              Resolution reason:
            </span>
            <select
              aria-label="Filter by resolution reason"
              value={reasonFilter}
              onChange={(e) =>
                setReasonFilter(e.target.value as 'all' | ResolutionReason)
              }
              className="h-7 rounded-[4px] border border-white/[0.06] bg-[#0F1012] px-2 font-mono-tabular text-[11.5px] text-[#8A8F98] focus:border-white/20 focus:outline-none"
            >
              <option value="all">All reasons</option>
              <option value="recovered">recovered</option>
              <option value="maintenance">maintenance</option>
              <option value="paused">paused</option>
              <option value="configuration_changed">
                configuration_changed
              </option>
              <option value="archived">archived</option>
            </select>
          </div>
        </div>

        {/* Table Header */}
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/60 px-4 text-[11px] font-medium text-[#62666D]">
          <div className="flex items-center gap-3">
            <span className="w-2" />
            <span className="w-[54px]">ID</span>
            <span className="w-[190px]">Monitor</span>
            <span>Root Error &amp; Summary</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden w-[120px] text-right md:inline-block">
              State / Reason
            </span>
            <span className="w-[74px] text-right">Duration</span>
            <span className="w-[74px] text-right">Confirmed</span>
          </div>
        </div>

        {/* Incident Rows */}
        <div
          role="listbox"
          aria-label="Incidents list"
          className="flex-1 overflow-y-auto"
        >
          {filteredIncidents.length === 0 ? (
            <div className="p-10 text-center text-[12.5px] text-[#62666D]">
              No incidents match the selected filters.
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
                  onClick={() => setSelectedIncidentId(inc.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedIncidentId(inc.id);
                    }
                  }}
                  className={`flex h-[38px] cursor-pointer items-center justify-between border-b border-white/[0.06] px-4 transition-colors select-none ${
                    isSelected
                      ? 'bg-[#141518] text-[#EDEDEF]'
                      : 'hover:bg-[#141518]/75'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3 pr-4">
                    <StatusDot state={isOpen ? 'DOWN' : 'UP'} pulse={isOpen} />
                    <span className="w-[54px] shrink-0 font-mono-tabular text-[12px] text-[#8A8F98]">
                      #{inc.id}
                    </span>
                    <span className="w-[190px] shrink-0 truncate text-[13px] font-medium text-[#EDEDEF]">
                      {inc.monitorName}
                    </span>
                    <div className="min-w-0 flex-1 truncate font-mono-tabular text-[12px]">
                      <span
                        className={isOpen ? 'text-[#EF4444]' : 'text-[#8A8F98]'}
                      >
                        {inc.errorCode}
                      </span>
                      <span className="text-[#8A8F98]"> · {inc.summary}</span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    <div className="hidden w-[120px] justify-end md:flex">
                      {isOpen ? (
                        <span className="rounded-[4px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-1.5 py-0.5 font-mono-tabular text-[10.5px] font-medium text-[#EF4444]">
                          OPEN
                        </span>
                      ) : (
                        <span className="rounded-[4px] border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[#8A8F98]">
                          {inc.resolutionReason ?? 'recovered'}
                        </span>
                      )}
                    </div>

                    <span className="w-[74px] text-right font-mono-tabular text-[12px] text-[#EDEDEF]">
                      {formatDurationSeconds(duration)}
                    </span>

                    <span
                      title={formatUtcTimestamp(inc.confirmedAt)}
                      className="w-[74px] text-right font-mono-tabular text-[11.5px] text-[#62666D]"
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

      {/* Right-Side 420px Incident Inspector Drawer */}
      {selectedIncident !== null ? (
        <aside className="flex h-full w-[420px] shrink-0 flex-col border-l border-white/[0.06] bg-[#0F1012]">
          <div className="border-b border-white/[0.06] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <StatusDot
                  state={selectedIncident.resolvedAt === null ? 'DOWN' : 'UP'}
                  pulse={selectedIncident.resolvedAt === null}
                />
                <span className="font-mono-tabular text-[12px] font-semibold text-[#EDEDEF]">
                  Incident #{selectedIncident.id}
                </span>
                <span className="rounded-[4px] border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[10.5px] text-[#8A8F98]">
                  {selectedIncident.monitorType}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIncidentId(null)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] text-[#8A8F98] hover:bg-[#141518] hover:text-[#EDEDEF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <h2 className="text-[14.5px] font-semibold text-[#EDEDEF]">
                {selectedIncident.summary}
              </h2>
              <p className="mt-0.5 font-mono-tabular text-[11.5px] text-[#8A8F98]">
                {selectedIncident.monitorKey} ·{' '}
                {selectedIncident.failedAssertion}
              </p>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  setSelectedMonitorKey(selectedIncident.monitorKey);
                  navigate('/monitors');
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.08] bg-[#141518] px-2.5 text-[11.5px] font-medium text-[#EDEDEF] hover:border-white/[0.16]"
              >
                <span>Inspect monitor</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>

              {selectedIncident.resolvedAt === null ? (
                <button
                  type="button"
                  onClick={() =>
                    simulateOutageTransition(selectedIncident.monitorKey)
                  }
                  className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-[#10B981]/30 bg-[#10B981]/10 px-2.5 text-[11.5px] font-medium text-[#10B981] hover:bg-[#10B981]/15"
                >
                  <Zap className="h-3 w-3" />
                  <span>Simulate recovery</span>
                </button>
              ) : null}
            </div>
          </div>

          {/* Anti-flapping Accounting Grid */}
          <div className="grid grid-cols-2 border-b border-white/[0.06] bg-[#08090A]/50 font-mono-tabular text-[11.5px]">
            <div className="border-r border-b border-white/[0.06] p-3">
              <div className="text-[10.5px] font-sans text-[#62666D]">
                First failure sample
              </div>
              <div className="mt-0.5 text-[#EDEDEF]">
                {formatUtcTimestamp(selectedIncident.firstFailureAt)}
              </div>
            </div>
            <div className="border-b border-white/[0.06] p-3">
              <div className="text-[10.5px] font-sans text-[#62666D]">
                Confirmed DOWN ({selectedIncident.failureThresholdUsed} checks)
              </div>
              <div className="mt-0.5 text-[#EDEDEF]">
                {formatUtcTimestamp(selectedIncident.confirmedAt)}
              </div>
            </div>
            <div className="border-r border-white/[0.06] p-3">
              <div className="text-[10.5px] font-sans text-[#62666D]">
                Resolved at
              </div>
              <div className="mt-0.5 text-[#EDEDEF]">
                {selectedIncident.resolvedAt !== null
                  ? formatUtcTimestamp(selectedIncident.resolvedAt)
                  : 'Ongoing'}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[10.5px] font-sans text-[#62666D]">
                Effective DOWN duration
              </div>
              <div className="mt-0.5 text-[#EDEDEF]">
                {formatDurationSeconds(
                  (selectedIncident.resolvedAt ?? nowEpoch) -
                    selectedIncident.confirmedAt,
                )}
              </div>
            </div>
          </div>

          {/* Chronological Event Sequence */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 text-[11px] text-[#8A8F98]">
              Uptime accounting starts effective{' '}
              <code className="font-mono-tabular text-[#EDEDEF]">DOWN</code>{' '}
              coverage at confirmation (
              {formatUtcTimestamp(selectedIncident.confirmedAt)}) so finalized
              hourly/daily buckets are never rewritten.
            </div>

            <div className="space-y-2.5">
              <div className="text-[11px] font-medium text-[#8A8F98]">
                State machine &amp; outbox timeline
              </div>
              <div className="space-y-2">
                {selectedIncident.events.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-[6px] border border-white/[0.06] bg-[#08090A] p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#EDEDEF]">
                        {ev.kind === 'RESOLVED' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#10B981]" />
                        ) : (
                          <Clock className="h-3.5 w-3.5 text-[#8A8F98]" />
                        )}
                        <span>{ev.title}</span>
                      </span>
                      <span className="font-mono-tabular text-[10.5px] text-[#62666D]">
                        {formatUtcTimestamp(ev.timestamp)}
                      </span>
                    </div>
                    <p className="text-[11.5px] text-[#8A8F98]">{ev.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
