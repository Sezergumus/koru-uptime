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
import { useNavigate } from 'react-router';
import { BatchActionsBar } from './batch-actions-bar.tsx';
import {
  type ContextMenuEntry,
  ContextMenuOverlay,
  type ContextMenuState,
} from './context-menu.tsx';
import { CustomSelect, type SelectOption } from './custom-select.tsx';
import { DisplayMenu, DisplayMenuField } from './display-menu.tsx';
import {
  computeTimeWeightedUptimePct,
  formatUptimePct,
  toKoruCheckCommand,
  toKoruYamlSnippet,
} from './formatters.ts';
import { MonitorCard } from './monitor-card.tsx';
import {
  type InspectorSection,
  MonitorInspector,
} from './monitor-inspector.tsx';
import { MonitorRow } from './monitor-row.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import {
  SegmentedControl,
  type SegmentedOption,
} from './segmented-control.tsx';
import { StatusDot } from './status-dot.tsx';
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
type DensityValue = 'comfortable' | 'compact';

const VIEW_MODE_OPTIONS: readonly SegmentedOption<ViewMode>[] = [
  {
    value: 'list',
    label: <List className="h-3.5 w-3.5" />,
    title: 'List view',
    ariaLabel: 'List view',
  },
  {
    value: 'grid',
    label: <LayoutGrid className="h-3.5 w-3.5" />,
    title: 'Grid tile view',
    ariaLabel: 'Grid tile view',
  },
];

const DENSITY_OPTIONS: readonly SegmentedOption<DensityValue>[] = [
  {
    value: 'comfortable',
    label: 'Comfortable',
    title: 'Comfortable row density (38px)',
  },
  {
    value: 'compact',
    label: 'Compact',
    title: 'Compact row density (32px)',
  },
];

const GROUPING_OPTIONS: readonly SelectOption<GroupingMode>[] = [
  { value: 'project', label: 'Project' },
  { value: 'layer', label: 'Layer' },
  { value: 'flat', label: 'None' },
];

