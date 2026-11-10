// Renders the calm left navigation sidebar and global keyboard chord listener.
import {
  Activity,
  AlertTriangle,
  Command,
  Globe,
  HelpCircle,
  Settings,
  X,
} from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { useMonitorStore } from './monitor-store.tsx';
import { StatusDot } from './status-dot.tsx';

export function AppShell(props: { readonly children: ReactNode }) {
  const {
    monitors,
    incidents,
    actionBanner,
    isCommandPaletteOpen,
    isShortcutsOpen,
    isNewMonitorOpen,
    editingMonitor,
    setCommandPaletteOpen,
    setShortcutsOpen,
    openNewMonitorForm,
    dismissBanner,
  } = useMonitorStore();

  const navigate = useNavigate();
  const location = useLocation();
  const gChordActiveRef = useRef(false);
  const gChordTimerRef = useRef<number | null>(null);

  const downCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DOWN',
  ).length;
  const degradedCount = monitors.filter(
    (m) => m.mode === 'ACTIVE' && m.health === 'DEGRADED',
  ).length;
  const openIncidentCount = incidents.filter(
    (inc) => inc.resolvedAt === null,
  ).length;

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

  const navItems = [
    {
      to: '/monitors',
      label: 'Monitors',
      icon: Activity,
      count: null as number | null,
    },
    {
      to: '/incidents',
      label: 'Incidents',
      icon: AlertTriangle,
      count: openIncidentCount > 0 ? openIncidentCount : null,
    },
    {
      to: '/settings',
      label: 'Settings',
      icon: Settings,
      count: null as number | null,
    },
    {
      to: '/status',
      label: 'Status page',
      icon: Globe,
      count: null as number | null,
    },
  ];

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#08090A] text-[#EDEDEF]">
      {/* Calm Sidebar */}
      <aside className="flex w-[228px] shrink-0 flex-col border-r border-white/[0.06] bg-[#0F1012]">
        <div className="flex h-14 items-center gap-2.5 px-5">
          <StatusDot state={overallState} />
          <span className="text-[15px] font-semibold tracking-tight text-[#EDEDEF]">
            Koru
          </span>
        </div>

        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="flex h-9 w-full items-center justify-between rounded-[6px] border border-white/[0.07] bg-[#08090A] px-3 text-[13px] text-[#8A8F98] transition-colors hover:border-white/[0.14] hover:text-[#EDEDEF]"
          >
            <span className="inline-flex items-center gap-2">
              <Command className="h-3.5 w-3.5 text-[#62666D]" />
              <span>Search or jump...</span>
            </span>
            <kbd className="font-mono-tabular text-[11.5px] text-[#62666D]">
              ⌘K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              location.pathname === item.to ||
              (item.to === '/monitors' && location.pathname === '/');
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={`flex h-9 items-center justify-between rounded-[6px] px-3 text-[13.5px] font-medium transition-colors ${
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
                  <span className="rounded-full bg-[#EF4444]/15 px-2 py-0.5 font-mono-tabular text-[11.5px] font-medium text-[#EF4444]">
                    {item.count}
                  </span>
                ) : null}
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-white/[0.06] px-4 py-3.5">
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="flex w-full items-center justify-between text-[12.5px] text-[#8A8F98] transition-colors hover:text-[#EDEDEF]"
          >
            <span className="inline-flex items-center gap-2">
              <HelpCircle className="h-3.5 w-3.5 text-[#62666D]" />
              <span>Keyboard shortcuts</span>
            </span>
            <kbd className="rounded border border-white/[0.08] bg-white/[0.03] px-1.5 py-0.5 font-mono-tabular text-[11px] text-[#8A8F98]">
              ?
            </kbd>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {actionBanner !== null ? (
          <div className="flex h-10 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#141518] px-6 text-[13px] text-[#EDEDEF]">
            <span>{actionBanner.message}</span>
            <button
              type="button"
              onClick={dismissBanner}
              className="ml-4 inline-flex h-6 w-6 items-center justify-center rounded text-[#8A8F98] hover:text-[#EDEDEF]"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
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
