// Renders the primary Monitors screen with keyboard navigation, filters, skeleton rows, and teaching empty state.
import { FileCode, Plus, Search, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CopyButton } from './copy-button.tsx';
import { MonitorInspector } from './monitor-inspector.tsx';
import { MonitorRow } from './monitor-row.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import type { ClientProtocol } from './types.ts';

type HealthFilter = 'all' | 'attention' | 'active' | 'inactive';

const SKELETON_ROW_KEYS = [
  'sk-1',
  'sk-2',
  'sk-3',
  'sk-4',
  'sk-5',
  'sk-6',
  'sk-7',
  'sk-8',
  'sk-9',
  'sk-10',
  'sk-11',
  'sk-12',
] as const;

export function MonitorsPage() {
  const {
    monitors,
    nowEpoch,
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
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | ClientProtocol>(
    'ALL',
  );
  const [sourceFilter, setSourceFilter] = useState<'all' | 'yaml' | 'ui'>(
    'all',
  );
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredMonitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return monitors.filter((m) => {
      if (healthFilter === 'attention') {
        const needsAttention =
          m.mode === 'ACTIVE' &&
          (m.health === 'DOWN' || m.health === 'DEGRADED');
        if (!needsAttention) {
          return false;
        }
      } else if (healthFilter === 'active') {
        if (m.mode !== 'ACTIVE') {
          return false;
        }
      } else if (healthFilter === 'inactive') {
        if (m.mode !== 'PAUSED' && m.mode !== 'MAINTENANCE') {
          return false;
        }
      }

      if (protocolFilter !== 'ALL' && m.config.type !== protocolFilter) {
        return false;
      }

      if (sourceFilter !== 'all' && m.source !== sourceFilter) {
        return false;
      }

      if (q.length > 0) {
        const hay =
          `${m.name} ${m.key} ${m.group} ${m.config.type}`.toLowerCase();
        if (!hay.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [healthFilter, monitors, protocolFilter, query, sourceFilter]);

  // Keyboard navigation for list rows: J/K, Enter, Esc, R, P, E, and / to focus search.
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

  const attentionCount = monitors.filter(
    (m) =>
      m.mode === 'ACTIVE' && (m.health === 'DOWN' || m.health === 'DEGRADED'),
  ).length;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      {/* Left/Center Monitor Table Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Filter & Search Subheader */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#08090A] px-4 py-2">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'all', label: `All (${monitors.length})` },
                { id: 'attention', label: `Attention (${attentionCount})` },
                { id: 'active', label: 'Active' },
                { id: 'inactive', label: 'Paused / Maint' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setHealthFilter(tab.id)}
                className={`h-7 rounded-[4px] px-2.5 text-[12px] font-medium transition-colors ${
                  healthFilter === tab.id
                    ? 'bg-[#141518] text-[#EDEDEF]'
                    : 'text-[#8A8F98] hover:bg-[#141518]/50 hover:text-[#EDEDEF]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <select
              aria-label="Filter by protocol"
              value={protocolFilter}
              onChange={(e) =>
                setProtocolFilter(e.target.value as 'ALL' | ClientProtocol)
              }
              className="h-7 rounded-[4px] border border-white/[0.06] bg-[#0F1012] px-2 font-mono-tabular text-[11.5px] text-[#8A8F98] focus:border-white/20 focus:outline-none"
            >
              <option value="ALL">All protocols</option>
              <option value="HTTP">HTTP</option>
              <option value="TCP">TCP</option>
              <option value="DNS">DNS</option>
              <option value="SSL">SSL</option>
              <option value="HEARTBEAT">HEARTBEAT</option>
            </select>

            <select
              aria-label="Filter by ownership source"
              value={sourceFilter}
              onChange={(e) =>
                setSourceFilter(e.target.value as 'all' | 'yaml' | 'ui')
              }
              className="h-7 rounded-[4px] border border-white/[0.06] bg-[#0F1012] px-2 font-mono-tabular text-[11.5px] text-[#8A8F98] focus:border-white/20 focus:outline-none"
            >
              <option value="all">All sources</option>
              <option value="yaml">koru.yml</option>
              <option value="ui">ui-owned</option>
            </select>

            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#62666D]" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter monitors... (/)"
                className="h-7 w-[190px] rounded-[4px] border border-white/[0.06] bg-[#0F1012] pl-7 pr-2 text-[12px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/20 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Column Headers */}
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/60 px-4 text-[11px] font-medium text-[#62666D]">
          <div className="flex items-center gap-3">
            <span className="w-2" />
            <span className="w-[210px]">Monitor</span>
            <span className="w-[74px]">Protocol</span>
            <span>Target / Diagnostic</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden w-[195px] text-right md:inline-block">
              90d coverage (time-weighted)
            </span>
            <span className="hidden w-[62px] text-right lg:inline-block">
              Checked
            </span>
            <span className="w-[64px] text-right">Latency</span>
            <span className="w-6" />
          </div>
        </div>

        {/* Rows List / Skeleton / Empty State */}
        <div className="flex-1 overflow-y-auto">
          {datasetPreset === 'loading' ? (
            <div>
              {SKELETON_ROW_KEYS.map((rowKey) => (
                <div
                  key={rowKey}
                  className="flex h-[38px] items-center justify-between border-b border-white/[0.06] px-4"
                >
                  <div className="flex items-center gap-3">
                    <span className="h-2 w-2 rounded-full bg-white/[0.08]" />
                    <span className="h-3 w-40 animate-pulse rounded bg-white/[0.07]" />
                    <span className="h-4 w-12 animate-pulse rounded bg-white/[0.05]" />
                    <span className="h-3 w-64 animate-pulse rounded bg-white/[0.04]" />
                  </div>
                  <div className="flex items-center gap-4">
                    <span className="hidden h-3 w-36 animate-pulse rounded bg-white/[0.05] md:inline-block" />
                    <span className="h-3 w-12 animate-pulse rounded bg-white/[0.07]" />
                  </div>
                </div>
              ))}
            </div>
          ) : monitors.length === 0 ? (
            /* Teaching First-Run Empty State */
            <div className="mx-auto max-w-2xl p-8 space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-[15px] font-semibold text-[#EDEDEF]">
                  No monitors configured yet
                </h2>
                <p className="text-[12.5px] text-[#8A8F98]">
                  Start probing HTTP, TCP, DNS, or verified TLS targets from the
                  UI, or sync a declarative{' '}
                  <code className="font-mono-tabular text-[#EDEDEF]">
                    koru.yml
                  </code>{' '}
                  file.
                </p>
              </div>

              <div className="grid gap-3">
                <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 flex items-center justify-between">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
                      <Plus className="h-4 w-4 text-[#10B981]" />
                      <span>1. Add an HTTP, TCP, DNS, or SSL monitor</span>
                    </div>
                    <p className="text-[12px] text-[#8A8F98]">
                      Starts with opinionated defaults: 60s interval, 10s
                      timeout, 3-failure confirmation.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDatasetPreset('default')}
                      className="h-7 rounded-[4px] border border-white/[0.08] px-2.5 text-[11.5px] text-[#8A8F98] hover:text-[#EDEDEF]"
                    >
                      Load sample stack
                    </button>
                    <button
                      type="button"
                      onClick={openNewMonitorForm}
                      className="h-7 rounded-[4px] bg-[#EDEDEF] px-3 text-[11.5px] font-medium text-[#08090A]"
                    >
                      New monitor (N)
                    </button>
                  </div>
                </div>

                <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
                      <FileCode className="h-4 w-4 text-[#8A8F98]" />
                      <span>2. Or sync declaratively from koru.yml</span>
                    </div>
                    <CopyButton
                      value={
                        'version: 1\nmonitors:\n  - key: api-health\n    name: API Health\n    type: HTTP\n    url: https://example.com/health\n    expected_status: 200'
                      }
                      label="Copy koru.yml"
                    />
                  </div>
                  <pre className="rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 font-mono-tabular text-[11px] text-[#8A8F98]">
                    {`koru validate --config koru.yml\nkoru run --config koru.yml --data-dir ./data`}
                  </pre>
                </div>

                <div className="rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="inline-flex items-center gap-2 text-[13px] font-medium text-[#EDEDEF]">
                      <Terminal className="h-4 w-4 text-[#8A8F98]" />
                      <span>3. Or send a cron heartbeat check-in</span>
                    </div>
                    <CopyButton
                      value="curl -fsS -m 10 --retry 3 -X POST https://status.internal.example.com/api/heartbeat/hb_live_token"
                      label="Copy curl"
                    />
                  </div>
                  <pre className="overflow-x-auto rounded-[4px] border border-white/[0.06] bg-[#08090A] p-2.5 font-mono-tabular text-[11px] text-[#8A8F98]">
                    curl -fsS -m 10 --retry 3 -X POST
                    https://status.internal.example.com/api/heartbeat/hb_live_token
                  </pre>
                </div>
              </div>
            </div>
          ) : filteredMonitors.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-[13px] font-medium text-[#EDEDEF]">
                No monitors match the current filter
              </div>
              <button
                type="button"
                onClick={() => {
                  setHealthFilter('all');
                  setProtocolFilter('ALL');
                  setSourceFilter('all');
                  setQuery('');
                }}
                className="h-7 rounded-[4px] border border-white/[0.08] bg-[#0F1012] px-3 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF]"
              >
                Reset filters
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
                  nowEpoch={nowEpoch}
                  onSelect={(key) => setSelectedMonitorKey(key)}
                  onRunCheck={(key) => runCheckNow(key)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right-Side 420px Inspector Drawer */}
      {selectedMonitor !== null ? (
        <MonitorInspector
          monitor={selectedMonitor}
          onClose={() => setSelectedMonitorKey(null)}
        />
      ) : null}
    </div>
  );
}
