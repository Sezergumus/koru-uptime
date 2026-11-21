// Renders the obsidian sidebar, project navigation list, context menus, and inset workspace frame.
import {
  Activity,
  AlertTriangle,
  Command,
  Filter,
  FolderGit2,
  Globe,
  HelpCircle,
  LogOut,
  Play,
  Plus,
  Settings,
} from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { KORU_BRAND, type VisualState } from './brand.ts';
import { ContextMenuOverlay, type ContextMenuState } from './context-menu.tsx';
import { computeTimeWeightedUptimePct, formatUptimePct } from './formatters.ts';
import { KoruLogo, useDynamicFavicon } from './koru-logo.tsx';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';
import { ToastViewport } from './toast-viewport.tsx';

export function AppShell(props: { readonly children: ReactNode }) {
  const {
    backendMode,
    authState,
    logout,
    monitors,
    incidents,
    telemetry,
    selectedProjectFilter,
    liveStreamEnabled,
    lastProbeTicker,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
    setSelectedProjectFilter,
    setCommandPaletteOpen,
    setShortcutsOpen,
    openNewMonitorForm,
    runCheckNow,
    pushToast,
  } = useMonitorStore();

  const navigate = useNavigate();
  const location = useLocation();
  const gChordActiveRef = useRef(false);
  const gChordTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const downCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
  ).length;
  const degradedCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
  ).length;
  const openIncidentCount = incidents.filter(
    (inc) => inc.resolvedAt === null,
  ).length;

  const overallUptimePct = useMemo(() => {
    const allBuckets = monitors.flatMap((m) => m.dailyRollups);
    return computeTimeWeightedUptimePct(allBuckets);
  }, [monitors]);

  const projectSummaries = useMemo(() => {
    const map = new Map<
      string,
      { count: number; hasDown: boolean; hasDegraded: boolean }
    >();
    for (const m of monitors) {
      const current = map.get(m.project) ?? {
        count: 0,
        hasDown: false,
        hasDegraded: false,
      };
      current.count += 1;
      if (m.mode === 'ACTIVE' && m.health === 'DOWN') {
        current.hasDown = true;
      } else if (m.mode === 'ACTIVE' && m.health === 'DEGRADED') {
        current.hasDegraded = true;
      }
      map.set(m.project, current);
    }
    return Array.from(map.entries()).map(([name, info]) => {
      const state: VisualState = info.hasDown
        ? 'DOWN'
        : info.hasDegraded
          ? 'DEGRADED'
          : 'UP';
      return { name, count: info.count, state };
    });
  }, [monitors]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen(!isCommandPaletteOpen);
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable === true;

      if (
        isEditable ||
        isCommandPaletteOpen ||
        isShortcutsOpen ||
        isNewMonitorOpen ||
        editingMonitor !== null
      ) {
        return;
      }

      if (event.key === '?' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (
        event.key.toLowerCase() === 'n' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !gChordActiveRef.current
      ) {
        event.preventDefault();
        openNewMonitorForm();
        return;
      }

      if (
        event.key.toLowerCase() === 'g' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        gChordActiveRef.current = true;
        if (gChordTimerRef.current !== null) {
          window.clearTimeout(gChordTimerRef.current);
        }
        gChordTimerRef.current = window.setTimeout(() => {
          gChordActiveRef.current = false;
        }, 900);
        return;
      }

      if (gChordActiveRef.current) {
        gChordActiveRef.current = false;
        if (gChordTimerRef.current !== null) {
          window.clearTimeout(gChordTimerRef.current);
        }
        const key = event.key.toLowerCase();
        if (key === 'm') {
          event.preventDefault();
          navigate('/monitors');
        } else if (key === 'i') {
          event.preventDefault();
          navigate('/incidents');
        } else if (key === 's') {
          event.preventDefault();
          navigate('/settings');
        } else if (key === 'p') {
          event.preventDefault();
          navigate('/status');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    editingMonitor,
    isCommandPaletteOpen,
    isNewMonitorOpen,
    isShortcutsOpen,
    navigate,
    openNewMonitorForm,
    setCommandPaletteOpen,
    setShortcutsOpen,
  ]);

  const overallState =
    downCount > 0 ? 'DOWN' : degradedCount > 0 ? 'DEGRADED' : 'UP';

  useDynamicFavicon(overallState);

  const navItems = [
    {
      to: '/monitors',
      label: 'All monitors',
      icon: Activity,
      count: monitors.length,
      isDanger: false,
    },
    {
      to: '/incidents',
      label: 'Incidents',
      icon: AlertTriangle,
      count: openIncidentCount > 0 ? openIncidentCount : null,
      isDanger: openIncidentCount > 0,
    },
    {
      to: '/settings',
      label: 'Settings',
      icon: Settings,
      count: null as number | null,
      isDanger: false,
    },
    {
      to: '/status',
      label: 'Status page',
      icon: Globe,
      count: null as number | null,
      isDanger: false,
    },
  ];

  const isOnMonitors =
    location.pathname === '/monitors' || location.pathname === '/';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#08090A] text-[#EDEDEF]">
      {/* Obsidian Left Sidebar */}
      <aside className="flex w-[236px] shrink-0 flex-col bg-[#08090A] px-3 py-3">
        <div className="flex h-10 items-center justify-between px-2.5">
          <div className="flex items-center gap-2.5">
            <KoruLogo
              state={overallState}
              size={20}
              className="shrink-0 text-[#EDEDEF]"
            />
            <span className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
              {KORU_BRAND.name}
            </span>
            {liveStreamEnabled ? (
              <span
                title="Live SSE stream connected"
                className="flex h-1.5 w-1.5 rounded-full bg-emerald-400 animate-radar-pulse"
              />
            ) : null}
          </div>
          <span className="font-mono-tabular text-[11.5px] text-[#7A8089]">
            v0.1.0
          </span>
        </div>

        <div className="mt-2 mb-3 px-0.5">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="btn-tactile flex h-9 w-full items-center justify-between rounded-[6px] border border-white/[0.07] bg-[#0F1012] px-3 text-[13px] text-[#8A8F98] hover:border-white/[0.14] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <span className="inline-flex items-center gap-2">
              <Command className="h-3.5 w-3.5 text-[#7A8089]" />
              <span>Search or jump...</span>
            </span>
            <kbd className="font-mono-tabular text-[11.5px] text-[#7A8089]">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Primary Navigation */}
        <nav className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              item.to === '/monitors'
                ? isOnMonitors && selectedProjectFilter === null
                : location.pathname === item.to;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => {
                  if (item.to === '/monitors') {
                    setSelectedProjectFilter(null);
                  }
                }}
                className={`pressable flex h-8.5 items-center justify-between rounded-[6px] px-2.5 text-[13.5px] font-medium focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                  isActive
                    ? 'bg-[#141518] text-[#EDEDEF]'
                    : 'text-[#8A8F98] hover:bg-[#141518]/60 hover:text-[#EDEDEF]'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 ${
                      isActive ? 'text-[#EDEDEF]' : 'text-[#62666D]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.count !== null ? (
                  <span
                    className={`rounded-full px-1.5 py-0.2 font-mono-tabular text-[11.5px] ${
                      item.isDanger
                        ? 'bg-[#EF4444]/15 font-medium text-[#EF4444]'
                        : 'text-[#7A8089]'
                    }`}
                  >
                    {item.count}
                  </span>
                ) : null}
              </NavLink>
            );
          })}
        </nav>

        {/* Projects Navigation Section */}
        <div className="mt-6 flex-1 overflow-y-auto">
          <div className="mb-1.5 flex items-center justify-between px-2.5 text-[11.5px] font-medium text-[#7A8089]">
            <span className="inline-flex items-center gap-1.5">
              <FolderGit2 className="h-3.5 w-3.5 text-[#62666D]" />
              <span>Projects</span>
            </span>
            <span className="font-mono-tabular">{projectSummaries.length}</span>
          </div>

          <div className="space-y-0.5">
            {projectSummaries.map((proj) => {
              const isSelected =
                isOnMonitors && selectedProjectFilter === proj.name;
              return (
                <button
                  key={proj.name}
                  type="button"
                  onClick={() => {
                    setSelectedProjectFilter(isSelected ? null : proj.name);
                    if (!isOnMonitors) {
                      navigate('/monitors');
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setContextMenu({
                      x: event.clientX,
                      y: event.clientY,
                      title: `Project · ${proj.name}`,
                      items: [
                        {
                          id: 'filter-proj',
                          label: isSelected
                            ? 'Show all projects'
                            : 'Filter by this project',
                          icon: Filter,
                          onSelect: () => {
                            setSelectedProjectFilter(
                              isSelected ? null : proj.name,
                            );
                            if (!isOnMonitors) {
                              navigate('/monitors');
                            }
                          },
                        },
                        {
                          id: 'add-path',
                          label: 'Add monitored path...',
                          icon: Plus,
                          onSelect: () => openNewMonitorForm(proj.name),
                        },
                        {
                          id: 'run-all',
                          label: `Run checks on ${proj.count} endpoints`,
                          icon: Play,
                          onSelect: () => {
                            const targets = monitors.filter(
                              (m) => m.project === proj.name,
                            );
                            for (const m of targets) {
                              runCheckNow(m.key);
                            }
                            pushToast(
                              'info',
                              `Executed immediate checks across ${targets.length} endpoints in "${proj.name}".`,
                            );
                          },
                        },
                      ],
                    });
                  }}
                  className={`pressable flex h-8.5 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[13px] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30 ${
                    isSelected
                      ? 'bg-[#141518] font-medium text-[#EDEDEF]'
                      : 'text-[#8A8F98] hover:bg-[#141518]/60 hover:text-[#EDEDEF]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <StatusDot state={proj.state} />
                    <span className="truncate">{proj.name}</span>
                  </span>
                  <span className="ml-2 shrink-0 font-mono-tabular text-[11.5px] text-[#7A8089]">
                    {proj.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mini System Summary Widget + Live Telemetry Ticker */}
        <div className="mx-0.5 mb-2.5 rounded-[6px] border border-white/[0.06] bg-[#0F1012] p-2.5 space-y-2">
          <div className="flex items-center justify-between text-[11.5px]">
            <span className="font-medium text-[#8A8F98]">90d Availability</span>
            <span className="font-mono-tabular font-medium text-[#EDEDEF]">
              {formatUptimePct(overallUptimePct)}
            </span>
          </div>
          <div className="flex items-center justify-between font-mono-tabular text-[11px] text-[#7A8089]">
            <span>
              {monitors.length} probes · {telemetry.schedulerConcurrencyLimit}{' '}
              workers
            </span>
            <span>{telemetry.rssMb.toFixed(0)} MB</span>
          </div>

          {lastProbeTicker ? (
            <div className="flex items-center gap-1.5 border-t border-white/[0.04] pt-1.5 font-mono text-[10.5px]">
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  lastProbeTicker.status === 'DOWN'
                    ? 'bg-[#EF4444]'
                    : lastProbeTicker.status === 'DEGRADED'
                      ? 'bg-[#F59E0B]'
                      : 'bg-[#10B981]'
                }`}
              />
              <span className="truncate text-[#EDEDEF] max-w-[120px]">
                {lastProbeTicker.name}
              </span>
              <span
                className={`ml-auto font-mono-tabular ${
                  lastProbeTicker.status === 'DOWN'
                    ? 'text-[#EF4444]'
                    : lastProbeTicker.status === 'DEGRADED'
                      ? 'text-[#F59E0B]'
                      : 'text-[#10B981]'
                }`}
              >
                {lastProbeTicker.latencyMs}ms
              </span>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="border-t border-white/[0.06] pt-3 px-2 space-y-2">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="pressable flex w-full items-center justify-between rounded-[5px] py-0.5 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
          >
            <span className="inline-flex items-center gap-2">
              <HelpCircle className="h-3.5 w-3.5 text-[#62666D]" />
              <span>Keyboard shortcuts</span>
            </span>
            <kbd className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
              ?
            </kbd>
          </button>
          {backendMode === 'live' && authState.authenticated ? (
            <button
              type="button"
              onClick={() => void logout()}
              className="pressable flex w-full items-center justify-between rounded-[5px] py-0.5 text-[12.5px] text-[#8A8F98] hover:text-[#EDEDEF] focus:outline-none focus-visible:ring-1 focus-visible:ring-white/30"
            >
              <span className="inline-flex items-center gap-2">
                <LogOut className="h-3.5 w-3.5 text-[#62666D]" />
                <span>Sign out ({authState.username ?? 'admin'})</span>
              </span>
            </button>
          ) : null}
        </div>
      </aside>

      {/* Inset Rounded Workspace Surface */}
      <div className="flex min-w-0 flex-1 py-2 pr-2">
        <div className="workspace-inset flex min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-white/[0.07]">
          <main className="flex min-h-0 flex-1 overflow-hidden">
            {props.children}
          </main>
        </div>
      </div>

      {/* Floating Context Menu & Bottom-Right Toast Stack */}
      <ContextMenuOverlay
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
      />
      <ToastViewport />
    </div>
  );
}
