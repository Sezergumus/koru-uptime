// Renders the root application shell, public /status route, auth gate, and client routes for Koru.
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { AppShell } from './app-shell.tsx';
import { CommandPalette } from './command-palette.tsx';
import { ComparePage } from './compare-page.tsx';
import { IncidentsPage } from './incidents-page.tsx';
import { LoginPage } from './login-page.tsx';
import { MonitorFormDrawer } from './monitor-form-drawer.tsx';
import { MonitorStoreProvider, useMonitorStore } from './monitor-store.tsx';
import { MonitorsPage } from './monitors-page.tsx';
import { OverviewPage } from './overview-page.tsx';
import { PublicStatusPage } from './public-status-page.tsx';
import { SettingsPage } from './settings-page.tsx';
import { ShortcutsDialog } from './shortcuts-dialog.tsx';

function AppRoutes() {
  const { backendMode, authState } = useMonitorStore();
  const location = useLocation();
  const isPublicStatus = location.pathname === '/status';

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
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/monitors" element={<MonitorsPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/status" element={<PublicStatusPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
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
