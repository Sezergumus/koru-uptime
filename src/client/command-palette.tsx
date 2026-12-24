// Renders the Cmd/Ctrl+K command palette with section headers, project filters, and keyboard footer.
import {
  Activity,
  AlertTriangle,
  Copy,
  Database,
  FolderGit2,
  Globe,
  LayoutDashboard,
  Maximize2,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Settings,
  Wrench,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toKoruYamlSnippet } from './formatters.ts';
import { useMonitorStore } from './monitor-store.tsx';
import { resolveVisualState, StatusDot } from './status-dot.tsx';

type PaletteItem = {
  readonly id: string;
  readonly section: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly shortcut?: string;
  readonly icon: React.ComponentType<{ className?: string }>;
  readonly dotState?: ReturnType<typeof resolveVisualState>;
  readonly onSelect: () => void;
};

export function CommandPalette() {
  const {
    monitors,
    selectedMonitor,
    isCommandPaletteOpen,
    liveStreamEnabled,
    demoMode,
    setCommandPaletteOpen,
    setSelectedMonitorKey,
    setSelectedProjectFilter,
    openNewMonitorForm,
    runCheckNow,
    togglePauseMonitor,
    toggleMaintenanceMonitor,
    simulateOutageTransition,
    setDatasetPreset,
    backendMode,
    simulateRecovery,
    simulateOutage,
    setLiveStreamEnabled,
    setDemoMode,
  } = useMonitorStore();

  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const projects = useMemo(() => {
    const unique = new Set<string>();
    for (const m of monitors) {
      if (m.mode !== 'ARCHIVED') {
        unique.add(m.project);
      }
    }
    return Array.from(unique);
  }, [monitors]);

  useEffect(() => {
    if (isCommandPaletteOpen) {
      previousFocusRef.current = document.activeElement as HTMLElement | null;
      setQuery('');
      setActiveIndex(0);
      window.requestAnimationFrame(() => inputRef.current?.focus());
      return () => {
        previousFocusRef.current?.focus();
      };
    }
  }, [isCommandPaletteOpen]);

  const items = useMemo<readonly PaletteItem[]>(() => {
    const list: PaletteItem[] = [];

    if (selectedMonitor) {
      list.push(
        {
          id: `act-run-${selectedMonitor.key}`,
          section: `Selected Monitor · ${selectedMonitor.name}`,
          label: `Run check now on ${selectedMonitor.name}`,
          subtitle: selectedMonitor.key,
          shortcut: 'R',
          icon: Play,
          onSelect: () => {
            runCheckNow(selectedMonitor.key);
            setCommandPaletteOpen(false);
          },
        },
        {
          id: `act-pause-${selectedMonitor.key}`,
          section: `Selected Monitor · ${selectedMonitor.name}`,
          label:
            selectedMonitor.mode === 'PAUSED'
              ? `Resume ${selectedMonitor.name}`
              : `Pause ${selectedMonitor.name}`,
          subtitle:
            selectedMonitor.source === 'yaml' ? 'koru.yml owned' : 'ui-owned',
          shortcut: 'P',
          icon: Pause,
          onSelect: () => {
            togglePauseMonitor(selectedMonitor.key);
            setCommandPaletteOpen(false);
          },
        },
        {
          id: `act-maint-${selectedMonitor.key}`,
          section: `Selected Monitor · ${selectedMonitor.name}`,
          label:
            selectedMonitor.mode === 'MAINTENANCE'
              ? `Exit maintenance for ${selectedMonitor.name}`
              : `Enter maintenance mode for ${selectedMonitor.name}`,
          icon: Wrench,
          onSelect: () => {
            toggleMaintenanceMonitor(selectedMonitor.key);
            setCommandPaletteOpen(false);
          },
        },
        {
          id: `act-sim-${selectedMonitor.key}`,
          section: `Selected Monitor · ${selectedMonitor.name}`,
          label:
            selectedMonitor.health === 'DOWN'
              ? `Simulate recovery (DOWN → UP) for ${selectedMonitor.name}`
              : `Simulate confirmed outage (UP → DOWN) for ${selectedMonitor.name}`,
          icon: Zap,
          onSelect: () => {
            simulateOutageTransition(selectedMonitor.key);
            setCommandPaletteOpen(false);
          },
        },
        {
          id: `act-copy-yaml-${selectedMonitor.key}`,
          section: `Selected Monitor · ${selectedMonitor.name}`,
          label: `Copy koru.yml snippet for ${selectedMonitor.name}`,
          icon: Copy,
          onSelect: () => {
            void navigator.clipboard?.writeText(
              toKoruYamlSnippet(selectedMonitor),
            );
            setCommandPaletteOpen(false);
          },
        },
      );
    }

    list.push(
      {
        id: 'nav-new-monitor',
        section: 'Actions & Navigation',
        label: 'Create new UI-owned monitor',
        shortcut: 'N',
        icon: Plus,
        onSelect: () => {
          setCommandPaletteOpen(false);
          openNewMonitorForm();
        },
      },
      {
        id: 'nav-overview',
        section: 'Actions & Navigation',
        label: 'Go to Overview',
        shortcut: 'G O',
        icon: LayoutDashboard,
        onSelect: () => {
          navigate('/');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'nav-wall-display',
        section: 'Actions & Navigation',
        label: 'Open wall display',
        shortcut: 'F',
        icon: Maximize2,
        onSelect: () => {
          navigate('/', { state: { wall: true } });
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'nav-monitors',
        section: 'Actions & Navigation',
        label: 'Go to All Monitors',
        shortcut: 'G M',
        icon: Activity,
        onSelect: () => {
          setSelectedProjectFilter(null);
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'nav-incidents',
        section: 'Actions & Navigation',
        label: 'Go to Incidents',
        shortcut: 'G I',
        icon: AlertTriangle,
        onSelect: () => {
          navigate('/incidents');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'nav-settings',
        section: 'Actions & Navigation',
        label: 'Go to Settings & Engine Telemetry',
        shortcut: 'G S',
        icon: Settings,
        onSelect: () => {
          navigate('/settings');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'nav-public-status',
        section: 'Actions & Navigation',
        label: 'Go to Sanitized Public /status Page',
        shortcut: 'G P',
        icon: Globe,
        onSelect: () => {
          navigate('/status');
          setCommandPaletteOpen(false);
        },
      },
    );

    for (const proj of projects) {
      const count = monitors.filter((m) => m.project === proj).length;
      list.push({
        id: `proj-${proj}`,
        section: 'Projects',
        label: `Filter project: ${proj}`,
        subtitle: `${count} monitored paths`,
        icon: FolderGit2,
        onSelect: () => {
          setSelectedProjectFilter(proj);
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      });
    }

    list.push(
      {
        id: 'env-toggle-sse',
        section: 'Simulation & Datasets',
        label: liveStreamEnabled
          ? 'Pause simulated SSE check stream'
          : 'Resume simulated SSE check stream',
        icon: Radio,
        onSelect: () => {
          setLiveStreamEnabled(!liveStreamEnabled);
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'env-toggle-demo',
        section: 'Simulation & Datasets',
        label: demoMode
          ? 'Disable DEMO_MODE (restore mutations)'
          : 'Enable DEMO_MODE (reject mutations with 403)',
        icon: Database,
        onSelect: () => {
          setDemoMode(!demoMode);
          setCommandPaletteOpen(false);
        },
      },
      ...(backendMode === 'preview'
        ? [
            {
              id: 'env-simulate-recovery',
              section: 'Simulation & Datasets',
              label: 'Simulate recovery of every monitor',
              icon: Database,
              onSelect: () => {
                simulateRecovery();
                navigate('/');
                setCommandPaletteOpen(false);
              },
            },
            {
              id: 'env-simulate-outage',
              section: 'Simulation & Datasets',
              label: 'Simulate outage (restore sample issues)',
              icon: Database,
              onSelect: () => {
                simulateOutage();
                navigate('/');
                setCommandPaletteOpen(false);
              },
            },
          ]
        : []),
      {
        id: 'env-preset-default',
        section: 'Simulation & Datasets',
        label: 'Load Default Dataset (18 monitors)',
        icon: Database,
        onSelect: () => {
          setDatasetPreset('default');
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'env-preset-220',
        section: 'Simulation & Datasets',
        label: 'Load Scale Dataset (220 monitors · 90d history)',
        icon: Database,
        onSelect: () => {
          setDatasetPreset('scale-220');
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      },
      {
        id: 'env-preset-empty',
        section: 'Simulation & Datasets',
        label: 'Preview First-Run Empty State',
        icon: Database,
        onSelect: () => {
          setDatasetPreset('empty');
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      },
    );

    for (const m of monitors.slice(0, 40)) {
      list.push({
        id: `mon-${m.key}`,
        section: 'Monitors',
        label: m.name,
        subtitle: `${m.project} · ${m.config.type} · ${m.key}`,
        icon: Activity,
        dotState: resolveVisualState(m.health, m.mode),
        onSelect: () => {
          setSelectedMonitorKey(m.key);
          navigate('/monitors');
          setCommandPaletteOpen(false);
        },
      });
    }

    const q = query.trim().toLowerCase();
    if (!q) {
      return list;
    }
    return list.filter((item) =>
      `${item.label} ${item.subtitle ?? ''} ${item.section}`
        .toLowerCase()
        .includes(q),
    );
  }, [
    backendMode,
    demoMode,
    liveStreamEnabled,
    monitors,
    navigate,
    openNewMonitorForm,
    projects,
    query,
    runCheckNow,
    selectedMonitor,
    setCommandPaletteOpen,
    setDatasetPreset,
    setDemoMode,
    setLiveStreamEnabled,
    setSelectedProjectFilter,
    setSelectedMonitorKey,
    simulateOutage,
    simulateOutageTransition,
    simulateRecovery,
    toggleMaintenanceMonitor,
    togglePauseMonitor,
  ]);

  const clampedIndex = Math.min(
    Math.max(0, activeIndex),
    Math.max(0, items.length - 1),
  );

  useEffect(() => {
    if (isCommandPaletteOpen) {
      itemRefs.current[clampedIndex]?.scrollIntoView({ block: 'nearest' });
    }
  }, [clampedIndex, isCommandPaletteOpen]);

  if (!isCommandPaletteOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]">
      <button
        type="button"
        aria-label="Close command palette"
        onClick={() => setCommandPaletteOpen(false)}
        className="fixed inset-0 bg-black/65 backdrop-blur-[1px]"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="surface-elevated-glass relative z-10 w-full max-w-[580px] overflow-hidden rounded-[8px] border border-white/[0.1] text-[#EDEDEF]"
      >
        <div className="flex h-11 items-center border-b border-white/[0.06] px-3.5">
          <Search className="mr-2.5 h-4 w-4 text-[#7A8089]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setCommandPaletteOpen(false);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) =>
                  items.length === 0 ? 0 : (prev + 1) % items.length,
                );
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) =>
                  items.length === 0
                    ? 0
                    : (prev - 1 + items.length) % items.length,
                );
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const chosen = items[clampedIndex];
                if (chosen) {
                  chosen.onSelect();
                }
              }
            }}
            placeholder="Type a command, project, or endpoint name..."
            className="h-full flex-1 bg-transparent text-[13.5px] text-[#EDEDEF] placeholder:text-[#7A8089] focus:outline-none"
          />
          <kbd className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#7A8089]">
            ESC
          </kbd>
        </div>

        <div className="scroll-edge-bottom max-h-[380px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-8 text-center text-[12.5px] text-[#7A8089]">
              No matching commands, projects, or monitors.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === clampedIndex;
              const prevSection = idx > 0 ? items[idx - 1]?.section : null;
              const showSectionHeader = item.section !== prevSection;

              return (
                <div key={item.id}>
                  {showSectionHeader ? (
                    <div className="text-micro px-2.5 pt-2.5 pb-1 text-[11px] font-medium text-[#7A8089] uppercase">
                      {item.section}
                    </div>
                  ) : null}
                  <button
                    ref={(el) => {
                      itemRefs.current[idx] = el;
                    }}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`pressable flex h-8 w-full items-center justify-between rounded-[4px] px-2.5 text-left text-[12.5px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                      isSelected
                        ? 'bg-white/[0.08] text-[#EDEDEF]'
                        : 'text-[#8A8F98] hover:bg-white/[0.05] hover:text-[#EDEDEF]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {item.dotState !== undefined ? (
                        <StatusDot state={item.dotState} />
                      ) : (
                        <Icon className="h-3.5 w-3.5 shrink-0 text-[#7A8089]" />
                      )}
                      <span className="truncate font-medium text-[#EDEDEF]">
                        {item.label}
                      </span>
                      {item.subtitle ? (
                        <span className="truncate font-mono-tabular text-[11px] text-[#7A8089]">
                          {item.subtitle}
                        </span>
                      ) : null}
                    </div>
                    {item.shortcut ? (
                      <kbd className="ml-2 shrink-0 rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#8A8F98]">
                        {item.shortcut}
                      </kbd>
                    ) : null}
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="flex items-center justify-between border-t border-white/[0.06] bg-[#0B0C0E]/85 px-3.5 py-2 text-[11.5px] text-[#7A8089]">
          <span>
            <kbd className="font-mono-tabular text-[#8A8F98]">↑↓</kbd> navigate
            · <kbd className="font-mono-tabular text-[#8A8F98]">↵</kbd> select ·{' '}
            <kbd className="font-mono-tabular text-[#8A8F98]">esc</kbd> close
          </span>
          <span className="font-mono-tabular">{items.length} results</span>
        </div>
      </div>
    </div>
  );
}
