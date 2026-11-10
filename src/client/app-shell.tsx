// Renders the sidebar navigation, global keyboard chord listener, and live engine status bar.
import {
  Activity,
  AlertTriangle,
  Command,
  Database,
  Globe,
  HelpCircle,
  Plus,
  Radio,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';
import type { DatasetPreset } from './types.ts';

export function AppShell(props: { readonly children: ReactNode }) {
  const {
    monitors,
    incidents,
    telemetry,
    datasetPreset,
    liveStreamEnabled,
    demoMode,
    actionBanner,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
    setCommandPaletteOpen,
    setShortcutsOpen,
    openNewMonitorForm,
    setDatasetPreset,
    setLiveStreamEnabled,
    setDemoMode,
    dismissBanner,
  } = useMonitorStore();

  const navigate = useNavigate();
  const location = useLocation();
  const gChordActiveRef = useRef(false);
  const gChordTimerRef = useRef<number | null>(null);

  const counts = {
    up: monitors.filter((m) => m.mode === 'ACTIVE' && m.health === 'UP').length,
    degraded: monitors.filter(
      (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
    ).length,
    down: monitors.filter((m) => m.mode === 'ACTIVE' && m.health === 'DOWN')
      .length,
    maintenance: monitors.filter((m) => m.mode === 'MAINTENANCE').length,
    openIncidents: incidents.filter((inc) => inc.resolvedAt === null).length,
  };

  // Global keyboard shortcuts: Cmd/Ctrl+K, ?, N, and G + M/I/S/P navigation chords.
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
    counts.down > 0 ? 'DOWN' : counts.degraded > 0 ? 'DEGRADED' : 'UP';

  const navItems = [
    {
      to: '/monitors',
      label: 'Monitors',
      icon: Activity,
      shortcut: 'G M',
      badge: monitors.length,
      badgeTone: 'neutral' as const,
    },
    {
      to: '/incidents',
      label: 'Incidents',
      icon: AlertTriangle,
      shortcut: 'G I',
      badge: counts.openIncidents > 0 ? counts.openIncidents : incidents.length,
      badgeTone:
        counts.openIncidents > 0 ? ('danger' as const) : ('neutral' as const),
    },
    {
      to: '/settings',
      label: 'Settings & Engine',
      icon: Settings,
      shortcut: 'G S',
      badge: null,
      badgeTone: 'neutral' as const,
    },
    {
      to: '/status',
      label: 'Public Status',
      icon: Globe,
      shortcut: 'G P',
      badge: null,
      badgeTone: 'neutral' as const,
    },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#08090A] text-[#EDEDEF]">
      {/* Left Navigation Sidebar */}
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0F1012]">
        {/* Workspace Header */}
        <div className="flex h-12 items-center justify-between border-b border-white/[0.06] px-3.5">
          <div className="flex items-center gap-2">
            <StatusDot state={overallState} pulse={overallState === 'DOWN'} />
            <span className="text-[13px] font-semibold tracking-tight text-[#EDEDEF]">
              koru
            </span>
            <span className="rounded-[4px] border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#8A8F98]">
              v{telemetry.version}
            </span>
          </div>
          <button
            type="button"
            onClick={openNewMonitorForm}
            title="New monitor (N)"
            className="inline-flex h-6 w-6 items-center justify-center rounded-[4px] border border-white/[0.08] bg-white/[0.03] text-[#EDEDEF] transition-colors hover:bg-[#141518]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Command Palette Trigger */}
        <div className="p-2.5">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="flex h-8 w-full items-center justify-between rounded-[4px] border border-white/[0.06] bg-[#08090A] px-2.5 text-[12px] text-[#8A8F98] transition-colors hover:border-white/[0.12] hover:text-[#EDEDEF]"
          >
            <span className="inline-flex items-center gap-2">
              <Command className="h-3.5 w-3.5 text-[#62666D]" />
              <span>Command or search...</span>
            </span>
            <kbd className="rounded bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#62666D]">
              ⌘K
            </kbd>
          </button>
        </div>

        {/* Primary Navigation Links */}
        <nav className="flex-1 space-y-0.5 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              location.pathname === item.to ||
              (item.to === '/monitors' && location.pathname === '/');
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={`group flex h-8 items-center justify-between rounded-[4px] px-2.5 text-[12.5px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[#141518] text-[#EDEDEF]'
                    : 'text-[#8A8F98] hover:bg-[#141518]/60 hover:text-[#EDEDEF]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      isActive
                        ? 'text-[#EDEDEF]'
                        : 'text-[#62666D] group-hover:text-[#8A8F98]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {item.badge !== null ? (
                    <span
                      className={`rounded-[4px] px-1.5 py-0.2 font-mono-tabular text-[11px] ${
                        item.badgeTone === 'danger'
                          ? 'bg-[#EF4444]/15 text-[#EF4444]'
                          : 'bg-white/[0.04] text-[#8A8F98]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                  <span className="hidden font-mono-tabular text-[10px] text-[#62666D] group-hover:inline">
                    {item.shortcut}
                  </span>
                </span>
              </NavLink>
            );
          })}
        </nav>

        {/* Mock Environment & Engine Footer */}
        <div className="border-t border-white/[0.06] p-3 space-y-2.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-[#8A8F98]">
              <span className="inline-flex items-center gap-1.5">
                <Database className="h-3 w-3 text-[#62666D]" />
                <span>Dataset preset</span>
              </span>
              <span className="font-mono-tabular text-[10px] text-[#62666D]">
                mock
              </span>
            </div>
            <select
              aria-label="Dataset preset"
              value={datasetPreset}
              onChange={(e) =>
                setDatasetPreset(e.target.value as DatasetPreset)
              }
              className="h-7 w-full rounded-[4px] border border-white/[0.06] bg-[#08090A] px-2 text-[11.5px] text-[#EDEDEF] focus:border-white/20 focus:outline-none"
            >
              <option value="default">Default (18 monitors)</option>
              <option value="scale-220">Scale test (220 monitors)</option>
              <option value="empty">First-run empty state</option>
              <option value="loading">Loading skeleton rows</option>
            </select>
          </div>

          <div className="flex items-center justify-between pt-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setLiveStreamEnabled(!liveStreamEnabled)}
              className="inline-flex items-center gap-1.5 text-[#8A8F98] hover:text-[#EDEDEF]"
              title="Toggle simulated SSE check stream"
            >
              <Radio
                className={`h-3 w-3 ${
                  liveStreamEnabled ? 'text-[#10B981]' : 'text-[#62666D]'
                }`}
              />
              <span>SSE stream</span>
              <span className="font-mono-tabular text-[10px] text-[#62666D]">
                {liveStreamEnabled ? 'LIVE' : 'PAUSED'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setDemoMode(!demoMode)}
              className={`inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 font-mono-tabular text-[10px] ${
                demoMode
                  ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]'
                  : 'border-white/[0.06] text-[#62666D] hover:text-[#8A8F98]'
              }`}
              title="Simulate DEMO_MODE (all mutations return 403)"
            >
              <ShieldAlert className="h-2.5 w-2.5" />
              <span>DEMO</span>
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono-tabular text-[11px] text-[#62666D]">
            <span>RSS {telemetry.rssMb.toFixed(1)} MB · WAL</span>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="inline-flex items-center gap-1 text-[#8A8F98] hover:text-[#EDEDEF]"
              title="Keyboard shortcuts (?)"
            >
              <HelpCircle className="h-3 w-3" />
              <span>?</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global Status Summary Strip */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/[0.06] bg-[#0F1012] px-4">
          <div className="flex items-center gap-4 text-[12px]">
            <div className="flex items-center gap-1.5">
              <StatusDot state="UP" />
              <span className="font-mono-tabular font-medium text-[#EDEDEF]">
                {counts.up}
              </span>
              <span className="text-[#8A8F98]">UP</span>
            </div>
            <div className="flex items-center gap-1.5">
              <StatusDot state="DEGRADED" />
              <span className="font-mono-tabular font-medium text-[#EDEDEF]">
                {counts.degraded}
              </span>
              <span className="text-[#8A8F98]">DEGRADED</span>
            </div>
            <div className="flex items-center gap-1.5">
              <StatusDot state="DOWN" pulse={counts.down > 0} />
              <span className="font-mono-tabular font-medium text-[#EDEDEF]">
                {counts.down}
              </span>
              <span className="text-[#8A8F98]">DOWN</span>
            </div>
            {counts.maintenance > 0 ? (
              <div className="flex items-center gap-1.5">
                <StatusDot state="MAINTENANCE" />
                <span className="font-mono-tabular font-medium text-[#EDEDEF]">
                  {counts.maintenance}
                </span>
                <span className="text-[#8A8F98]">MAINTENANCE</span>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {demoMode ? (
              <span className="rounded-[4px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2 py-0.5 font-mono-tabular text-[11px] text-[#F59E0B]">
                DEMO_MODE (read-only · 403 on mutations)
              </span>
            ) : null}
            <button
              type="button"
              onClick={openNewMonitorForm}
              className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-white/[0.12] bg-[#EDEDEF] px-2.5 text-[12px] font-medium text-[#08090A] transition-opacity hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New monitor</span>
              <kbd className="ml-0.5 rounded bg-black/15 px-1 font-mono-tabular text-[10px] text-[#08090A]">
                N
              </kbd>
            </button>
          </div>
        </header>

        {/* Inline Actionable Notice Banner */}
        {actionBanner !== null ? (
          <div
            className={`flex h-8 shrink-0 items-center justify-between border-b px-4 text-[12px] ${
              actionBanner.kind === 'error'
                ? 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444]'
                : actionBanner.kind === 'warning'
                  ? 'border-[#F59E0B]/30 bg-[#F59E0B]/10 text-[#F59E0B]'
                  : 'border-white/[0.06] bg-[#141518] text-[#EDEDEF]'
            }`}
          >
            <span className="truncate font-mono-tabular">
              {actionBanner.message}
            </span>
            <button
              type="button"
              onClick={dismissBanner}
              className="ml-3 inline-flex h-5 w-5 items-center justify-center rounded text-current opacity-70 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        <main className="flex min-h-0 flex-1 overflow-hidden">
          {props.children}
        </main>
      </div>
    </div>
  );
}
