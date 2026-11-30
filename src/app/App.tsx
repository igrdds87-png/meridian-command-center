import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider, useApp } from './AppContext';
import { MeridianIntroSplash } from '../components/MeridianIntroSplash';
import { PinLockOverlay } from '../components/PinLockOverlay';
import { AppShell } from '../layouts/AppShell';
import { AgendaPage } from '../modules/agenda/AgendaPage';
import { DashboardPage } from '../modules/dashboard/DashboardPage';
import { FacultyPage } from '../modules/faculty/FacultyPage';
import { FinancePage } from '../modules/finance/FinancePage';
import { RemindersPage } from '../modules/reminders/RemindersPage';
import { SettingsPage } from '../modules/settings/SettingsPage';

function AppRoutes() {
  const { ready, isLocked, introEnabled, introActive, introRunId, finishIntro } = useApp();
  const showIntro = introActive && !isLocked;

  return (
    <>
      {(introEnabled || introActive) && (
        <MeridianIntroSplash active={showIntro} runId={introRunId} onFinish={finishIntro} />
      )}

      {!ready ? (
        <div
          style={{
            minHeight: '100dvh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'var(--bg-canvas)',
            color: 'var(--text-secondary)',
            fontSize: '0.88rem',
          }}
        >
          Carregando Meridian...
        </div>
      ) : (
        <>
          <PinLockOverlay />
          <AppShell>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/financeiro" element={<FinancePage />} />
              <Route path="/faculdade" element={<FacultyPage />} />
              <Route path="/lembretes" element={<RemindersPage />} />
              <Route path="/agenda" element={<AgendaPage />} />
              <Route path="/configuracoes" element={<SettingsPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </AppShell>
        </>
      )}
    </>
  );
}

export function App() {
  return (
    <HashRouter>
      <AppProvider>
        <AppRoutes />
      </AppProvider>
    </HashRouter>
  );
}
