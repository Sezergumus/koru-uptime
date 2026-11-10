// Renders the root application shell and client routes for Koru.
import { Navigate, Route, Routes } from 'react-router';
import { AppShell } from './app-shell.tsx';
import { CommandPalette } from './command-palette.tsx';
import { ComparePage } from './compare-page.tsx';
import { IncidentsPage } from './incidents-page.tsx';
import { MonitorFormDrawer } from './monitor-form-drawer.tsx';
import { MonitorStoreProvider } from './monitor-store.tsx';
import { MonitorsPage } from './monitors-page.tsx';
import { PublicStatusPage } from './public-status-page.tsx';
import { SettingsPage } from './settings-page.tsx';
import { ShortcutsDialog } from './shortcuts-dialog.tsx';

export function App() {
  return (
    <MonitorStoreProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Navigate to="/monitors" replace />} />
          <Route path="/monitors" element={<MonitorsPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/status" element={<PublicStatusPage />} />
          <Route path="*" element={<Navigate to="/monitors" replace />} />
        </Routes>
      </AppShell>
      <MonitorFormDrawer />
      <CommandPalette />
      <ShortcutsDialog />
    </MonitorStoreProvider>
  );
}