const SORT_OPTIONS: readonly SelectOption<SortOption>[] = [
  { value: 'default', label: 'Default' },
  { value: 'latency-desc', label: 'Slowest first' },
  { value: 'uptime-asc', label: 'Lowest uptime first' },
  { value: 'health', label: 'Issues first' },
  { value: 'name-asc', label: 'Name' },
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
    nowEpoch,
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

  const navigate = useNavigate();
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [groupingMode, setGroupingMode] = useState<GroupingMode>('project');
  const [sortBy, setSortBy] = useState<SortOption>('default');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [inspectorSection, setInspectorSection] =
    useState<InspectorSection>('overview');
  const [collapsedSections, setCollapsedSections] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [query, setQuery] = useState('');
  const [isSearchFocused, setSearchFocused] = useState(false);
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

  // Health tabs count this scope, so choosing one tab never changes the others.
  const scopedMonitors = useMemo<readonly ClientMonitor[]>(() => {
    const parsed = parseSmartQuery(query);

    return monitors.filter((m) => {
      if (
        selectedProjectFilter !== null &&
        m.project !== selectedProjectFilter
      ) {
        return false;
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
  }, [monitors, query, selectedProjectFilter]);

  const filteredMonitors = useMemo<readonly ClientMonitor[]>(() => {
    const filtered =
      healthFilter === 'issues'
        ? scopedMonitors.filter(
            (m) =>
              m.mode === 'ACTIVE' &&
              (m.health === 'DOWN' || m.health === 'DEGRADED'),
          )
        : healthFilter === 'paused'
          ? scopedMonitors.filter(
              (m) => m.mode === 'PAUSED' || m.mode === 'MAINTENANCE',
            )
          : scopedMonitors;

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
  }, [healthFilter, scopedMonitors, sortBy]);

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
      const downCount = items.filter(
        (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
      ).length;
      const degradedCount = items.filter(
        (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
      ).length;
      const allDailyBuckets = items.flatMap((m) => m.dailyRollups);
      const sectionUptimePct = computeTimeWeightedUptimePct(allDailyBuckets);

      return {
        sectionName,
        items,
        downCount,
        degradedCount,
        sectionUptimePct,
      };
    });
  }, [filteredMonitors, groupingMode]);

  const visibleOrderedMonitors = useMemo<readonly ClientMonitor[]>(() => {
    if (groupingMode === 'flat') {
      return filteredMonitors;
    }
    return groupedSections.flatMap((section) =>
      collapsedSections.has(section.sectionName) ? [] : section.items,
    );
  }, [collapsedSections, filteredMonitors, groupedSections, groupingMode]);

  const handleToggleCheck = useCallback(
    (key: string, shiftKey?: boolean) => {
      if (shiftKey) {
        const anchorKey = lastAnchorKeyRef.current ?? selectedMonitorKey;
        if (anchorKey !== null) {
          const anchorIdx = visibleOrderedMonitors.findIndex(
            (m) => m.key === anchorKey,
          );
          const targetIdx = visibleOrderedMonitors.findIndex(
            (m) => m.key === key,
          );
          if (anchorIdx >= 0 && targetIdx >= 0) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            const rangeKeys = visibleOrderedMonitors
              .slice(start, end + 1)
              .map((m) => m.key);
            addMonitorKeysToSelection(rangeKeys);
            if (lastAnchorKeyRef.current === null) {
              lastAnchorKeyRef.current = anchorKey;
            }
            return;
          }
        }
      }
      toggleSelectMonitorKey(key);
      lastAnchorKeyRef.current = key;
    },
    [
      addMonitorKeysToSelection,
      selectedMonitorKey,
      toggleSelectMonitorKey,
      visibleOrderedMonitors,
    ],
  );

  const handleSelectRow = useCallback(
    (key: string) => {
      lastAnchorKeyRef.current = key;
      setSelectedMonitorKey(key === selectedMonitorKey ? null : key);
    },
    [selectedMonitorKey, setSelectedMonitorKey],
  );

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
              navigate(
                `/compare?a=${encodeURIComponent(monitor.key)}&b=${encodeURIComponent(other.key)}`,
              );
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
      navigate,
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
        if (selectedMonitorKeys.size > 0) {
          event.preventDefault();
          lastAnchorKeyRef.current = null;
          clearMonitorSelection();
          return;
        }
        if (selectedMonitorKey !== null) {
          event.preventDefault();
          setSelectedMonitorKey(null);
          return;
        }
      }

      if (visibleOrderedMonitors.length === 0) {
        return;
      }

      const currentIndex = visibleOrderedMonitors.findIndex(
        (m) => m.key === selectedMonitorKey,
      );

      if (event.key.toLowerCase() === 'j' || event.key === 'ArrowDown') {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0
            ? 0
            : Math.min(visibleOrderedMonitors.length - 1, currentIndex + 1);
        const next = visibleOrderedMonitors[nextIndex];
        if (next) {
          lastAnchorKeyRef.current = next.key;
          setSelectedMonitorKey(next.key);
        }
        return;
      }

      if (event.key.toLowerCase() === 'k' || event.key === 'ArrowUp') {
        event.preventDefault();
        const prevIndex = currentIndex <= 0 ? 0 : Math.max(0, currentIndex - 1);
        const prev = visibleOrderedMonitors[prevIndex];
        if (prev) {
          lastAnchorKeyRef.current = prev.key;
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
    editingMonitor,
    isCommandPaletteOpen,
    isNewMonitorOpen,
    isShortcutsOpen,
    openEditMonitorForm,
    runCheckNow,
    selectedMonitorKey,
    selectedMonitorKeys,
    setSelectedMonitorKey,
    togglePauseMonitor,
    visibleOrderedMonitors,
  ]);

  const downCount = scopedMonitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
  ).length;
  const degradedCount = scopedMonitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
  ).length;
  const issueCount = downCount + degradedCount;
  const pausedCount = scopedMonitors.filter(
    (m) => m.mode === 'PAUSED' || m.mode === 'MAINTENANCE',
  ).length;

  const healthFilterOptions = useMemo<readonly SegmentedOption<HealthFilter>[]>(
    () => [
      { value: 'all', label: 'All', count: scopedMonitors.length },
      { value: 'issues', label: 'Issues', count: issueCount },
      { value: 'paused', label: 'Paused', count: pausedCount },
    ],
    [scopedMonitors.length, issueCount, pausedCount],
  );

  const activeTokens = query.trim().split(/\s+/).filter(Boolean);
  const toggleToken = (token: string) => {
    const remaining = activeTokens.filter((t) => t.toLowerCase() !== token);
    setQuery(
      remaining.length < activeTokens.length
        ? remaining.join(' ')
        : `${[...activeTokens, token].join(' ')} `,
    );
    searchInputRef.current?.focus();
  };

  const toggleSort = (option: SortOption) =>
    setSortBy((prev) => (prev === option ? 'default' : option));

  const isDisplayCustomized =
    densityMode !== 'comfortable' ||
    groupingMode !== 'project' ||
    sortBy !== 'default';
  const isSelectionActive = selectedMonitorKeys.size > 0;

  return (
    <div className="relative flex min-w-0 flex-1 overflow-hidden">
      <div className="monitor-pane relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Page Header */}
        <div className="flex h-14 shrink-0 items-center justify-between gap-4 px-5">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="heading-display truncate text-[16px] font-semibold text-[#EDEDEF]">
              {selectedProjectFilter ?? 'Monitors'}
            </h1>
            {selectedProjectFilter !== null ? (
              <button
                type="button"
                onClick={() => setSelectedProjectFilter(null)}
                className="pressable inline-flex h-6 shrink-0 items-center gap-1 rounded-[4px] border border-white/[0.08] px-2 text-[12px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
              >
                <span>All projects</span>
                <X className="h-3 w-3" />
              </button>
            ) : null}
            <div className="hidden shrink-0 items-center gap-3 text-[12px] text-[#8A8F98] @min-[600px]:flex">
              {downCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-[#EF4444]">
                  <StatusDot state="DOWN" />
                  {downCount} down
                </span>
              ) : null}
              {degradedCount > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-[#F59E0B]">
                  <StatusDot state="DEGRADED" />
                  {degradedCount} degraded
                </span>
              ) : null}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: focus boundary for the input and its suggestions */}
            <div
              className="relative flex items-center"
              onFocus={() => setSearchFocused(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setSearchFocused(false);
                }
              }}
            >
              <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#7A8089]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Filter monitors"
                placeholder="Filter"
                className="h-8 w-[130px] rounded-[5px] border border-white/[0.08] bg-[#0F1012] pr-7 pl-8 text-[13px] text-[#EDEDEF] placeholder:text-[#7A8089] focus:border-white/20 focus:outline-none @min-[600px]:w-[240px]"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear filter"
                  className="pressable absolute right-2 text-[#7A8089] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 font-mono-tabular text-[11px] text-[#7A8089]">
                  /
                </kbd>
              )}
              {isSearchFocused ? (
                <div className="surface-popover surface-elevated-glass absolute top-full right-0 z-40 mt-1.5 w-[240px] origin-top rounded-[6px] border border-white/[0.1] p-2">
                  <div className="mb-1.5 px-0.5 text-[11px] text-[#7A8089]">
                    Filter by
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {QUICK_SMART_TOKENS.map((token) => {
                      const isActive = activeTokens.some(
                        (t) => t.toLowerCase() === token,
                      );
                      return (
                        <button
                          key={token}
                          type="button"
                          aria-pressed={isActive}
                          onClick={() => toggleToken(token)}
                          className={`pressable inline-flex h-6 items-center rounded-[4px] border px-1.5 font-mono text-[11px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                            isActive
                              ? 'border-white/30 bg-white/10 text-[#EDEDEF]'
                              : 'border-white/[0.08] text-[#8A8F98] hover:border-white/20 hover:text-[#EDEDEF]'
                          }`}
                        >
                          {token}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => openNewMonitorForm()}
              title="New monitor (N)"
              aria-label="New monitor"
              className="btn-tactile inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-[#EDEDEF] px-2.5 text-[13px] font-medium whitespace-nowrap text-[#08090A] hover:opacity-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden @min-[600px]:inline">New monitor</span>
            </button>
          </div>
        </div>

        {/* Health tabs + view controls */}
        <div className="flex h-10 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-5 pb-2">
          <SegmentedControl<HealthFilter>
            ariaLabel="Health filter"
            size="sm"
            value={healthFilter}
            options={healthFilterOptions}
            onChange={setHealthFilter}
          />

          <div className="flex items-center gap-2">
            <SegmentedControl<ViewMode>
              ariaLabel="View mode"
              size="sm"
              value={viewMode}
              options={VIEW_MODE_OPTIONS}
              onChange={setViewMode}
            />
            <DisplayMenu
              isCustomized={isDisplayCustomized}
              onReset={() => {
                setDensityMode('comfortable');
                setGroupingMode('project');
                setSortBy('default');
              }}
            >
              <DisplayMenuField label="Group by">
                <CustomSelect<GroupingMode>
                  ariaLabel="Grouping mode"
                  size="sm"
                  className="w-[168px]"
                  value={groupingMode}
                  options={GROUPING_OPTIONS}
                  onChange={setGroupingMode}
                />
              </DisplayMenuField>
              <DisplayMenuField label="Sort by">
                <CustomSelect<SortOption>
                  ariaLabel="Sort monitors"
                  size="sm"
                  className="w-[168px]"
                  value={sortBy}
                  options={SORT_OPTIONS}
                  onChange={setSortBy}
                />
              </DisplayMenuField>
              {viewMode === 'list' ? (
                <DisplayMenuField label="Density">
                  <SegmentedControl<DensityValue>
                    ariaLabel="Row density"
                    size="sm"
                    value={densityMode}
                    options={DENSITY_OPTIONS}
                    onChange={setDensityMode}
                  />
                </DisplayMenuField>
              ) : null}
            </DisplayMenu>
          </div>
        </div>

        {viewMode === 'list' && filteredMonitors.length > 0 ? (
          <div className="monitor-columns h-7 shrink-0 border-b border-white/[0.06] px-5 text-[11px] text-[#7A8089]">
            <span />
            <span />
            <span>Name</span>
            <span className="monitor-col-type">Type</span>
            <span className="monitor-col-target">Target</span>
            <span className="monitor-col-history">Last 30 days</span>
            <button
              type="button"
              title="90-day uptime. Sort lowest first"
              aria-pressed={sortBy === 'uptime-asc'}
              onClick={() => toggleSort('uptime-asc')}
              className={`rounded-[3px] text-right hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                sortBy === 'uptime-asc' ? 'text-[#EDEDEF]' : ''
              }`}
            >
              90d{sortBy === 'uptime-asc' ? ' ↑' : ''}
            </button>
            <button
              type="button"
              title="Latest latency. Sort slowest first"
              aria-pressed={sortBy === 'latency-desc'}
              onClick={() => toggleSort('latency-desc')}
              className={`rounded-[3px] text-right whitespace-nowrap hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                sortBy === 'latency-desc' ? 'text-[#EDEDEF]' : ''
              }`}
            >
              Latency{sortBy === 'latency-desc' ? ' ↓' : ''}
            </button>
          </div>
        ) : null}

        {/* Monitor List */}
        <div
          className={`flex-1 overflow-y-auto ${
            selectedMonitorKeys.size > 0 ? 'pb-20' : ''
          }`}
        >
          {datasetPreset === 'loading' ? (
            <div>
              {SKELETON_ROW_KEYS.map((rowKey) => (
                <div
                  key={rowKey}
                  className="flex h-[38px] items-center justify-between border-b border-white/[0.04] px-5"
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
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5 px-5 py-3">
                {filteredMonitors.map((monitor) => (
                  <MonitorCard
                    key={monitor.key}
                    monitor={monitor}
                    isSelected={monitor.key === selectedMonitorKey}
                    isChecked={selectedMonitorKeys.has(monitor.key)}
                    isFlashed={flashedKeys.has(monitor.key)}
                    onSelect={handleSelectRow}
                    onToggleCheck={handleToggleCheck}
                    isSelectionActive={isSelectionActive}
                    showProject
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
                    nowEpoch={nowEpoch}
                    isSelectionActive={isSelectionActive}
                    density={densityMode}
                    isSelected={monitor.key === selectedMonitorKey}
                    isChecked={selectedMonitorKeys.has(monitor.key)}
                    isFlashed={flashedKeys.has(monitor.key)}
                    showProjectBadge
                    onSelect={handleSelectRow}
                    onToggleCheck={handleToggleCheck}
                    onContextMenu={handleRowContextMenu}
                  />
                ))}
              </div>
            )
          ) : (
            <div role="listbox" aria-label="Grouped monitors list">
              {groupedSections.map((section) => {
                const isCollapsed = collapsedSections.has(section.sectionName);
                return (
                  <div key={section.sectionName}>
                    {/* Collapsible Sticky Project / Layer Header */}
                    <div className="group sticky top-0 z-10 flex h-9 items-center justify-between gap-3 border-b border-white/[0.04] bg-[#0F1012] px-5">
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
                              icon: isCollapsed ? ChevronRight : ChevronDown,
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
                                  selectedProjectFilter === section.sectionName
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
                        className="flex h-full min-w-0 flex-1 items-center gap-3.5 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-4 w-4 shrink-0 text-[#7A8089]" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#7A8089]" />
                        )}
                        <span className="flex min-w-0 items-baseline gap-2">
                          <span className="truncate text-[13px] font-medium text-[#EDEDEF]">
                            {section.sectionName}
                          </span>
                          <span className="font-mono-tabular text-[12px] text-[#7A8089]">
                            {section.items.length}
                          </span>
                          {section.downCount > 0 ? (
                            <span className="shrink-0 text-[12px] text-[#EF4444]">
                              {section.downCount} down
                            </span>
                          ) : null}
                          {section.degradedCount > 0 ? (
                            <span className="shrink-0 text-[12px] text-[#F59E0B]">
                              {section.degradedCount} degraded
                            </span>
                          ) : null}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-3">
                        {groupingMode === 'project' ? (
                          <button
                            type="button"
                            onClick={() =>
                              openNewMonitorForm(section.sectionName)
                            }
                            className="hover-reveal pressable inline-flex h-6 items-center gap-1 rounded-[4px] px-2 text-[12px] text-[#8A8F98] hover:bg-white/[0.05] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
                          >
                            <Plus className="h-3 w-3" />
                            <span>Add path</span>
                          </button>
                        ) : null}

                        <span
                          title="90-day uptime across this group"
                          className={`font-mono-tabular text-[12px] text-[#7A8089] ${
                            viewMode === 'list' ? 'monitor-group-uptime' : ''
                          }`}
                        >
                          {formatUptimePct(section.sectionUptimePct)}
                        </span>
                      </div>
                    </div>

                    {!isCollapsed ? (
                      viewMode === 'grid' ? (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5 px-5 py-3">
                          {section.items.map((monitor) => (
                            <MonitorCard
                              key={monitor.key}
                              monitor={monitor}
                              isSelected={monitor.key === selectedMonitorKey}
                              isChecked={selectedMonitorKeys.has(monitor.key)}
                              isFlashed={flashedKeys.has(monitor.key)}
                              onSelect={handleSelectRow}
                              onToggleCheck={handleToggleCheck}
                              isSelectionActive={isSelectionActive}
                              showProject={groupingMode !== 'project'}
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
                            nowEpoch={nowEpoch}
                            isSelectionActive={isSelectionActive}
                            density={densityMode}
                            isSelected={monitor.key === selectedMonitorKey}
                            isChecked={selectedMonitorKeys.has(monitor.key)}
                            isFlashed={flashedKeys.has(monitor.key)}
                            showProjectBadge={groupingMode !== 'project'}
                            onSelect={handleSelectRow}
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

        <BatchActionsBar
          onCompare={(pair) => {
            clearMonitorSelection();
            navigate(
              `/compare?a=${encodeURIComponent(pair[0])}&b=${encodeURIComponent(pair[1])}`,
            );
          }}
        />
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

      <ContextMenuOverlay
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
