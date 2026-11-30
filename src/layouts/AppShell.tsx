import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, X } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { FloatingDock } from './FloatingDock';
import { Header } from './Header';

export function AppShell({ children }: { children: React.ReactNode }) {
  const { overdueSummary, overdueBannerDismissed, dismissOverdueBanner, toasts } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const showOverdueBanner = overdueSummary.total > 0 && !overdueBannerDismissed;
  const isFinanceRoute = location.pathname === '/financeiro';

  return (
    <div className="app-shell">
      <Header />

      <main className={`app-main ${isFinanceRoute ? 'app-main-finance' : ''}`}>
        {showOverdueBanner && (
          <div className="overdue-banner" role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <AlertTriangle size={16} color="var(--status-danger)" />
              <span>
                Você possui{' '}
                {overdueSummary.overdueReminders > 0 && (
                  <strong>
                    {overdueSummary.overdueReminders}{' '}
                    {overdueSummary.overdueReminders === 1 ? 'lembrete vencido' : 'lembretes vencidos'}
                  </strong>
                )}
                {overdueSummary.overdueReminders > 0 && overdueSummary.overdueAcademic > 0 && ' e '}
                {overdueSummary.overdueAcademic > 0 && (
                  <strong>
                    {overdueSummary.overdueAcademic}{' '}
                    {overdueSummary.overdueAcademic === 1
                      ? 'atividade acadêmica vencida'
                      : 'atividades acadêmicas vencidas'}
                  </strong>
                )}
                .
              </span>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ minHeight: 32, padding: '0 10px', fontSize: '0.78rem' }}
                onClick={() =>
                  navigate(overdueSummary.overdueReminders > 0 ? '/lembretes' : '/faculdade')
                }
              >
                Revisar agora
              </button>
            </div>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 32, height: 32 }}
              onClick={dismissOverdueBanner}
              aria-label="Dispensar aviso"
            >
              <X size={15} />
            </button>
          </div>
        )}

        {children}
      </main>

      <FloatingDock />

      {toasts.length > 0 && (
        <div className="toast-container" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item ${t.tone}`}>
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
