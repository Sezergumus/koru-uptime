// Renders the root application shell, public /status route, auth gate, and client routes for Koru.
import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppShell } from './app-shell.tsx';
import { CommandPalette } from './command-palette.tsx';
import { LoginPage } from './login-page.tsx';
import { MonitorFormDrawer } from './monitor-form-drawer.tsx';
import { MonitorStoreProvider, useMonitorStore } from './monitor-store.tsx';
import { OverviewPage } from './overview-page.tsx';
import { PublicStatusPage } from './public-status-page.tsx';
import { ShortcutsDialog } from './shortcuts-dialog.tsx';

// Overview opens first; the other pages load right after it, before anyone asks for them.
const loadMonitors = () => import('./monitors-page.tsx');
const loadCompare = () => import('./compare-page.tsx');
const loadIncidents = () => import('./incidents-page.tsx');
const loadSettings = () => import('./settings-page.tsx');
const MonitorsPage = lazy(async () => ({
  default: (await loadMonitors()).MonitorsPage,
}));
const ComparePage = lazy(async () => ({
  default: (await loadCompare()).ComparePage,
}));
const IncidentsPage = lazy(async () => ({
  default: (await loadIncidents()).IncidentsPage,
}));
const SettingsPage = lazy(async () => ({
  default: (await loadSettings()).SettingsPage,
}));

function AppRoutes() {
  const { backendMode, authState } = useMonitorStore();
  const location = useLocation();
  const isPublicStatus = location.pathname === '/status';

  const isInside =
    backendMode === 'preview' ||
    (backendMode === 'live' && authState.authenticated);
  useEffect(() => {
    if (!isInside) return;
    const timer = window.setTimeout(() => {
      for (const load of [
        loadMonitors,
        loadIncidents,
        loadSettings,
        loadCompare,
      ]) {
        void load().catch(() => undefined);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [isInside]);

  if (backendMode === 'checking') {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#08090A] text-[13px] text-[#7A8089]">
        Loading Koru...
      </div>
    );
  }

  if (backendMode === 'live' && isPublicStatus && !authState.authenticated) {
    return (
      <div className="flex min-h-screen w-screen flex-col bg-[#08090A] text-[#EDEDEF]">
        <PublicStatusPage />
      </div>
    );
  }

  if (backendMode === 'live' && !authState.authenticated) {
    return <LoginPage />;
  }

  return (
    <>
      <AppShell>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/monitors" element={<MonitorsPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/incidents" element={<IncidentsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/status" element={<PublicStatusPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AppShell>
      <MonitorFormDrawer />
      <CommandPalette />
      <ShortcutsDialog />
    </>
  );
}

export function App() {
  return (
    <MonitorStoreProvider>
      <AppRoutes />
    </MonitorStoreProvider>
  );
}
