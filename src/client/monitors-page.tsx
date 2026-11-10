// Renders the Monitors view with collapsible project grouping, custom dropdowns, smart tokens, grid view, and batch actions.
import {
  Activity,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  Filter,
  LayoutGrid,
  List,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Terminal,
  Trash2,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BatchActionsBar } from './batch-actions-bar.tsx';
import {
  type ContextMenuEntry,
  ContextMenuOverlay,
  type ContextMenuState,
} from './context-menu.tsx';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import {
  computeTimeWeightedUptimePct,
  formatUptimePct,
  toKoruCheckCommand,
  toKoruYamlSnippet,
} from './formatters.ts';
import { MonitorCard } from './monitor-card.tsx';
import { MonitorComparisonView } from './monitor-comparison-view.tsx';
import {
  type InspectorSection,
  MonitorInspector,
} from './monitor-inspector.tsx';
import { MonitorRow } from './monitor-row.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot, type VisualState } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

type HealthFilter = 'all' | 'issues' | 'paused';
type GroupingMode = 'project' | 'layer' | 'flat';
type SortOption =
  | 'default'
  | 'latency-desc'
  | 'uptime-asc'
  | 'health'
  | 'name-asc';
type ViewMode = 'list' | 'grid';

const GROUPING_OPTIONS: readonly SelectOption<GroupingMode>[] = [
  { value: 'project', label: 'Group: By project' },
  { value: 'layer', label: 'Group: By layer' },
  { value: 'flat', label: 'Group: Flat list' },
];

const SORT_OPTIONS: readonly SelectOption<SortOption>[] = [
  { value: 'default', label: 'Sort: Default' },
  { value: 'latency-desc', label: 'Sort: Latency (High → Low)' },
  { value: 'uptime-asc', label: 'Sort: Uptime (Lowest)' },
  { value: 'health', label: 'Sort: Issues first' },
  { value: 'name-asc', label: 'Sort: Name (A → Z)' },
];

const QUICK_SMART_TOKENS = [
  'is:issues',
  'is:down',
  'type:http',
  'type:ssl',
  'type:cron',
] as const;

type ParsedSmartFilter = {
  readonly healthFilters: readonly (
    | 'down'
    | 'degraded'
    | 'issues'
    | 'up'
    | 'paused'
    | 'maint'
  )[];
  readonly typeFilters: readonly string[];
  readonly projectFilters: readonly string[];
  readonly layerFilters: readonly string[];
  readonly freeTerms: readonly string[];
};

