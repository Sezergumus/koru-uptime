// Renders the Monitors view with collapsible project grouping, custom dropdowns, and right-click context menus.
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  Filter,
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
import { MonitorInspector } from './monitor-inspector.tsx';
import { MonitorRow } from './monitor-row.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot, type VisualState } from './status-dot.tsx';
import type { ClientMonitor } from './types.ts';

type HealthFilter = 'all' | 'issues' | 'paused';
type GroupingMode = 'project' | 'layer' | 'flat';

const GROUPING_OPTIONS: readonly SelectOption<GroupingMode>[] = [
  { value: 'project', label: 'Group: By project' },
  { value: 'layer', label: 'Group: By layer' },
  { value: 'flat', label: 'Group: Flat list' },
];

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
    selectedProjectFilter,
    selectedMonitorKey,
    selectedMonitor,
    flashedKeys,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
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
  const [collapsedSections, setCollapsedSections] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const [query, setQuery] = useState('');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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

  const filteredMonitors = useMemo(() => {
    const q = query.trim().toLowerCase();
    return monitors.filter((m) => {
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

      if (q.length > 0) {
        const hay =
          `${m.name} ${m.key} ${m.project} ${m.group} ${m.config.type} ${m.source}`.toLowerCase();
        if (!hay.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [healthFilter, monitors, query, selectedProjectFilter]);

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
          onSelect: () => setSelectedMonitorKey(monitor.key),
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
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#62666D]" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter endpoints or projects... (/)"
                className="h-9 w-[240px] rounded-[6px] border border-white/[0.08] bg-[#0F1012] pl-9 pr-3 text-[13px] text-[#EDEDEF] placeholder:text-[#62666D] focus:border-white/20 focus:outline-none"
              />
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

        {/* Filter Tabs + Custom Grouping Dropdown */}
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

          <div className="flex items-center gap-5">
            <CustomSelect<GroupingMode>
              ariaLabel="Grouping mode"
              size="sm"
              className="w-[152px]"
              value={groupingMode}
              options={GROUPING_OPTIONS}
              onChange={setGroupingMode}
            />

            <div className="hidden items-center gap-5 text-[12px] text-[#62666D] lg:flex">
              <span>30d availability</span>
              <span className="w-[60px] text-right">Latency</span>
              <span className="w-4" />
            </div>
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
            <div role="listbox" aria-label="Monitors list">
              {filteredMonitors.map((monitor) => (
                <MonitorRow
                  key={monitor.key}
                  monitor={monitor}
                  isSelected={monitor.key === selectedMonitorKey}
                  isFlashed={flashedKeys.has(monitor.key)}
                  showProjectBadge
                  onSelect={(key) =>
                    setSelectedMonitorKey(
                      key === selectedMonitorKey ? null : key,
                    )
                  }
                  onContextMenu={handleRowContextMenu}
                />
              ))}
            </div>
          ) : (
            <div role="listbox" aria-label="Grouped monitors list">
              {groupedSections.map((section) => {
                const isCollapsed = collapsedSections.has(section.sectionName);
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

                    {!isCollapsed
                      ? section.items.map((monitor) => (
                          <MonitorRow
                            key={monitor.key}
                            monitor={monitor}
                            isSelected={monitor.key === selectedMonitorKey}
                            isFlashed={flashedKeys.has(monitor.key)}
                            showProjectBadge={groupingMode !== 'project'}
                            onSelect={(key) =>
                              setSelectedMonitorKey(
                                key === selectedMonitorKey ? null : key,
                              )
                            }
                            onContextMenu={handleRowContextMenu}
                          />
                        ))
                      : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right-Side Inspector Drawer */}
      {selectedMonitor !== null ? (
        <MonitorInspector
          monitor={selectedMonitor}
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
