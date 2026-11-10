// Renders the Monitors view with a clean header, simple filter tabs, and comfortable 46px rows.
import { Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MonitorInspector } from './monitor-inspector.tsx';
import { MonitorRow } from './monitor-row.tsx';
import { useMonitorStore } from './monitor-store.tsx';

type HealthFilter = 'all' | 'issues' | 'paused';

const SKELETON_ROW_KEYS = [
  'sk-1',
  'sk-2',
  'sk-3',
  'sk-4',
  'sk-5',
  'sk-6',
  'sk-7',
  'sk-8',
] as const;

export function MonitorsPage() {
  const {
    monitors,
    datasetPreset,
    selectedMonitorKey,
    selectedMonitor,
    flashedKeys,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
    setSelectedMonitorKey,
    openNewMonitorForm,
    openEditMonitorForm,
    runCheckNow,
    togglePauseMonitor,
    setDatasetPreset,
  } = useMonitorStore();

  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredMonitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return monitors.filter((m) => {
      if (healthFilter === 'issues') {
        const hasIssue =
          m.mode === 'ACTIVE' &&
          (m.health === 'DOWN' || m.health === 'DEGRADED');
        if (!hasIssue) {
          return false;
        }
      } else if (healthFilter === 'paused') {
        if (m.mode !== 'PAUSED' && m.mode !== 'MAINTENANCE') {
          return false;
        }
      }

      if (q.length > 0) {
        const hay =
          `${m.name} ${m.key} ${m.group} ${m.config.type} ${m.source}`.toLowerCase();
        if (!hay.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [healthFilter, monitors, query]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable === true;

      if (
        isCommandPaletteOpen ||
        isShortcutsOpen ||
        isNewMonitorOpen ||
        editingMonitor !== null
      ) {
        return;
      }

      if (isEditable) {
        if (event.key === 'Escape') {
          target.blur();
        }
        return;
      }

      if (event.key === '/') {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (event.key === 'Escape' && selectedMonitorKey !== null) {
        event.preventDefault();
        setSelectedMonitorKey(null);
        return;
      }

      if (filteredMonitors.length === 0) {
        return;
      }

      const currentIndex = filteredMonitors.findIndex(
        (m) => m.key === selectedMonitorKey,
      );

      if (event.key.toLowerCase() === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0
            ? 0
            : Math.min(filteredMonitors.length - 1, currentIndex + 1);
        const next = filteredMonitors[nextIndex];
        if (next) {
          setSelectedMonitorKey(next.key);
        }
        return;
      }

      if (event.key.toLowerCase() === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        const prevIndex = currentIndex <= 0 ? 0 : Math.max(0, currentIndex - 1);
        const prev = filteredMonitors[prevIndex];
        if (prev) {
          setSelectedMonitorKey(prev.key);
        }
        return;
      }

      if (selectedMonitorKey !== null) {
        const key = event.key.toLowerCase();
        if (key === 'r' && !event.metaKey && !event.ctrlKey) {
          event.preventDefault();
          runCheckNow(selectedMonitorKey);
        } else if (key === 'p' && !event.metaKey && !event.ctrlKey) {
          event.preventDefault();
          togglePauseMonitor(selectedMonitorKey);
        } else if (key === 'e' && !event.metaKey && !event.ctrlKey) {
          event.preventDefault();
          openEditMonitorForm(selectedMonitorKey);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    editingMonitor,
    filteredMonitors,
    isCommandPaletteOpen,
    isNewMonitorOpen,
    isShortcutsOpen,
    openEditMonitorForm,
    runCheckNow,
    selectedMonitorKey,
    setSelectedMonitorKey,
    togglePauseMonitor,
  ]);

  const downCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
  ).length;
  const degradedCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
  ).length;
  const issueCount = downCount + degradedCount;
  const pausedCount = monitors.filter(
    (m) => m.mode === 'PAUSED' || m.mode === 'MAINTENANCE',
  ).length;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Spacious Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-6 py-4">
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight text-[#EDEDEF]">
              Monitors
            </h1>
            <p className="mt-0.5 text-[13px] text-[#8A8F98]">
              {monitors.length} total
              {downCount > 0 ? ` · ${downCount} down` : ''}
              {degradedCount > 0 ? ` · ${degradedCount} degraded` : ''}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#62666D]" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter monitors... (/)"
                className="h-9 w-[230px] rounded-[6px] border border-white/[0.08] bg-[#0F1012] pl-9 pr-3 text-[13px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/20 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={openNewMonitorForm}
              className="inline-flex h-9 items-center gap-2 rounded-[6px] bg-[#EDEDEF] px-3.5 text-[13px] font-medium text-[#08090A] transition-opacity hover:opacity-90"
            >
              <Plus className="h-4 w-4" />
              <span>New monitor</span>
            </button>
          </div>
        </div>

        {/* Clean Filter Tabs + Column Labels */}
        <div className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/40 px-6">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All', count: monitors.length },
                { id: 'issues', label: 'Issues', count: issueCount },
                { id: 'paused', label: 'Paused', count: pausedCount },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHealthFilter(tab.id)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[13px] font-medium transition-colors ${
                  healthFilter === tab.id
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

          <div className="flex items-center gap-6 text-[12px] text-[#62666D]">
            <span className="hidden md:inline">30d availability</span>
            <span className="w-[64px] text-right">Latency</span>
          </div>
        </div>

        {/* Monitor List */}
        <div className="flex-1 overflow-y-auto">
          {datasetPreset === 'loading' ? (
            <div>
              {SKELETON_ROW_KEYS.map((rowKey) => (
                <div
                  key={rowKey}
                  className="flex h-[46px] items-center justify-between border-b border-white/[0.06] px-6"
                >
                  <div className="flex items-center gap-3.5">
                    <span className="h-2 w-2 rounded-full bg-white/[0.08]" />
                    <span className="h-3.5 w-44 animate-pulse rounded bg-white/[0.07]" />
                    <span className="h-3.5 w-64 animate-pulse rounded bg-white/[0.04]" />
                  </div>
                  <div className="flex items-center gap-6">
                    <span className="hidden h-3.5 w-36 animate-pulse rounded bg-white/[0.05] md:inline-block" />
                    <span className="h-3.5 w-12 animate-pulse rounded bg-white/[0.07]" />
                  </div>
                </div>
              ))}
            </div>
          ) : monitors.length === 0 ? (
            <div className="mx-auto max-w-lg py-16 px-6 text-center space-y-4">
              <div className="space-y-1.5">
                <h2 className="text-[16px] font-semibold text-[#EDEDEF]">
                  No monitors configured
                </h2>
                <p className="text-[13.5px] text-[#8A8F98]">
                  Create an HTTP, TCP, DNS, SSL, or heartbeat monitor, or load
                  the sample infrastructure dataset.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDatasetPreset('default')}
                  className="h-9 rounded-[6px] border border-white/[0.1] bg-[#0F1012] px-4 text-[13px] font-medium text-[#EDEDEF] hover:bg-[#141518]"
                >
                  Load sample monitors
                </button>
                <button
                  type="button"
                  onClick={openNewMonitorForm}
                  className="h-9 rounded-[6px] bg-[#EDEDEF] px-4 text-[13px] font-medium text-[#08090A]"
                >
                  New monitor
                </button>
              </div>
            </div>
          ) : filteredMonitors.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <div className="text-[14px] text-[#8A8F98]">
                No monitors match the current filter.
              </div>
              <button
                type="button"
                onClick={() => {
                  setHealthFilter('all');
                  setQuery('');
                }}
                className="h-8 rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3.5 text-[13px] text-[#EDEDEF]"
              >
                Clear filters
              </button>
            </div>
          ) : (
            <div role="listbox" aria-label="Monitors list">
              {filteredMonitors.map((monitor) => (
                <MonitorRow
                  key={monitor.key}
                  monitor={monitor}
                  isSelected={monitor.key === selectedMonitorKey}
                  isFlashed={flashedKeys.has(monitor.key)}
                  onSelect={(key) =>
                    setSelectedMonitorKey(
                      key === selectedMonitorKey ? null : key,
                    )
                  }
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right-Side Inspector Drawer (only open when a monitor is selected) */}
      {selectedMonitor !== null ? (
        <MonitorInspector
          monitor={selectedMonitor}
          onClose={() => setSelectedMonitorKey(null)}
        />
      ) : null}
    </div>
  );
}