function parseSmartQuery(raw: string): ParsedSmartFilter {
  const healthFilters: (
    | 'down'
    | 'degraded'
    | 'issues'
    | 'up'
    | 'paused'
    | 'maint'
  )[] = [];
  const typeFilters: string[] = [];
  const projectFilters: string[] = [];
  const layerFilters: string[] = [];
  const freeTerms: string[] = [];

  const tokens = raw.trim().split(/\s+/).filter(Boolean);

  for (const token of tokens) {
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0) {
      const prefix = token.slice(0, colonIdx).toLowerCase();
      const val = token.slice(colonIdx + 1).toLowerCase();
      if (prefix === 'is') {
        if (
          val === 'down' ||
          val === 'degraded' ||
          val === 'issues' ||
          val === 'issue' ||
          val === 'up' ||
          val === 'paused' ||
          val === 'maint' ||
          val === 'maintenance'
        ) {
          const normalized =
            val === 'issue' ? 'issues' : val === 'maintenance' ? 'maint' : val;
          healthFilters.push(
            normalized as
              | 'down'
              | 'degraded'
              | 'issues'
              | 'up'
              | 'paused'
              | 'maint',
          );
          continue;
        }
      } else if (prefix === 'type') {
        typeFilters.push(val);
        continue;
      } else if (prefix === 'project' || prefix === 'proj') {
        projectFilters.push(val);
        continue;
      } else if (prefix === 'layer' || prefix === 'group') {
        layerFilters.push(val);
        continue;
      }
    }
    freeTerms.push(token.toLowerCase());
  }

  return {
    healthFilters,
    typeFilters,
    projectFilters,
    layerFilters,
    freeTerms,
  };
}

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
    densityMode,
    selectedProjectFilter,
    selectedMonitorKey,
    selectedMonitorKeys,
    selectedMonitor,
    flashedKeys,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
    setDensityMode,
    toggleSelectMonitorKey,
    addMonitorKeysToSelection,
    clearMonitorSelection,
    setSelectedProjectFilter,
    setSelectedMonitorKey,
    openNewMonitorForm,
    openEditMonitorForm,
    runCheckNow,
    togglePauseMonitor,
    toggleMaintenanceMonitor,
    simulateOutageTransition,
    archiveMonitor,
    pushToast,
    setDatasetPreset,
  } = useMonitorStore();

  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [groupingMode, setGroupingMode] = useState<GroupingMode>('project');
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [inspectorSection, setInspectorSection] =
    useState<InspectorSection>('overview');
  const [comparePair, setComparePair] = useState<[string, string] | null>(null);
  const [collapsedSections, setCollapsedSections] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [query, setQuery] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastAnchorKeyRef = useRef<string | null>(null);

  const toggleSection = useCallback((sectionName: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionName)) {
        next.delete(sectionName);
      } else {
        next.add(sectionName);
      }
      return next;
    });
  }, []);

  const filteredMonitors = useMemo<readonly ClientMonitor[]>(() => {
    const parsed = parseSmartQuery(query);

    const filtered = monitors.filter((m) => {
      if (
        selectedProjectFilter !== null &&
        m.project !== selectedProjectFilter
      ) {
        return false;
      }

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

      for (const hf of parsed.healthFilters) {
        if (hf === 'down' && (m.mode !== 'ACTIVE' || m.health !== 'DOWN')) {
          return false;
        }
        if (
          hf === 'degraded' &&
          (m.mode !== 'ACTIVE' || m.health !== 'DEGRADED')
        ) {
          return false;
        }
        if (
          hf === 'issues' &&
          (m.mode !== 'ACTIVE' ||
            (m.health !== 'DOWN' && m.health !== 'DEGRADED'))
        ) {
          return false;
        }
        if (hf === 'up' && (m.mode !== 'ACTIVE' || m.health !== 'UP')) {
          return false;
        }
        if (hf === 'paused' && m.mode !== 'PAUSED') {
          return false;
        }
        if (hf === 'maint' && m.mode !== 'MAINTENANCE') {
          return false;
        }
      }

      for (const tf of parsed.typeFilters) {
        if (tf === 'cron') {
          if (m.config.type !== 'HEARTBEAT') {
            return false;
          }
        } else if (m.config.type.toLowerCase() !== tf) {
          return false;
        }
      }

      for (const pf of parsed.projectFilters) {
        if (!m.project.toLowerCase().includes(pf)) {
          return false;
        }
      }

      for (const lf of parsed.layerFilters) {
        if (!m.group.toLowerCase().includes(lf)) {
          return false;
        }
      }

      if (parsed.freeTerms.length > 0) {
        const hay =
          `${m.name} ${m.key} ${m.project} ${m.group} ${m.config.type} ${m.source}`.toLowerCase();
        for (const term of parsed.freeTerms) {
          if (!hay.includes(term)) {
            return false;
          }
        }
      }

      return true;
    });

    if (sortBy === 'latency-desc') {
      return [...filtered].sort(
        (a, b) => (b.latestLatencyMs ?? 0) - (a.latestLatencyMs ?? 0),
      );
    }
    if (sortBy === 'uptime-asc') {
      return [...filtered].sort(
        (a, b) =>
          (computeTimeWeightedUptimePct(a.dailyRollups) ?? 100) -
          (computeTimeWeightedUptimePct(b.dailyRollups) ?? 100),
      );
    }
    if (sortBy === 'health') {
      const rank = (m: ClientMonitor) =>
        m.health === 'DOWN'
          ? 0
          : m.health === 'DEGRADED'
            ? 1
            : m.health === 'UNKNOWN'
              ? 2
              : 3;
      return [...filtered].sort((a, b) => rank(a) - rank(b));
    }
    if (sortBy === 'name-asc') {
      return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
    }

    return filtered;
  }, [healthFilter, monitors, query, selectedProjectFilter, sortBy]);

  const handleToggleCheck = useCallback(
    (key: string, shiftKey?: boolean) => {
      if (shiftKey && lastAnchorKeyRef.current !== null) {
        const anchorIdx = filteredMonitors.findIndex(
          (m) => m.key === lastAnchorKeyRef.current,
        );
        const targetIdx = filteredMonitors.findIndex((m) => m.key === key);
        if (anchorIdx >= 0 && targetIdx >= 0) {
          const start = Math.min(anchorIdx, targetIdx);
          const end = Math.max(anchorIdx, targetIdx);
          const rangeKeys = filteredMonitors
            .slice(start, end + 1)
            .map((m) => m.key);
          addMonitorKeysToSelection(rangeKeys);
          lastAnchorKeyRef.current = key;
          return;
        }
      }
      toggleSelectMonitorKey(key);
      lastAnchorKeyRef.current = key;
    },
    [addMonitorKeysToSelection, filteredMonitors, toggleSelectMonitorKey],
  );

  const comparisonPair = useMemo(() => {
    if (comparePair === null) {
      return null;
    }
    const m1 = monitors.find((m) => m.key === comparePair[0]);
    const m2 = monitors.find((m) => m.key === comparePair[1]);
    if (!m1 || !m2) {
      return null;
    }
    return { monitorA: m1, monitorB: m2 };
  }, [comparePair, monitors]);

  const groupedSections = useMemo(() => {
    if (groupingMode === 'flat') {
      return [];
    }
    const map = new Map<string, ClientMonitor[]>();
    for (const m of filteredMonitors) {
      const key = groupingMode === 'project' ? m.project : m.group;
      const list = map.get(key) ?? [];
      list.push(m);
      map.set(key, list);
    }
    return Array.from(map.entries()).map(([sectionName, items]) => {
      const hasDown = items.some(
        (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
      );
      const hasDegraded = items.some(
        (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
      );
      const state: VisualState = hasDown
        ? 'DOWN'
        : hasDegraded
          ? 'DEGRADED'
          : 'UP';
      const allDailyBuckets = items.flatMap((m) => m.dailyRollups);
      const sectionUptimePct = computeTimeWeightedUptimePct(allDailyBuckets);

      return {
        sectionName,
        items,
        state,
        sectionUptimePct,
      };
    });
  }, [filteredMonitors, groupingMode]);

  const handleRowContextMenu = useCallback(
    (event: React.MouseEvent<HTMLDivElement>, monitor: ClientMonitor) => {
      const cliCmd = toKoruCheckCommand(monitor);
      const items: ContextMenuEntry[] = [
        {
          id: 'inspect',
          label: 'Inspect endpoint',
          shortcut: '↵',
          icon: Eye,
          onSelect: () => {
            setInspectorSection('overview');
            setSelectedMonitorKey(monitor.key);
          },
        },
        {
          id: 'cli-sim',
          label: 'Test in CLI Simulator',
          icon: Terminal,
          onSelect: () => {
            setInspectorSection('terminal');
            setSelectedMonitorKey(monitor.key);
          },
        },
        {
          id: 'run-check',
          label: 'Run check now',
          shortcut: 'R',
          icon: Play,
          onSelect: () => runCheckNow(monitor.key),
        },
        {
          id: 'toggle-pause',
          label: monitor.mode === 'PAUSED' ? 'Resume monitor' : 'Pause monitor',
          shortcut: 'P',
          icon: monitor.mode === 'PAUSED' ? RotateCcw : Pause,
          ...(monitor.source === 'yaml' ? { badge: 'koru.yml' } : {}),
          onSelect: () => togglePauseMonitor(monitor.key),
        },
        {
          id: 'toggle-maint',
          label:
            monitor.mode === 'MAINTENANCE'
              ? 'Exit maintenance mode'
              : 'Enter maintenance mode',
          icon: Wrench,
          onSelect: () => toggleMaintenanceMonitor(monitor.key),
        },
        {
          id: 'sim-outage',
          label:
            monitor.health === 'DOWN'
              ? 'Simulate recovery (DOWN → UP)'
              : 'Simulate outage (UP → DOWN)',
          icon: Zap,
          onSelect: () => simulateOutageTransition(monitor.key),
        },
        {
          id: 'compare',
          label: 'Compare with another monitor...',
          icon: Activity,
          onSelect: () => {
            const other = monitors.find((m) => m.key !== monitor.key);
            if (other) {
              setComparePair([monitor.key, other.key]);
            }
          },
        },
        { kind: 'divider', id: 'div-1' },
        {
          id: 'edit',
          label: 'Edit monitor...',
          shortcut: 'E',
          icon: Edit3,
          disabled: monitor.source === 'yaml',
          ...(monitor.source === 'yaml' ? { badge: 'koru.yml' } : {}),
          onSelect: () => openEditMonitorForm(monitor.key),
        },
        {
          id: 'copy-yaml',
          label: 'Copy koru.yml snippet',
          icon: Copy,
          onSelect: () => {
            void navigator.clipboard?.writeText(toKoruYamlSnippet(monitor));
            pushToast(
              'info',
              `Copied koru.yml snippet for "${monitor.key}" to clipboard.`,
            );
          },
        },
      ];

      if (cliCmd !== null) {
        items.push({
          id: 'copy-cli',
          label: 'Copy CLI check command',
          icon: Terminal,
          onSelect: () => {
            void navigator.clipboard?.writeText(cliCmd);
            pushToast(
              'info',
              `Copied CLI probe command for "${monitor.key}" to clipboard.`,
            );
          },
        });
      }

      if (monitor.source === 'ui') {
        items.push(
          { kind: 'divider', id: 'div-2' },
          {
            id: 'archive',
            label: 'Archive monitor',
            icon: Trash2,
            danger: true,
            onSelect: () => archiveMonitor(monitor.key),
          },
        );
      }

      setContextMenu({
        x: event.clientX,
        y: event.clientY,
        title: `${monitor.project} · ${monitor.name}`,
        items,
      });
    },
    [
      archiveMonitor,
      monitors,
      openEditMonitorForm,
      pushToast,
      runCheckNow,
      setSelectedMonitorKey,
      simulateOutageTransition,
      toggleMaintenanceMonitor,
      togglePauseMonitor,
    ],
  );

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

      if (event.key === 'Escape') {
        if (comparePair !== null) {
          event.preventDefault();
          setComparePair(null);
          return;
        }
        if (selectedMonitorKeys.size > 0) {
          event.preventDefault();
          clearMonitorSelection();
          return;
        }
        if (selectedMonitorKey !== null) {
          event.preventDefault();
          setSelectedMonitorKey(null);
          return;
        }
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
    clearMonitorSelection,
    comparePair,
    editingMonitor,
    filteredMonitors,
    isCommandPaletteOpen,
    isNewMonitorOpen,
    isShortcutsOpen,
    openEditMonitorForm,
    runCheckNow,
    selectedMonitorKey,
    selectedMonitorKeys,
    setSelectedMonitorKey,
    togglePauseMonitor,
  ]);

  const downMonitors = filteredMonitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
  );
  const degradedCount = filteredMonitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
  ).length;
  const issueCount = downMonitors.length + degradedCount;
  const pausedCount = filteredMonitors.filter(
    (m) => m.mode === 'PAUSED' || m.mode === 'MAINTENANCE',
  ).length;

  return (
    <div className="flex min-w-0 flex-1 overflow-hidden">
      {comparisonPair !== null ? (
        <MonitorComparisonView
          monitors={monitors}
          monitorA={comparisonPair.monitorA}
          monitorB={comparisonPair.monitorB}
          onChangePair={(pair) => setComparePair(pair)}
          onClose={() => setComparePair(null)}
          onInspect={(key) => {
            setComparePair(null);
            setSelectedMonitorKey(key);
          }}
          onRunCheck={runCheckNow}
        />
      ) : (
        <>
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            {/* Page Header */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] px-6 py-4">
              <div className="flex items-center gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h1 className="text-[18px] font-semibold tracking-tight text-[#EDEDEF]">
                      {selectedProjectFilter ?? 'Monitors'}
                    </h1>
                    {selectedProjectFilter !== null ? (
                      <button
                        type="button"
                        onClick={() => setSelectedProjectFilter(null)}
                        className="inline-flex h-6 items-center gap-1 rounded-[4px] border border-white/[0.08] bg-white/[0.03] px-2 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF]"
                      >
                        <span>All projects</span>
                        <X className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#8A8F98]">
                    {filteredMonitors.length} monitored endpoints
                    {downMonitors.length > 0
                      ? ` · ${downMonitors.length} down`
                      : ''}
                    {degradedCount > 0 ? ` · ${degradedCount} degraded` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                {/* Quick token suggestions */}
                <div className="hidden items-center gap-1.5 xl:flex">
                  <span className="text-[11px] text-[#62666D]">Tokens:</span>
                  {QUICK_SMART_TOKENS.map((token) => {
                    const isActive = query.includes(token);
                    return (
                      <button
                        key={token}
                        type="button"
                        onClick={() => {
                          setQuery((prev) => {
                            if (prev.includes(token)) {
                              return prev.replace(token, '').trim();
                            }
                            return `${prev ? `${prev.trim()} ` : ''}${token} `;
                          });
                          searchInputRef.current?.focus();
                        }}
                        className={`inline-flex h-6 items-center rounded-[4px] border px-1.5 font-mono text-[11px] transition-colors ${
                          isActive
                            ? 'border-white/30 bg-white/10 text-[#EDEDEF]'
                            : 'border-white/[0.06] bg-[#0B0C0E] text-[#8A8F98] hover:border-white/20 hover:text-[#EDEDEF]'
                        }`}
                      >
                        {token}
                      </button>
                    );
                  })}
                </div>

                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#62666D]" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter endpoints... (is:down, /)"
                    className="h-9 w-[240px] rounded-[6px] border border-white/[0.08] bg-[#0F1012] pl-9 pr-7 text-[13px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/20 focus:outline-none"
                  />
                  {query ? (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search query"
                      className="absolute right-2.5 text-[#62666D] hover:text-[#EDEDEF]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={() => openNewMonitorForm()}
                  className="btn-tactile inline-flex h-9 items-center gap-2 rounded-[6px] bg-[#EDEDEF] px-3.5 text-[13px] font-medium text-[#08090A] transition-opacity hover:opacity-90"
                >
                  <Plus className="h-4 w-4" />
                  <span>New monitor</span>
                </button>
              </div>
            </div>

            {/* Filter Tabs + Custom Grouping Dropdown + Density Switcher */}
            <div className="flex h-11 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/40 px-6">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'all', label: 'All', count: filteredMonitors.length },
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

              <div className="flex items-center gap-2.5">
                {/* View Mode Switcher: List vs Grid */}
                <div className="inline-flex h-7 items-center rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] p-0.5 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setViewMode('list')}
                    title="List view"
                    className={`inline-flex h-full items-center justify-center rounded-[3px] px-2 transition-colors ${
                      viewMode === 'list'
                        ? 'bg-[#1D1F24] text-[#EDEDEF]'
                        : 'text-[#8A8F98] hover:text-[#EDEDEF]'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('grid')}
                    title="Grid tile view"
                    className={`inline-flex h-full items-center justify-center rounded-[3px] px-2 transition-colors ${
                      viewMode === 'grid'
                        ? 'bg-[#1D1F24] text-[#EDEDEF]'
                        : 'text-[#8A8F98] hover:text-[#EDEDEF]'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Density switcher (in list mode) */}
                {viewMode === 'list' ? (
                  <div className="hidden sm:inline-flex h-7 items-center rounded-[5px] border border-white/[0.08] bg-[#0B0C0E] p-0.5 text-[11.5px]">
                    <button
                      type="button"
                      onClick={() => setDensityMode('comfortable')}
                      title="Comfortable row density (46px)"
                      className={`inline-flex h-full items-center rounded-[3px] px-2 font-medium transition-colors ${
                        densityMode === 'comfortable'
                          ? 'bg-[#1D1F24] text-[#EDEDEF] shadow-sm'
                          : 'text-[#8A8F98] hover:text-[#EDEDEF]'
                      }`}
                    >
                      Comfortable
                    </button>
                    <button
                      type="button"
                      onClick={() => setDensityMode('compact')}
                      title="Compact row density (36px)"
                      className={`inline-flex h-full items-center rounded-[3px] px-2 font-medium transition-colors ${
                        densityMode === 'compact'
                          ? 'bg-[#1D1F24] text-[#EDEDEF] shadow-sm'
                          : 'text-[#8A8F98] hover:text-[#EDEDEF]'
                      }`}
                    >
                      Compact
                    </button>
                  </div>
                ) : null}

                {/* Sorting Dropdown */}
                <CustomSelect<SortOption>
                  ariaLabel="Sort monitors"
                  size="sm"
                  className="w-[145px]"
                  value={sortBy}
                  options={SORT_OPTIONS}
                  onChange={setSortBy}
                />

                {/* Grouping Dropdown */}
                <CustomSelect<GroupingMode>
                  ariaLabel="Grouping mode"
                  size="sm"
                  className="w-[140px]"
                  value={groupingMode}
                  options={GROUPING_OPTIONS}
                  onChange={setGroupingMode}
                />

                {viewMode === 'list' ? (
                  <div className="hidden items-center gap-5 text-[12px] text-[#62666D] lg:flex">
                    <span>30d availability</span>
                    <span className="w-[60px] text-right">Latency</span>
                    <span className="w-4" />
                  </div>
                ) : null}
              </div>
            </div>

            {/* Monitor List */}
            <div className="flex-1 overflow-y-auto">
              {datasetPreset === 'loading' ? (
                <div>
                  {SKELETON_ROW_KEYS.map((rowKey) => (
                    <div
                      key={rowKey}
                      className="flex h-[46px] items-center justify-between border-b border-white/[0.05] px-6"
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
                      Create an HTTP, TCP, DNS, SSL, or heartbeat monitor, or
                      load the sample infrastructure dataset.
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
                      onClick={() => openNewMonitorForm()}
                      className="h-9 rounded-[6px] bg-[#EDEDEF] px-4 text-[13px] font-medium text-[#08090A]"
                    >
                      New monitor
                    </button>
                  </div>
                </div>
              ) : filteredMonitors.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <div className="text-[14px] text-[#8A8F98]">
                    No endpoints match the current filter.
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setHealthFilter('all');
                      setSelectedProjectFilter(null);
                      setQuery('');
                    }}
                    className="h-8 rounded-[6px] border border-white/[0.08] bg-[#0F1012] px-3.5 text-[13px] text-[#EDEDEF]"
                  >
                    Clear filters
                  </button>
                </div>
              ) : groupingMode === 'flat' ? (
                viewMode === 'grid' ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5 p-6">
                    {filteredMonitors.map((monitor) => (
                      <MonitorCard
                        key={monitor.key}
                        monitor={monitor}
                        isSelected={monitor.key === selectedMonitorKey}
                        isChecked={selectedMonitorKeys.has(monitor.key)}
                        isFlashed={flashedKeys.has(monitor.key)}
                        onSelect={(key) =>
                          setSelectedMonitorKey(
                            key === selectedMonitorKey ? null : key,
                          )
                        }
                        onToggleCheck={handleToggleCheck}
                        onRunCheck={runCheckNow}
                        onContextMenu={handleRowContextMenu}
                      />
                    ))}
                  </div>
                ) : (
                  <div role="listbox" aria-label="Monitors list">
                    {filteredMonitors.map((monitor) => (
                      <MonitorRow
                        key={monitor.key}
                        monitor={monitor}
                        density={densityMode}
                        isSelected={monitor.key === selectedMonitorKey}
                        isChecked={selectedMonitorKeys.has(monitor.key)}
                        isFlashed={flashedKeys.has(monitor.key)}
                        showProjectBadge
                        onSelect={(key) =>
                          setSelectedMonitorKey(
                            key === selectedMonitorKey ? null : key,
                          )
                        }
                        onToggleCheck={handleToggleCheck}
                        onContextMenu={handleRowContextMenu}
                      />
                    ))}
                  </div>
                )
              ) : (
                <div role="listbox" aria-label="Grouped monitors list">
                  {groupedSections.map((section) => {
                    const isCollapsed = collapsedSections.has(
                      section.sectionName,
                    );
                    return (
                      <div key={section.sectionName}>
                        {/* Collapsible Project / Layer Header */}
                        <div className="group flex h-10 items-center justify-between border-b border-white/[0.06] bg-[#0F1012]/75 px-6">
                          <button
                            type="button"
                            onClick={() => toggleSection(section.sectionName)}
                            onContextMenu={(event) => {
                              event.preventDefault();
                              const items: ContextMenuEntry[] = [
                                {
                                  id: 'toggle-collapse',
                                  label: isCollapsed
                                    ? 'Expand group'
                                    : 'Collapse group',
                                  icon: isCollapsed
                                    ? ChevronRight
                                    : ChevronDown,
                                  onSelect: () =>
                                    toggleSection(section.sectionName),
                                },
                                {
                                  id: 'run-group',
                                  label: `Run checks on ${section.items.length} endpoints`,
                                  icon: Play,
                                  onSelect: () => {
                                    for (const m of section.items) {
                                      runCheckNow(m.key);
                                    }
                                    pushToast(
                                      'info',
                                      `Executed checks across ${section.items.length} endpoints in "${section.sectionName}".`,
                                    );
                                  },
                                },
                              ];
                              if (groupingMode === 'project') {
                                items.push(
                                  {
                                    id: 'add-path',
                                    label: 'Add monitored path to project...',
                                    icon: Plus,
                                    onSelect: () =>
                                      openNewMonitorForm(section.sectionName),
                                  },
                                  {
                                    id: 'filter-proj',
                                    label:
                                      selectedProjectFilter ===
                                      section.sectionName
                                        ? 'Show all projects'
                                        : 'Filter by this project',
                                    icon: Filter,
                                    onSelect: () =>
                                      setSelectedProjectFilter(
                                        selectedProjectFilter ===
                                          section.sectionName
                                          ? null
                                          : section.sectionName,
                                      ),
                                  },
                                );
                              }
                              setContextMenu({
                                x: event.clientX,
                                y: event.clientY,
                                title: section.sectionName,
                                items,
                              });
                            }}
                            className="flex h-full flex-1 items-center gap-2.5 text-left"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-4 w-4 text-[#62666D]" />
                            ) : (
                              <ChevronDown className="h-4 w-4 text-[#62666D]" />
                            )}
                            <StatusDot state={section.state} />
                            <span className="text-[13.5px] font-semibold text-[#EDEDEF]">
                              {section.sectionName}
                            </span>
                            <span className="font-mono-tabular text-[12px] text-[#62666D]">
                              {section.items.length}{' '}
                              {section.items.length === 1
                                ? 'endpoint'
                                : 'endpoints'}
                            </span>
                          </button>

                          <div className="flex items-center gap-4">
                            {groupingMode === 'project' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  openNewMonitorForm(section.sectionName)
                                }
                                className="inline-flex h-6 items-center gap-1 rounded-[4px] px-2 text-[12px] text-[#8A8F98] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-white/[0.05] hover:text-[#EDEDEF]"
                              >
                                <Plus className="h-3 w-3" />
                                <span>Add path</span>
                              </button>
                            ) : null}

                            <span className="font-mono-tabular text-[12.5px] text-[#8A8F98]">
                              {formatUptimePct(section.sectionUptimePct)}
                            </span>
                          </div>
                        </div>

                        {!isCollapsed ? (
                          viewMode === 'grid' ? (
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3.5 p-6 pt-3">
                              {section.items.map((monitor) => (
                                <MonitorCard
                                  key={monitor.key}
                                  monitor={monitor}
                                  isSelected={
                                    monitor.key === selectedMonitorKey
                                  }
                                  isChecked={selectedMonitorKeys.has(
                                    monitor.key,
                                  )}
                                  isFlashed={flashedKeys.has(monitor.key)}
                                  onSelect={(key) =>
                                    setSelectedMonitorKey(
                                      key === selectedMonitorKey ? null : key,
                                    )
                                  }
                                  onToggleCheck={handleToggleCheck}
                                  onRunCheck={runCheckNow}
                                  onContextMenu={handleRowContextMenu}
                                />
                              ))}
                            </div>
                          ) : (
                            section.items.map((monitor) => (
                              <MonitorRow
                                key={monitor.key}
                                monitor={monitor}
                                density={densityMode}
                                isSelected={monitor.key === selectedMonitorKey}
                                isChecked={selectedMonitorKeys.has(monitor.key)}
                                isFlashed={flashedKeys.has(monitor.key)}
                                showProjectBadge={groupingMode !== 'project'}
                                onSelect={(key) =>
                                  setSelectedMonitorKey(
                                    key === selectedMonitorKey ? null : key,
                                  )
                                }
                                onToggleCheck={handleToggleCheck}
                                onContextMenu={handleRowContextMenu}
                              />
                            ))
                          )
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Docked Right-Side Inspector */}
          {selectedMonitor !== null ? (
            <MonitorInspector
              monitor={selectedMonitor}
              activeSection={inspectorSection}
              onSectionChange={setInspectorSection}
              onClose={() => setSelectedMonitorKey(null)}
            />
          ) : null}
        </>
      )}

      <ContextMenuOverlay
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
      />

      {comparisonPair === null ? (
        <BatchActionsBar
          onCompare={(pair) => {
            setComparePair(pair);
            clearMonitorSelection();
          }}
        />
      ) : null}
    </div>
  );
}
